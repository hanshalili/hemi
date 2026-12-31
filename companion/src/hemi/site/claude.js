// The owner's switch for paid AI: Grok writes the words down instead of Whisper, and Claude
// writes the summaries and prompts instead of Gemma.
//
// Both cost the owner money and the site is public, so the server uses them only for a request
// that carries the owner's code. The code is typed once per browser, at app?claude, and kept in
// that browser. Visitors never see any of this.
const KEY = "hemi.owner";
let code = "";
try { code = localStorage.getItem(KEY) ?? ""; } catch { /* private browsing */ }

export const usesClaude = () => Boolean(code);
export const ownerHeaders = () => (code ? { "x-hemi-owner": code } : {});

export function forgetCode() {
  code = "";
  try { localStorage.removeItem(KEY); } catch { /* private browsing */ }
}

// Asks the server whether the code is right, and keeps it only then. Answers what went wrong, or "".
export async function useCode(said, ask = fetch) {
  const typed = said.trim();
  // A request can carry only plain letters, digits and signs here.
  if (!/^[\x21-\x7e]+$/.test(typed)) return "Type the code you saved in Cloudflare: letters, numbers and signs, without spaces.";
  try {
    const response = await ask("/api/owner", { method: "POST", headers: { "x-hemi-owner": typed } });
    if (!response.ok) {
      const { problem } = await response.json().catch(() => ({}));
      return problem === "locked" ? "Too many wrong codes today. Try again tomorrow."
        : problem === "wrong-code" ? "That is not the code saved in Cloudflare." : "Hemi's server did not answer. Try again in a moment.";
    }
  } catch {
    return "Hemi's server did not answer. Try again in a moment.";
  }
  code = typed;
  try { localStorage.setItem(KEY, code); } catch { /* it holds until the page closes */ }
  return "";
}
