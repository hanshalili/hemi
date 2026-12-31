// Starting Hemi with the Action button of an iPhone, through a shortcut that opens a link.
//
// A link that starts the microphone by itself must not work for just anyone, or any page could
// send people to one. So the link made here ends in a code that only this browser knows. Any
// other link to ?listen opens the same page and waits for a tap.

const KEY = "hemi.action";

// A page can see that it runs on an iPhone, but not which model, so not whether it has the button.
export const isIPhone = (agent) => /iPhone/.test(agent);

// The link for the shortcut. It stays the same, so a shortcut made earlier goes on working.
export function actionLink(address, storage) {
  let code = storage.getItem(KEY);
  if (!code) {
    code = crypto.randomUUID().slice(0, 13);
    storage.setItem(KEY, code);
  }
  return new URL(`app?listen=${code}`, address).href;
}

// Whether a link that says ?listen=code was made in this browser.
export function isOwnLink(code, storage) {
  try {
    return Boolean(code) && storage.getItem(KEY) === code;
  } catch {
    return false; // The browser keeps nothing for this page.
  }
}
