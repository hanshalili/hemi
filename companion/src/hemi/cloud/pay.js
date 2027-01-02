// Counts a call to a model that Cloudflare runs, and says who pays for it: the account's free
// allowance, and after that credit that was bought there in advance. budget.js holds the limits.

// With these options the credit pays, because the gateway they name is set to "Unified billing" at
// Cloudflare. Cloudflare records that a paid call happened and what it cost, but not the sound or the
// words, and no answer is kept to be reused. Without that gateway the credit pays nothing, so deleting
// it is how the owner turns the credit off.
export const CREDIT = { gateway: { id: "hemi-credit", collectLog: false, skipCache: true } };

// Whether a call failed because what pays for it is used up. Cloudflare can say so of the free
// allowance before Hemi's own count is full: other work in the account counts too, and on 2026-12-31
// it still seemed to count work from 18 hours before, across midnight UTC. It says so of the credit
// when its balance or a limit set on the gateway is reached, and 2001 when there is no such gateway.
// https://developers.cloudflare.com/ai-gateway/reference/troubleshooting/
const usedUp = (error) => /\b(4006|3036|2001|2045|2052)\b|daily free allocation|insufficient|spend(ing)? limit/i.test(String(error?.message ?? error));

// Charges `most` neurons, the most this call can cost, and then makes the call. `call` is given the
// options that say who pays. Answers { result, payer }, or { problem, status } when it did not work.
export async function paid(budget, kind, most, call, refused = false) {
  const payer = await budget.spend(kind, most, refused);
  if (!payer) return { problem: "used-up", status: 429 };
  try {
    return { result: await call(payer === "credit" ? CREDIT : undefined), payer };
  } catch (error) {
    // What went wrong may name the model or the account, never the sound or the words.
    console.error(`${kind} failed, paid by ${payer}:`, String(error?.message ?? error).slice(0, 200));
    await budget.correct(kind, most, 0, payer);
    if (!usedUp(error)) return { problem: "failed", status: 502 };
    // A second and last try, paid by the credit if there is any.
    return payer === "free" && !refused ? paid(budget, kind, most, call, true) : { problem: "used-up", status: 429 };
  }
}
