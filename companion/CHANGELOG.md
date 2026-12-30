# Hemi's versions

Every version of Hemi the companion, newest first, and what changed in each. The Bitcoin dashboard that shares this repository is not part of these numbers.

## How to read a version number

A version has three numbers, such as **1.3.0**.

| Number | Name | It goes up when |
| --- | --- | --- |
| First (**1**.3.0) | Major | Hemi changes in a big way, or something people relied on is removed or works differently. |
| Second (1.**3**.0) | Minor | Hemi gains something new and everything from before still works. |
| Third (1.3.**0**) | Patch | Something is fixed and nothing new is added. |

A first number of 0 means "still taking shape": the pieces exist but do not yet add up to the whole idea.

Each version is also a **tag** on GitHub: a bookmark on the exact state of the code at that moment, so anyone can go back and see or run it. The [Releases page](https://github.com/hanshalili/hemi/releases) lists them.

Hemi is two days old and has not yet been tried by a real group. Read every "works" below as "works in our tests", which use played-in recordings and Chrome. The first try on a real iPhone, before 1.3.0, reloaded the page; 1.3.0 and 1.4.0 hold the fixes, and they are not yet confirmed on a real phone.

## 1.4.0, 2026-12-30

Sessions, and voices Hemi can remember.

- One large record button while Hemi listens, with what it is doing written under it.
- Conversations and example projects become one list called **Sessions**.
- Listening shows as two windows with Hemi as the line between them, and the circle turns into the transcript when listening starts.
- After a session, Hemi offers to remember a person it heard, once that person says yes, with no 20-second sample needed.
- Phones start with a lighter speech model (about 65 MB, not 125 MB). If the phone restarts the page, Hemi steps down to lighter work and says so.
- The app is centred in the window on a computer.

## 1.3.0, 2026-12-30

Hemi shows its thinking while it listens.

- Names appear live while people talk, and every few seconds Hemi looks back and corrects earlier lines.
- A conversation has three views: **Transcript**, **Working out** (ideas, who raised them, open questions) and **First version** (a sketch of what the group agreed).
- Steadier listening on iPhones, and clear messages when something fails.
- A picture for links shared in chats, and a fix for overlapping words on Home on phones.
- Guides for newcomers: a front page, a code map and a how-to-change page.

## 1.2.0, 2026-12-30

The app opens on one circle.

- The app opens on a circle with three buttons: Listen, Conversation (coming soon) and Chat. Chat turns the circle into the typing box.
- Menus under the typing box for the project, the model (Zeus, Athena, Apollo, Hermes), the mode, and which AI to hand off to. They are a layout: no model is connected yet.
- A soft chime when listening starts and stops.
- Home and the app are both all black.

## 1.1.0, 2026-12-30

Two places, Home and App, that feel like one.

- Home and the accessory page become one page, so there are two places: Home and App.
- One top bar on both, with Hemi's face at the left as the menu button.
- Going between Home and the app is near instant, and the face spins on the way.
- The app is one chat with Hemi, with projects in the sidebar.
- Home shows the accessory's latest design goals: eyes you press to switch the microphones, six microphones hidden in the edge.

## 1.0.0, 2026-12-29

**The first version that does what Hemi is for**: it listens to a group, says who is talking, and hands the conversation to an AI. All of it at [hemi.computer](https://hemi.computer), with nothing to install and no sound uploaded.

- Speaker names online. A person who agrees reads aloud for 20 seconds, and Hemi puts their name on what they say. When it is not sure it says "Someone".
- Voice samples are kept encrypted in that browser only, and can be deleted there.

Why this one is 1.0.0: listening went online in 0.4.0 and Hand off arrived in 0.5.0, so this is the first moment all three parts of the idea worked together in one place anyone can open.

## 0.5.0, 2026-12-29

Conversations you can work with, and Hand off.

- Each heard conversation can be opened, renamed, searched, copied, downloaded or deleted, and each line can be fixed.
- **Hand off** writes a ready-made prompt from a conversation to paste into Claude, ChatGPT or Gemini.
- Keeping conversations in the browser, as a switch that is off by default.
- Speaker recognition in the Python program, measured on public recordings.
- Home introduces the phone accessory, in 3D, with its design goals.

## 0.4.0, 2026-12-29

Hemi goes online.

- Hemi is online at hemi.computer. The browser does the listening by itself, and nothing is uploaded.
- A front page that introduces Hemi.

## 0.3.0, 2026-12-29

A site, so nobody needs a terminal.

- Hemi's own page on the Mac: press Listen and read along.
- Build an app from a conversation typed into the page.

## 0.2.0, 2026-12-29

From a group's ideas to an app.

- Hemi follows the ideas in a typed conversation, waits until the plan settles, asks its owner, then builds a one-page app and patches in later ideas.
- Every version of a build is kept, with a way back.
- Builds use the owner's Claude plan by default, so nothing is billed by use.

## 0.1.0, 2026-12-29

The foundation.

- The rules Hemi keeps: people agree before anything is stored, overheard words are never orders, and only the owner can make Hemi act.
- Live listening on a Mac: speech becomes text on the computer itself.

## How versions are made

- A new version is cut when a piece of work that people would notice is finished, not for every small change.
- Whoever cuts it adds a section at the top of this page from the pull requests merged since the last one, sets `version` in `pyproject.toml`, runs `uv lock`, and adds a line to `versions.tsv`: the number, a tab, and the word `main`.
- Once that is merged, GitHub makes the tag `v<number>` and its release page by itself (`.github/workflows/companion-versions.yml`). It only adds: a version that already has a tag is never changed.
- Do not edit this page in ordinary pull requests. Several people work at once, and they would all be changing the same lines.
