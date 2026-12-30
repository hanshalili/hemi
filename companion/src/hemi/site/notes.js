// What Hemi works out from a conversation while it listens: the ideas, who raised them,
// whether someone backed or dropped them, and the questions nobody answered. No model reads
// the words here. These are plain rules that look for the phrases people use when they
// suggest, agree and decide, so they run on a phone beside the speech models and nothing
// leaves the device. They miss things a model would catch, and the page says so. The
// transcript stays the record: this only points into it.
import { nameOf } from "./library.js";

const IDEA =
  /\b(what if|how about|we could|we should|we can|we need|it could|it should|it would|it needs|let'?s (add|have|make|do|build|put|use|show|let|keep|give)|maybe (we|it|you|they)|i want|i'd like|i would like|you can|you could|people can|people could|everyone can|an? (app|site|website|page|tool|game|bot|thing) (that|for|to|where|which))\b/i;
const THING = /\ban? (app|site|website|page|tool|game|bot) (that|for|to|where|which)\b/i;
const AGREE =
  /^(yes|yeah|yep|yup|ok|okay|sure|agreed|totally|exactly|definitely|absolutely|love (it|that)|i love (it|that)|i like (it|that)|good (idea|call|point)|great idea|nice|sounds good|perfect|let'?s do (it|that))\b/i;
const DROP =
  /^(no|nah|nope)\b|\b(let'?s not|drop (it|that)|skip (it|that)|forget (it|that)|scrap (it|that)|too (much|complicated|hard)|not (now|yet|for now)|maybe later)\b/i;
const SETTLED =
  /\b(that'?s (it|everything|all)|let'?s build (it|that)|go (and )?(make|build) it|sounds like a plan|we'?re done|that covers it|i think we have it)\b/i;

const tidy = (text) => {
  const one = text.trim().replace(/\s+/g, " ");
  return one.length > 160 ? `${one.slice(0, 157).trimEnd()}…` : one;
};
// The same voice cannot back its own idea. An unnamed voice might be anyone, so it may.
const another = (turn, idea) => !turn.speaker || !idea.speaker || turn.speaker !== idea.speaker;

// Returns { about, aboutTurn, ideas, questions, settled }. Each idea: { turn, text, by, speaker,
// standing: "open" | "agreed" | "dropped", backedBy }. Each question: { turn, text, by }.
export function workOut(turns) {
  const ideas = [];
  const questions = [];
  let settled = false;
  for (const turn of turns) {
    const text = turn.text.trim();
    if (!text) continue;
    const latest = ideas.findLast((idea) => idea.standing !== "dropped");
    const agrees = AGREE.test(text);
    const drops = !agrees && DROP.test(text);
    const suggests = IDEA.test(text);
    const asks = text.endsWith("?") && !suggests;
    if (agrees && latest?.standing === "open" && another(turn, latest)) {
      latest.standing = "agreed";
      latest.backedBy = nameOf(turn);
    }
    if (drops && latest && !suggests) latest.standing = "dropped";
    // Any line that is not itself a question counts as an answer to the ones before it.
    if (!asks) questions.length = 0;
    if (asks) questions.push({ turn: turn.id, text: tidy(text), by: nameOf(turn) });
    if (suggests) {
      ideas.push({ turn: turn.id, text: tidy(text), by: nameOf(turn), speaker: turn.speaker, standing: "open", backedBy: "" });
      settled = false;
    }
    if (SETTLED.test(text) && ideas.length) settled = true;
  }
  const about = ideas.find((idea) => THING.test(idea.text)) ?? ideas[0];
  return { about: about ? about.text : "", aboutTurn: about?.turn, ideas, questions, settled };
}

// The notes as plain text, for the prompt that is handed to another AI.
export function notesAsText(notes) {
  const of = (standing) => notes.ideas.filter((idea) => idea.standing === standing);
  const list = (title, ideas) =>
    ideas.length ? [title, ...ideas.map((idea) => `- ${idea.by}: ${idea.text}`), ""] : [];
  return [
    ...list("Ideas someone backed:", of("agreed")),
    ...list("Ideas nobody has taken up yet:", of("open")),
    ...list("Ideas that seem dropped:", of("dropped")),
    ...(notes.questions.length
      ? ["Questions with no answer yet:", ...notes.questions.map((one) => `- ${one.by}: ${one.text}`), ""]
      : []),
  ].join("\n");
}
