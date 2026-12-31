# Ask the papers: the guide's server

The small server that lets the page "Ask the papers" (`ask.html`, on thepeacepapers.one) put a visitor's question to Claude. The website itself is served by GitHub Pages; only this server runs on Cloudflare.

## What is here

| Path | What it is |
| --- | --- |
| `../wrangler.jsonc` | The settings Cloudflare deploys with. It sits at the top of the repository. |
| `src/worker.js` | The server, a Cloudflare Worker. Written by hand. |
| `src/search.js` | Finds the passages that bear on a question, and the website's own definitions of the terms those passages use. |
| `src/rules.js` | The guide's rules, given to Claude before every question. Made by the build. |
| `src/data.js` | The eight papers cut into passages, their sources, and the search index. Made by the build. |
| `tests/` | The checks, run with stand-ins for Claude and for Cloudflare's storage. |

`rules.js`, `data.js` and `search.js` are made from the working folder kept outside this repository (the rules as approved, and the papers' text as published). Change them there and build; do not edit them here.

## How it goes live

Cloudflare is connected to this repository. Each push to `main` is built and deployed by Cloudflare (Workers Builds, with the command `npx wrangler deploy`). The Worker is named `ask-the-papers`, the same as `name` in `wrangler.jsonc`.

The Claude API key is a secret named `ANTHROPIC_API_KEY`. It is added in the Cloudflare dashboard (the Worker, then Settings, then Variables and Secrets) and is never written in this repository. Until it is added, the server says that the guide is off.

## What the server does

- Answers at one address, `/api/ask`, and only to the website's own pages (`ALLOWED_ORIGINS`).
- Finds up to ten passages for a question, adds the website's own definition of each term they use (up to eight, from its list of words), and gives Claude the rules, those passages and definitions, and the question.
- Sends the page the passages it used, then the answer while it is written. Claude's thinking is never passed on.
- Says so at once, without asking Claude, when the papers hold nothing on a question.
- Caps use: per visitor by the minute and by the day, and for all visitors together by the day.

## What the server keeps

No questions, no answers and no logs. The only thing kept is today's count of questions: one number for everyone, and one for each visitor against a scrambled form of their address. The scramble uses a random value that is made new each day, and everything from the day before is deleted at the first question of a new day (UTC).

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

The monthly spend limit in the Claude Console is the hard stop on cost. These caps keep one busy day from using the month up.

## Checks

From the top of the repository:

```
node --import ./guide-server/tests/register.mjs guide-server/tests/server.test.mjs
```

It runs the server's code against a stand-in for Claude and for Cloudflare's storage. Nothing in it calls the real Claude API or the real Cloudflare.
