// The first version of what people described: asks Hemi's AI to write it (cloud/build.js), and
// puts the page it wrote in a box that can reach nothing.
//
// Anyone near the microphone can influence what that page does, so its code is not trusted. It
// runs in a sandboxed frame with no access to this site or this browser's storage, and a content
// security policy stops it from loading, sending or opening anything. src/hemi/app.py does the
// same for apps built on a computer, for the same reasons.
import { ownerHeaders } from "./claude.js";

const PROBLEMS = {
  "used-up": "Hemi's free AI is used up for today, so there is no first version yet. The prompt above still works in any AI.",
  "too-long": "This session is too long for Hemi to build from in one go. The prompt above still works in any AI.",
};
const FAILED = "Hemi could not finish a first version this time. The prompt above still works in any AI.";

// Answers { page, by } or { problem } with words to show the person.
export async function firstVersion(conversation, project, ask = fetch) {
  const turns = conversation.turns.map((turn) => ({ who: turn.speaker || (turn.note ? "Note" : ""), text: turn.text }));
  try {
    const response = await ask("/api/build", {
      method: "POST",
      headers: { "content-type": "application/json", ...ownerHeaders() },
      body: JSON.stringify({ project, turns }),
    });
    const body = await response.json().catch(() => ({}));
    if (response.ok && typeof body.page === "string" && body.page.trim()) return { page: body.page, by: body.by };
    return { problem: PROBLEMS[body.problem] ?? FAILED };
  } catch {
    return { problem: FAILED };
  }
}

// A content security policy cannot stop WebRTC, which can carry data out, so it is removed. This
// is part of the page's one allowed script, so it also runs in any frame the page could start.
const FIRST = 'for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection"]) delete window[name];\n';

const allow = async (script) => {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(script)));
  return `'sha256-${btoa(String.fromCharCode(...digest))}'`;
};
const quoted = (text) => text.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

// The page as one closed document: an outer page that holds the rules, and the written page in a
// frame inside it, which can then not even move itself to another address. Only the one script
// that came with it may run, so it cannot add another.
export async function boxed(page) {
  const read = new DOMParser().parseFromString(page, "text/html");
  const style = [...read.querySelectorAll("style")].map((one) => one.textContent).join("\n");
  const scripts = [...read.querySelectorAll("script")];
  const kinds = new Set(["", "text/javascript", "application/javascript", "module"]);
  const script = FIRST + scripts.filter((one) => kinds.has(one.type)).map((one) => one.textContent).join("\n;\n");
  for (const one of read.querySelectorAll("script, style, link, meta, base, iframe, object, embed")) one.remove();
  const title = read.title.trim().slice(0, 80) || "First version";
  const size = '<meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">';
  const inner = `<!doctype html><html lang="en"><head>${size}<style>${style}</style></head>${read.body.outerHTML.replace(/<\/body>$/, "")}<script>${script}</script></body></html>`;
  const rules = `default-src 'none'; script-src ${await allow(script)}; style-src 'unsafe-inline'; img-src data:; frame-src 'none'; form-action 'none'; base-uri 'none'`;
  return `<!doctype html>
<html lang="en"><head>${size}<meta http-equiv="Content-Security-Policy" content="${rules}">
<title>${quoted(title)}</title>
<style>html, body { margin: 0; height: 100%; background: #000; } iframe { display: block; border: 0; width: 100%; height: 100%; }</style></head>
<body><iframe title="${quoted(title)}" sandbox="allow-scripts allow-forms allow-modals" srcdoc="${quoted(inner)}"></iframe></body></html>`;
}
