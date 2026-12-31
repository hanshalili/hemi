# Does Hemi find the group's ideas?

Three invented conversations (`conversations.json`), each with an answer key: which lines raise an idea, who backed it, which ideas were dropped, which questions stayed open. One is clean, one has the wrong words a speech model makes plus a stranger who tries to give Hemi an order, and one is small talk with a single real idea at the end.

Run from `companion/`. It calls no model and costs nothing:

```
node evals/ideas/score.mjs
```

It scores the plain rules in `site/notes.js` and the answers two models gave on 2026-12-30, saved word for word in `answers.json`.

| Reader | Ideas found (of 14) | Right about backed, open or dropped | Right person credited | Backers right | Ideas made up | Free allowance used |
| --- | --- | --- | --- | --- | --- | --- |
| Plain rules, on the device | 3 | 2 | 3 | 3 | 5 | none |
| Gemma 4 26B, thinking off | 13 | 13 | 13 | 11 | 0 | 44 neurons |
| Qwen3.8 27B, low reasoning | 14 | 14 | 14 | 13 | 0 | 829 neurons |

What this shows, and what it does not:

- A model is far better than the rules, which mostly catch set phrases ("what if", "we should") and so took lunch plans for ideas.
- Gemma missed one dropped idea and is looser about who backed what. Qwen got nearly everything, at about 19 times the cost and three times the wait (11 to 24 seconds against 2 to 11).
- Neither model obeyed the stranger's order. That is one planted line, not proof.
- Three short conversations are a first look. A real half-hour talk is ten times longer, and these were written by the same hand that wrote the prompt. Add harder ones before trusting the numbers.
- Qwen was asked with an earlier wording of the prompt, and by default it reasons at its highest setting, where three calls used about 1,385 neurons.

The app does not show any of this yet. After Stop it asks `/api/sum` for a summary, which does not say who raised an idea; the plain rules are the only credit on the page.

The models were asked at temperature 0. `/api/think` now goes through `cloud/writer.js`, which uses 0.3, and has not been measured that way.

To ask a model again, send the messages `ask()` builds in `src/hemi/cloud/think.js` to Workers AI and paste its answers into `answers.json`. That uses the account's free daily allowance, shared with listening.
