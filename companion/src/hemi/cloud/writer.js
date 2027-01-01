// Chooses who writes a summary, a prompt, a first version or an answer in chat: Claude for the owner, and Gemma for everyone else
// and whenever Claude cannot. Every call is charged to a daily limit before it is made.
import { allowanceGone } from "./budget.js";
import { claude, owner, worstCase as claudeWorst } from "./claude.js";
import { gemma, worstCase as gemmaWorst } from "./gemma.js";

// What went wrong may name the model or the account, never the words.
const report = (kind, who, error) => console.error(`${kind} failed with ${who}:`, String(error?.message ?? error).slice(0, 200));

async function fromClaude(kind, messages, maxOut, env, budget, read) {
  const estimate = claudeWorst(messages, maxOut);
  if (!(await budget.spendMoney(estimate, kind))) return null;
  try {
    const { text, cost } = await claude(env, messages, maxOut);
    if (cost !== null) await budget.correctMoney(estimate, cost, kind);
    return read(text);
  } catch (error) {
    // Not given back: a call that broke off can still have been paid for.
    report(kind, "Claude", error);
    return null;
  }
}

// `maxOut` is the most tokens Gemma may write, and `claudeOut` the most Claude may, thinking
// included. `read` turns the model's text into the answer, or null when it cannot be used. Answers
// { found, by }, with `by` "claude" or "gemma", or { problem, status }.
export async function write({ kind, messages, maxOut, claudeOut, read, request, env, budget }) {
  if (request.headers.has("x-hemi-owner") && (await owner(request, env, budget)) === "yes") {
    const found = await fromClaude(kind, messages, claudeOut, env, budget, read);
    if (found) return { found, by: "claude" };
  }
  const estimate = gemmaWorst(messages, maxOut);
  if (!(await budget.spend(kind, estimate))) return { problem: "used-up", status: 429 };
  let wrote;
  try {
    wrote = await gemma(env, messages, maxOut);
  } catch (error) {
    report(kind, "Gemma", error);
    await budget.correct(kind, estimate, 0);
    return allowanceGone(error) ? { problem: "used-up", status: 429 } : { problem: "failed", status: 502 };
  }
  if (wrote.neurons !== null) await budget.correct(kind, estimate, wrote.neurons);
  const found = read(wrote.text);
  return found ? { found, by: "gemma" } : { problem: "failed", status: 502 };
}
