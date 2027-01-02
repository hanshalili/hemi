// What to tell someone when the microphone does not open. Most often they pressed "Don't allow", and
// then they need to know how to take that back. Only what Hemi does not know is something to report.

// Apps that open links in a small browser of their own. Many of those never ask for the microphone,
// and the page cannot change that, so a real browser is the way out.
const APPS = /\bInstagram|\bFB(AN|AV|_IAB)\b|\bFBAN|\bBarcelona|\bTwitter|\bLine\/|\bMicroMessenger\/|musical_ly|Bytedance|\bSnapchat|\bLinkedInApp|\bGSA\//i;
// `standalone` is Hemi on an iPhone's home screen, which calls itself the same as a page inside an app.
export function inAnotherApp(agent, standalone = false) {
  if (APPS.test(agent)) return true;
  if (/\bAndroid\b/.test(agent)) return /; wv\)/.test(agent);
  return !standalone && /iPhone|iPad|iPod/.test(agent) && !/\bSafari\//.test(agent);
}

const ELSEWHERE = "Open hemi.computer/app in Safari or Chrome to record.";
export function microphoneHelp(error, agent = navigator.userAgent, standalone = globalThis.navigator?.standalone === true) {
  const name = error?.name ?? String(error);
  const inside = inAnotherApp(agent, standalone);
  if (inside && ["NotAllowedError", "TypeError"].includes(name)) return `This app opened Hemi in its own small browser, which does not share the microphone. ${ELSEWHERE}`;
  if (name === "TypeError") return `This browser does not let a page use the microphone. ${ELSEWHERE}`;
  // Chrome says so when the computer, and not the person, turned it away.
  if (name === "NotAllowedError" && /system/i.test(error.message)) {
    return /Macintosh/.test(agent)
      ? "Your Mac does not let this browser use the microphone. Open System Settings, Privacy & Security, Microphone, and turn this browser on."
      : "This device does not let your browser use the microphone. Allow it in the settings of this device, then try again.";
  }
  if (name === "NotAllowedError") return "Hemi needs your microphone to listen. Try again and choose Allow. If nothing asks you, press the icon beside the web address and allow the microphone there.";
  if (name === "NotFoundError") return "Hemi found no microphone. Connect one, then try again.";
  if (["NotReadableError", "AbortError"].includes(name)) return "The microphone did not open. Another app or a call may be using it. Close that, then try again.";
  return `Hemi could not open the microphone. Reload this page and try again. To report this, send: "microphone: ${name}".`;
}
