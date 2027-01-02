// Finds which of many short texts fit a question best, by the words they share. It runs on the
// device and needs no AI. Used for the lines of a long session, for what Hemi knows about the
// person, and for looking through earlier sessions.

const SMALL = new Set("a an and are as at be but by can could did do does for from had has have hemi how i if in is it its me my not of on or our said say says she so that the their them then there they this to us was we were what when where which who why will with would you your".split(" "));
// Chinese, Japanese, Thai and Korean do not put a space between all their words.
const UNSPACED = /[\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Thai}\p{sc=Hangul}]/u;
const pairs = (word) => (word.length < 3 ? [word] : Array.from({ length: word.length - 1 }, (_, at) => word.slice(at, at + 2)));

// The words that say what a text is about, without their endings, so that "likes" is "like" too.
export const mainWords = (text) => text.toLowerCase().split(/[^\p{L}\p{N}]+/u)
  .filter((word) => word && !SMALL.has(word))
  .flatMap((word) => (UNSPACED.test(word) ? pairs(word) : [word.replace(/(ing|ed|es|s|e)$/, "")]));

// The places of the texts with the best first, each as { at, score }. A rare word counts for more.
export function bestFirst(texts, question) {
  const words = texts.map((text) => new Set(mainWords(text)));
  const asked = [...new Set(mainWords(question))].map((word) => {
    const often = words.filter((one) => one.has(word)).length;
    return { word, weight: often ? Math.log(1 + texts.length / often) : 0 };
  });
  return words.map((one, at) => ({ at, score: asked.reduce((sum, { word, weight }) => sum + (one.has(word) ? weight : 0), 0) }))
    .sort((a, b) => b.score - a.score || a.at - b.at);
}
