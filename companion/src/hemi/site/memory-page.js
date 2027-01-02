// What the page shows of Hemi's memory (memory.js): the rows under an answer that changed it, and the
// window where the person sees everything Hemi knows about them, changes it, erases it and switches
// it off.
import { BIN, BOOKMARK, PEN, TICK, element, icon, press, tool } from "./draw.js";
import { openFrom } from "./feel.js";
import { LONGEST_FACT } from "./memory.js";

const GONE = "M6 12h12";
const day = new Intl.DateTimeFormat(undefined, { day: "numeric", month: "long" });

// What an answer kept, let go or asks about. `message` is that answer. On it, `learned` and `forgot`
// are saved with the chat. What can still be put back (`gone`), what is asked (`asks`), why something
// was not kept (`problem`) and how much is left (`rest`) last as long as the page is open.
export function memoryRows(message, { memory, from, open, save }) {
  const SIGNS = { kept: TICK, gone: GONE, question: BOOKMARK };
  const row = (kind, words, text = "", ...actions) => {
    const one = element("div", `learned is-${kind}`);
    const more = press("", open, "learned-text");
    more.title = "Open Memory";
    more.append(`${words}${text ? " " : ""}`, ...(text ? [element("b", "", `“${text}”`)] : []), kind === "question" ? "?" : "");
    one.append(icon(SIGNS[kind]), more, ...actions);
    return one;
  };
  const link = (label, act) => press(label, act, "link");

  const kept = (fact) => {
    const one = row("kept", "Remembered", fact.text, link("Undo", () => {
      memory.remove(fact.id);
      one.replaceWith(row("gone", "Forgotten:", fact.text));
    }));
    return one;
  };
  const gone = (what) => {
    const one = row("gone", "Forgot", what.fact.text, link("Undo", () => {
      memory.putBack(what);
      message.gone = message.gone.filter((other) => other !== what);
      message.forgot -= 1;
      save();
      one.replaceWith(row("kept", "Remembered again:", what.fact.text));
    }));
    return one;
  };
  const asked = (text) => {
    const answered = (next) => {
      message.asks = message.asks.filter((other) => other !== text);
      if (next) one.replaceWith(next);
      else one.remove();
    };
    const one = row("question", "Should Hemi remember", text, link("Yes", () => {
      const { fact, problem } = memory.add(text, { from });
      if (!fact) return answered(element("p", "work-note", problem));
      (message.learned ??= []).push(fact.id);
      save();
      answered(kept(fact));
    }), link("No", () => answered()));
    return one;
  };

  return [
    ...(message.learned ?? []).map((id) => memory.facts.find((fact) => fact.id === id)).filter(Boolean).map(kept),
    ...(message.gone ? message.gone.map(gone) : message.forgot ? [row("gone", `Forgot ${message.forgot === 1 ? "1 thing" : `${message.forgot} things`} about you`)] : []),
    ...(message.asks ?? []).map(asked),
    ...(message.problem ? [element("p", "work-note", message.problem)] : []),
    ...(message.rest ? [row("gone", `Hemi still knows ${message.rest === 1 ? "1 more thing" : `${message.rest} more things`} about you.`, "", link("See all", open))] : []),
  ];
}

// The Memory window. `sessionOf` gives the session a fact came from, if it is still there, `projects`
// what Hemi knows about those, `confirm` asks a yes or no question, and `changed` tells the page.
export function memoryWindow({ memory, sessionOf, projects, openProject, confirm, changed }) {
  const dialog = element("dialog", "ask-everyone is-wide");
  dialog.id = "memory";
  dialog.setAttribute("aria-labelledby", "memory-title");
  const form = element("form");
  form.method = "dialog";
  const title = element("h2", "", "Memory");
  // Chosen when the window opens, or a phone would bring up its keyboard for the box below.
  Object.assign(title, { id: "memory-title", tabIndex: -1, autofocus: true });
  const about = element("p");
  const box = Object.assign(element("input", "field"), { type: "text", maxLength: LONGEST_FACT, placeholder: "I like short answers", autocomplete: "off" });
  box.setAttribute("aria-label", "Something about you");
  const adds = element("div", "memory-add");
  adds.append(box, press("Add", () => add(), "button"));
  const said = element("p", "work-note");
  said.setAttribute("role", "status");
  const list = element("ul", "ideas known-facts");
  const others = element("div", "memory-projects");
  const turn = press("", () => {
    memory.turn(!memory.on);
    tell("");
    draw();
  }, "switch");
  turn.setAttribute("role", "switch");
  const track = element("span", "switch-track");
  track.setAttribute("aria-hidden", "true");
  track.append(element("i"));
  turn.append(track, element("span", "", "Remember things about me"));
  const all = press("Forget everything", async () => {
    const many = memory.facts.length;
    if (!await confirm("Forget everything about you?", `Hemi erases ${many === 1 ? "the one thing" : `all ${many} things`} it remembers about you from this browser, for good. Your sessions stay.`, "Forget everything")) return;
    memory.clear();
    tell("");
    draw();
  }, "button");
  const close = element("button", "button button-main", "Done");
  const actions = element("div", "dialog-actions");
  actions.append(all, close);
  form.append(title, about, adds, said, list, others, turn, actions);
  dialog.append(form);
  document.body.append(dialog);

  const tell = (text, back = null) => said.replaceChildren(text, ...(back ? [" ", press("Undo", back, "link")] : []));
  const add = () => {
    const { problem } = memory.add(box.value);
    tell(problem ?? "");
    if (!problem) box.value = "";
    draw();
    box.focus();
  };
  // Enter in a box of this window keeps what is in it, and does not close the window.
  const onEnter = (input, act) => input.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.isComposing) return;
    event.preventDefault();
    act();
  });
  onEnter(box, add);

  const factRow = (fact) => {
    const row = element("li", "idea known-fact");
    const session = sessionOf(fact.from);
    const words = element("div", "known-words");
    words.append(element("span", "idea-text", fact.text), element("small", "idea-who", `${session ? `From “${session.title}”` : fact.from ? "From a session that is gone" : "Written here"}, ${day.format(new Date(fact.at))}`));
    const change = tool("Change", PEN, () => {
      const input = Object.assign(element("input", "field"), { type: "text", maxLength: LONGEST_FACT, value: fact.text });
      input.setAttribute("aria-label", "What Hemi remembers");
      let over = false;
      const end = (keep) => {
        if (over) return;
        if (keep && input.value.trim() !== fact.text) {
          const { problem } = memory.change(fact.id, input.value);
          tell(problem ?? "");
          if (problem && document.activeElement === input) return;
        }
        over = true;
        draw();
      };
      onEnter(input, () => end(true));
      input.addEventListener("keydown", (event) => {
        if (event.key !== "Escape") return;
        event.preventDefault(); // Only the change is over, not the window.
        end(false);
      });
      input.addEventListener("blur", () => end(true));
      words.replaceChildren(input);
      change.remove();
      input.focus();
    });
    const tools = element("div", "known-tools");
    tools.append(change, tool("Forget", BIN, () => {
      const gone = memory.remove(fact.id);
      draw();
      if (gone) tell("Forgotten.", () => {
        memory.putBack(gone);
        tell("");
        draw();
      });
    }));
    row.append(words, tools);
    return row;
  };
  const projectRow = (project) => {
    const row = element("li", "idea known-fact");
    const words = element("div", "known-words");
    words.append(element("span", "idea-text", project.name), element("small", "idea-who", `From ${project.sessions === 1 ? "1 session" : `${project.sessions} sessions`}`));
    row.append(words, press("What Hemi knows", () => openProject(project.id)));
    return row;
  };

  function draw() {
    const { available, on, facts } = memory;
    about.textContent = !available ? "This browser does not let Hemi keep anything, as in a private window. So Hemi remembers nothing about you here."
      : on ? "What Hemi knows about you. It is kept in this browser only. What fits goes along when you ask Hemi something or when it writes your prompt."
        : "Memory is off. Hemi uses none of this and remembers nothing new.";
    adds.hidden = !available || !on;
    turn.hidden = !available;
    turn.setAttribute("aria-checked", String(on));
    all.hidden = !facts.length;
    list.replaceChildren(...[...facts].reverse().map(factRow));
    if (!facts.length && available) list.append(element("li", "work-none", "Nothing yet. Tell Hemi about yourself in a chat, or write it here."));
    const known = projects();
    others.replaceChildren(...(known.length ? [element("h3", "", "Your projects"), element("ul", "ideas")] : []));
    others.querySelector("ul")?.append(...known.map(projectRow));
    changed();
  }

  return {
    open() {
      tell("");
      draw();
      openFrom(dialog);
      dialog.scrollTop = 0;
    },
    // Something changed elsewhere, such as in another tab.
    refresh() { if (dialog.open) draw(); },
  };
}
