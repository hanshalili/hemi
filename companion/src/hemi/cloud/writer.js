// Chooses who writes a summary, a prompt, a first version or an answer in chat: Claude for the owner, and Gemma for everyone else
// and whenever Claude cannot. Every call is charged to a daily limit before it is made.
import { claude, owner, worstCase as claudeWorst } from "./claude.js";
import { gemma, worstCase as gemmaWorst } from "./gemma.js";
import { paid } from "./pay.js";

async function fromClaude(kind, messages, maxOut, env, budget, read) {
  const estimate = claudeWorst(messages, maxOut);
  if (!(await budget.spendMoney(estimate, kind))) return null;
  try {
    const { text, cost } = await claude(env, messages, maxOut);
    if (cost !== null) await budget.correctMoney(estimate, cost, kind);
    return read(text);
  } catch (error) {
    // Not given back: a call that broke off can still have been paid for. What went wrong may name the
    // model or the account, never the words.
    console.error(`${kind} failed with Claude:`, String(error?.message ?? error).slice(0, 200));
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
  const { result: wrote, payer, problem, status } = await paid(budget, kind, estimate, (options) => gemma(env, messages, maxOut, options));
  if (problem) return { problem, status };
  if (wrote.neurons !== null) await budget.correct(kind, estimate, wrote.neurons, payer);
  const found = read(wrote.text);
  return found ? { found, by: "gemma" } : { problem: "failed", status: 502 };
}
