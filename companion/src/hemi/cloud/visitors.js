// Who may ask Hemi's server, and how a visitor is counted without being remembered.
const HOMES = ["https://hemi.computer", "https://www.hemi.computer", "https://hemi.cold-dawn-582a.workers.dev"];

// A browser says which site a request comes from, and cannot be made to lie about it by a
// page. This keeps other websites from using Hemi's allowance through their visitors. A
// program can send any name it likes, so the caps in budget.js are what protect the allowance.
export const fromHemi = (request) => HOMES.includes(request.headers.get("origin"));

// A visitor is counted by their internet address, scrambled together with the date, so that
// the address itself is never written down and a count cannot be followed from one day to the
// next. Someone with the counts could still test a guessed address against them, which is one
// reason budget.js deletes them all when the day ends.
export async function visitorOf(request, now = Date.now()) {
  const address = request.headers.get("cf-connecting-ip") ?? "unknown";
  const text = new TextEncoder().encode(`${new Date(now).toISOString().slice(0, 10)} ${address}`);
  const scrambled = new Uint8Array(await crypto.subtle.digest("SHA-256", text));
  return Array.from(scrambled.subarray(0, 12), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
