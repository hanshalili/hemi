// Checks what Hemi says when the microphone does not open. Run by tests/test_microphone.py, or with
// `node --test`.
import assert from "node:assert/strict";
import test from "node:test";
import { inAnotherApp, microphoneHelp } from "../src/hemi/site/microphone.js";

const SAFARI = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.6 Mobile/15E148 Safari/604.1";
const CHROME_ON_IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.7499.38 Mobile/15E148 Safari/604.1";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36";
const INSIDE = {
  instagram: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/22G86 Instagram 401.0.0.33.80 (iPhone17,2; iOS 18_6; en_US; en; scale=3.00; 1320x2868; 776543210)",
  facebook: "Mozilla/5.0 (Linux; Android 15; SM-S918U; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36 [FB_IAB/FB4A;FBAV/540.0.0.0.1;]",
  linkedin: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 [LinkedInApp]/9.31",
  google: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) GSA/390.0.0 Mobile/15E148 Safari/604.1",
};
const failed = (name, message = "") => Object.assign(new Error(message), { name });

test("someone who refused the microphone reads how to allow it", () => {
  for (const agent of [SAFARI, CHROME_ON_IPHONE, MAC, ANDROID]) {
    const says = microphoneHelp(failed("NotAllowedError", "Permission denied"), agent);
    assert.match(says, /choose Allow/);
    assert.match(says, /beside the web address/);
    // It is something to do, not something to report.
    assert.doesNotMatch(says, /report|NotAllowedError/);
  }
});

test("when the computer itself blocks the browser, the browser's own settings are not the place to look", () => {
  const blocked = failed("NotAllowedError", "Permission denied by system");
  assert.match(microphoneHelp(blocked, MAC), /System Settings.*Privacy & Security.*Microphone/);
  const elsewhere = microphoneHelp(blocked, WINDOWS);
  assert.match(elsewhere, /settings of this device/);
  assert.doesNotMatch(elsewhere, /Privacy & Security/);
});

test("no microphone, and one that something else is using, are told apart", () => {
  assert.match(microphoneHelp(failed("NotFoundError"), MAC), /found no microphone/);
  assert.match(microphoneHelp(failed("NotReadableError"), SAFARI), /another app or a call/i);
});

test("a page opened inside another app is sent to a real browser", () => {
  for (const [name, agent] of Object.entries(INSIDE)) {
    assert.equal(inAnotherApp(agent), true, name);
    for (const kind of ["NotAllowedError", "TypeError"]) assert.match(microphoneHelp(failed(kind), agent), /hemi\.computer.*(Safari|Chrome)/, name);
  }
  for (const agent of [SAFARI, CHROME_ON_IPHONE, MAC, WINDOWS, ANDROID]) assert.equal(inAnotherApp(agent), false, agent);
  // Hemi on an iPhone's home screen calls itself the same as a page inside an app, and is not one.
  assert.equal(inAnotherApp(INSIDE.instagram.replace(/ Instagram.*/, ""), true), false);
});

test("a browser that has no microphone for pages is named as the reason", () => {
  assert.match(microphoneHelp(failed("TypeError", "undefined is not an object"), MAC), /This browser/);
});

test("only what Hemi does not know is something to report, with a few words that help", () => {
  const says = microphoneHelp(failed("OverconstrainedError", "odd"), MAC);
  assert.match(says, /To report this, send: "microphone: OverconstrainedError"/);
  assert.match(microphoneHelp("odd", MAC), /microphone: odd/);
});
