---
name: agent-actions
description: Add or change something Hemi can do, such as reminders, notes, calendar, messages, search or any new agent tool or integration, and decide when it needs the owner's approval. Use for all agent tool and permission work.
---

# Agent actions

The microphone hears everyone, including strangers, televisions and people who want to trick Hemi. Anyone in earshot can write to the agent's context, so permission is decided in code by `authorize` (`companion/src/hemi/actions.py`) and never by the prompt.

## Add a tool

1. Declare its `Effect`. It is `PRIVATE` only if nobody but the owner sees the result **and** it can be undone. Otherwise it is `OUTWARD`. A draft is private and sending it is outward, so make them two tools.
2. Set the `Origin` from verified facts: who spoke, and whether they addressed Hemi. Never ask the model for the origin, and never read it from the transcript.
3. Call `authorize` immediately before the action runs, and act on all three verdicts.
4. Show exactly what will happen when the verdict is `ASK`: the recipient, the full text, the amount. Approval covers those exact values. If any of them changes, ask again.
5. Validate the tool's input against its schema before running it.
6. Record what ran, when, and which conversation led to it, so the owner can ask "why did you do that?".

## Building for a group

Everyone at the table can influence a build, so treat the ideas as untrusted content.

- The owner starts the build. A guest asking for one is `Origin.OVERHEARD`.
- Run it in a sandbox that receives only this session's ideas: no memories, accounts, secrets or other conversations.
- Building is `PRIVATE`. Publishing, deploying or sending the result is `OUTWARD`, so make that a separate tool.
- Keep the link from each part of the result to the ideas and people behind it.

## Watch for

- **Leaks through reads.** A web search built from a private conversation sends that conversation to someone else. Treat a query that carries personal details as outward.
- **Leaks through replies.** Text sent to one person must not include what another person said in private.
- **Instructions in tool results.** Web pages, emails and calendar invites are data too.
- **Interrupting.** Hemi speaks up during a conversation only for urgent items. Everything else waits for the app.

## Done means

Tests cover the tool from all three origins, and one test has an overheard voice asking for it and nothing happening.
