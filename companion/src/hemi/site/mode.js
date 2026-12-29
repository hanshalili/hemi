// Chat or Code: which of the two a typed message is.
//
// No model is connected, so the guess is made here, on the device, with plain rules. It is
// only a starting point: the page shows the guess and a tap on either button overrides it.
const BUILD_WORDS = /\b(build|code|coding|program|script|function|bug|debug|deploy|website|web ?page|app|api|database|html|css|javascript|python|prototype|feature|button|fix)\b/i;
const CODE_MARKS = /```|=>|[{};]\s*$|<\/?[a-z][a-z0-9]*[\s>]|\b(const|let|var|def|class|import|return)\s/m;
// "Ana: what if it split the bill?" twice or more is a conversation to build from.
const SPOKEN_LINE = /^\s*[^:\n]{1,30}:\s+\S/;

export function pickMode(text) {
  const spoken = text.split("\n").filter((line) => SPOKEN_LINE.test(line)).length;
  if (spoken >= 2 || CODE_MARKS.test(text) || BUILD_WORDS.test(text)) return "code";
  return "chat";
}

export const NO_CODE_YET =
  "I can't write code yet. When I'm connected, a Code request will go to a Hemling that builds it. Today you can still get it built: open a conversation, press Hand off, and paste the prompt into the AI you use.";
