# Ask the papers: the guide's server

The small server that lets the page "Ask the papers" (`ask.html`, on thepeacepapers.one) put a visitor's question to Claude. The website itself is served by GitHub Pages; only this server runs on Cloudflare.

## What is here

| Path | What it is |
| --- | --- |
| `../wrangler.jsonc` | The settings Cloudflare deploys with. It sits at the top of the repository. |
| `src/worker.js` | The server, a Cloudflare Worker. Written by hand. |
| `src/feedback.js` | What the server may keep so that the guide's slips can be found and mended: the counts, the visitor's switch and the private slip book. It does nothing while `FEEDBACK` is `off`. Made by the build. |
| `src/search.js` | Finds the passages that bear on a question, and the website's own definitions of the terms those passages use. |
| `src/rules.js` | The guide's rules, given to Claude before every question. Made by the build. |
| `src/data.js` | The eight papers cut into passages, their sources, and the search index. Made by the build. |
| `tests/` | The checks, run with stand-ins for Claude and for Cloudflare's storage. |

`rules.js`, `data.js`, `search.js` and `feedback.js` are made from the working folder kept outside this repository (the rules as approved, and the papers' text as published). Change them there and build; do not edit them here.

## How it goes live

Cloudflare is connected to this repository. Each push to `main` is built and deployed by Cloudflare (Workers Builds, with the command `npx wrangler deploy`). The Worker is named `ask-the-papers`, the same as `name` in `wrangler.jsonc`.

The Claude API key is a secret named `ANTHROPIC_API_KEY`. It is added in the Cloudflare dashboard (the Worker, then Settings, then Variables and Secrets) and is never written in this repository. Until it is added, the server says that the guide is off.

## What the server does

- Answers at one address, `/api/ask`, and only to the website's own pages (`ALLOWED_ORIGINS`).
- Finds up to ten passages for a question, adds the website's own definition of each term they use (up to eight, from its list of words), and gives Claude the rules, those passages and definitions, and the question.
- Sends the page the passages it used, then the answer while it is written. Claude's thinking is never passed on.
- Says so at once, without asking Claude, when the papers hold nothing on a question.
- Answers again in simpler words, from the same passages, when a visitor taps "Explain more simply" under an answer or asks for it in their own words ("in layman's terms", "I don't understand"). It counts as one of the day's questions.
- Caps use: per visitor by the minute and by the day, and for all visitors together by the day.
- Three more addresses belong to the switch and the slip book, set out below: `/api/feedback`, `/slips` and `/api/slips`. They keep nothing and show nothing while `FEEDBACK` is `off` or no passphrase is set.

## What the server keeps

The server writes no logs. For the caps it keeps today's count of questions: one number for everyone, and one for each visitor against a scrambled form of their address. The scramble uses a random value that is made new each day, and all of it is deleted when the day ends (UTC). The page says so, and from the last three questions on it tells a visitor how many are left today.

What else is kept depends on the setting `FEEDBACK`, which is now `on`. The page asks the server what it is set to and tells visitors what the website keeps accordingly. The settings are:

- `off`: nothing else.
- `counts`: after each answer a script marks the slips it can see (a quotation that is not word for word, a number that was not given, and the like), and the server keeps how many answers showed each mark that day. Numbers only: no words, and nothing about who asked.
- `on`: the counts, and a switch on the page, off each time the page opens. A visitor who turns it on has their questions and the guide's answers kept for `KEEP_DAYS` days, so that mistakes can be read and mended. Kept with them: the names of the passages the guide was given, the marks, the minute, the date of the wording of the switch they were shown, and a scrambled form of a random token made in the visitor's browser, so that "Delete what I sent" can find what that browser sent. Never kept: the visitor's address, or any exchange in which the guide gave a helpline.

What is kept can be read in one place, the slip book: a page at `/slips` on the server's own address, behind a passphrase. The passphrase is a secret named `SLIP_PASSPHRASE`, added in the Cloudflare dashboard like the key and never written in this repository. Until it is set, with twelve characters or more, the switch is not offered and no exchange is kept (the counts are). `src/feedback.js` says exactly what is kept and for how long.

A question is sent to Anthropic, the company that makes Claude, to write the answer. For the model used here Anthropic keeps prompts and answers for 30 days for safety checks and then deletes them, except what its safety systems flag or the law requires it to keep:
https://support.claude.com/articles/15425996-data-retention-practices-for-covered-models/

## Settings

These are in `wrangler.jsonc`, under `vars`. Change one, push, and Cloudflare deploys it.

| Name | Now | What it does |
| --- | --- | --- |
| `MODEL` | `claude-fable-5-2` | The Claude model that writes the answers. |
| `EFFORT` | `medium` | How much Claude thinks before it answers: `low`, `medium` or `high`. |
| `MAX_TOKENS` | `3000` | The most one answer may use, thinking included. |
| `PER_MINUTE` | `4` | Questions one visitor may ask in a minute. |
| `PER_DAY` | `10` | Questions one visitor may ask in a day. |
| `ALL_PER_DAY` | `30` | Questions all visitors together may ask in a day. |
| `ALLOWED_ORIGINS` | the website's two addresses | The only pages that may ask. |
| `FEEDBACK` | `on` | What the server keeps: `off` nothing, `counts` a line of numbers a day, `on` the counts and the visitor's switch. |
| `KEEP_DAYS` | `90` | How long a kept exchange is held before it is deleted. The page says the same number. |

The monthly spend limit in the Claude Console is the hard stop on cost. These caps keep one busy day from using the month up.

## Checks

From the top of the repository:

```
node --import ./guide-server/tests/register.mjs guide-server/tests/server.test.mjs
node --import ./guide-server/tests/register.mjs guide-server/tests/feedback.test.mjs
```

They run the server's code against a stand-in for Claude and for Cloudflare's storage. Nothing in it calls the real Claude API or the real Cloudflare.
