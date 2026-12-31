// The kinds of talk Hemi tells apart, and what a good prompt needs for each.
//
// The summary (sum.js) says which kind a talk is, in the call it makes anyway. The prompt
// (prompt.js) then gets the instructions for that kind only. They are written as plain
// instructions with one example each, and not as "you are the world's best expert": published
// tests found that such a role can make answers less accurate. All examples are invented.
export const KINDS = {
  build: {
    is: "they want something new made: an app, a page, a tool, an object",
    first: "what it is and who it is for",
    write: `They want something made. The AI that builds it needs to know what it is, who uses it and what it must do.
- Open with the thing itself, who it is for and the problem it solves. If they said when it has to be ready or who sees it first, say that too.
- "It must:" lists what it does, as actions a person can see or try. Put exact amounts, times and names in.
- "Limits:" lists the size, the tools and materials they have, the money and the date. These are facts, not doubts.
- Do not choose technology, colours, features or a name they did not mention.
- End by asking for the working thing, not an outline of it. For an object they make by hand, ask for a drawing with the sizes and the steps to make it.`,
    example: [
      "I keep buying tahini when I have three jars. I want a page with what's in my cupboard and you tap to take one off. No scanning bar codes, that's fiddly.",
      `I want a web page that shows what is in my kitchen cupboard, so I stop buying things I already have.

It must:
- List each item with how many I have.
- Take one off when I tap it.

Leave out:
- Scanning bar codes, because it is fiddly.

Start by making the working page.`,
    ],
  },
  change: {
    is: "they want something that exists changed, fixed or removed",
    first: "what should change, in what, and how it should be after",
    write: `They want something that exists changed. The AI needs to know what to change, how it is now and how it should be after.
- Open with the change and the thing it is in. If they said what is wrong now, put it in the same sentence.
- If there are several changes, list each one once.
- What must stay as it is goes under "Keep as it is:", only if they said so. It never goes under "Leave out:". Do not mention settings, files or parts they did not name.
- One change needs one or two sentences and no lists.
- With several, end by asking for the changed thing itself.`,
    example: [
      "so the invoice, it says dear customer at the top, I don't want that, just their name, it shouldn't say dear customer",
      "Change the greeting on my invoice: instead of \"Dear customer\", use the customer's name.",
    ],
  },
  plan: {
    is: "they are arranging something that will happen: a trip, an event, a project over time",
    first: "what will happen, when and where",
    write: `They are arranging something. The AI needs what is fixed, what limits it and what is still to arrange.
- Open with what is planned, the date, the place and how many people.
- "Already settled:" lists the choices that must not be reopened, who already has a job, and the money there is, with the reason if they gave one.
- "Still to arrange:" lists the rest, with who does it and by when.
- End by asking for a plan in order of date that covers what is still to arrange.`,
    example: [
      "Yusuf: The picnic's on the third, by the pond. Lena: I'll bring the blankets. Yusuf: We're twelve. Nobody has done the food yet, and Lena can't eat gluten.",
      `We are having a picnic by the pond on the third, for twelve people.

Already settled:
- Lena brings the blankets.

Still to arrange:
- The food. Lena can't eat gluten.

Start by writing a plan for the food, in the order things need to happen before the third.`,
    ],
  },
  tasks: {
    is: "they are listing things to do that do not belong to one bigger thing",
    first: "the most pressing thing to do, with its deadline",
    write: `They listed things to do. The AI can put them in order and prepare the parts that are words, such as a message or what to say on the phone.
- Open with one sentence that says these are their things to do and for when.
- "To do:" lists each errand once, with its deadline, person, place and amount. Put the most urgent first.
- Leave out what they put off or decided against.
- End by asking for the order to do them in and for a draft of each message or call.`,
    example: [
      "I need to ring the vet before Wednesday about Miso's tablets, and the parcel has to go back, the shop closes at six. Painting can wait.",
      `Here is what I have to do this week.

To do:
- Return the parcel. The shop closes at six.
- Ring the vet before Wednesday about Miso's tablets.

Start by telling me what order to do these in, and write down what to say to the vet.`,
    ],
  },
  decide: {
    is: "they are choosing between options and have not chosen",
    first: "the choice, and what it hangs on",
    write: `They are choosing. The AI needs the options, what matters to them and which way they lean.
- Open with the choice in one sentence, and the date it has to be made by if they said one.
- "The options:" lists each one with everything they said for and against it.
- "What matters to me:" lists what they care about, only if they said it.
- Say which way they lean only if they said so.
- End by asking for a recommendation with the main reason, and what would change it.`,
    example: [
      "The flat on Cole Street is cheaper but it's an hour on the bus. The other one's nine hundred and I could walk. I hate the bus honestly.",
      `I am choosing between two flats.

The options:
- Cole Street: cheaper, but an hour on the bus.
- The other one: nine hundred, and I could walk.

What matters to me:
- I hate the bus.

Start by recommending one, with the main reason and what would change your mind.`,
    ],
  },
  write: {
    is: "they want words written: a message, a letter, a post, a speech",
    first: "what is to be written, to whom and what it must say",
    write: `They want something written. The AI needs who it is for, what it must say and how it should sound.
- Open with the kind of text, who gets it and what it should lead to.
- "It should say:" lists each point once, with the exact names, dates and amounts.
- "How it should sound:" only if they said something about tone or length. Keep words they want used exactly as they said them.
- End by asking for the text itself, ready to send.`,
    example: [
      "I have to tell Mr Osei the rent will be late, like the tenth, because my pay is late. Not grovelling, just short.",
      `Write a short message to Mr Osei telling him my rent will be late.

It should say:
- I will pay on the tenth.
- The reason is that my pay is late.

How it should sound:
- Short, and not grovelling.

Start by writing the message, ready to send.`,
    ],
  },
  ask: {
    is: "they ask a question and want the answer or the cause, also when they have a guess already",
    first: "the question, and why they want to know",
    write: `They want to know something. The AI needs the exact question, what they know already and what the answer is for.
- Open with the question itself, as one clear question, and why they ask.
- "What I know:" lists what they already know, tried or suspect, only if they said it. Mark a guess as a guess.
- Do not answer the question.
- End by asking for the answer first, then the reasons, and to say what is not certain.`,
    example: [
      "Why does my sourdough go flat, I've changed the flour already. I think maybe the kitchen's too cold.",
      `Why does my sourdough go flat?

What I know:
- Changing the flour did not help.
- My guess is that the kitchen is too cold.

Start with the most likely answer, then the reasons, and say what you are not sure about.`,
    ],
  },
  think: {
    is: "a thought, a feeling or a fact to keep, where they ask for nothing",
    first: "the thought itself",
    write: `They were thinking out loud and asked for nothing. The AI should help them think, not hand them a plan.
- Say what is on their mind and what pulls each way, in their words, in at most four sentences and no lists.
- Do not turn it into a problem, a goal or a task.
- End by asking for one thing they may not have seen, and one question to think about.
- If it is only a fact they want to keep, write just that fact in one sentence and ask for nothing.`,
    example: [
      "Funny, I miss the old office. Not the work. Just walking there past the river. I could walk now, I just don't.",
      "I miss my old office, but not the work: what I miss is walking there past the river. I could still walk, and I don't. Tell me one thing about this I may not have seen, and ask me one question to think about.",
    ],
  },
};

// The kind as it was sent or as the model wrote it, or "" when it is none of these.
export const kindOf = (raw) => (typeof raw === "string" && Object.hasOwn(KINDS, raw) ? raw : "");
