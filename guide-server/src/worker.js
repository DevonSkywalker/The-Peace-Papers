/*
  The Peace Papers: the server behind "Ask the papers". A Cloudflare Worker.

  What it does
  - Answers at one address, /api/ask. The page that asks is ask.html on thepeacepapers.one.
  - Finds the passages of the eight papers that bear on a question (search.js, over the passages in data.js).
  - Holds the Claude API key as a secret, so the key never reaches the page.
  - Gives Claude the guide's rules (rules.js) as the system prompt, then the numbered passages and the question.
  - Sends the page the passages it used, then Claude's reply while it is being written. Claude's thinking is never passed on.
    If Claude cannot answer (the guide is off, busy or at a limit) the page is still sent the passages found.
  - Answers again in simpler words when the page's button "Explain more simply" asks for it, or the visitor's own words do
    ("in layman's terms", "I don't understand"): from the same passages, under the same rules.
  - Takes questions only from the website's own addresses (ALLOWED_ORIGINS).
  - Caps how much one visitor, and all visitors together, can ask in a day.
  - Writes no question and no answer to its logs. For the caps it keeps a count of questions for the day, against a
    scrambled form of the visitor's address that is thrown away at midnight (UTC).
  - What else it keeps depends on the setting FEEDBACK and is set out in feedback.js: nothing ("off"); a line of numbers
    a day, with no words ("counts"); or, as well, for a visitor who turns on the switch on the page, their questions
    and the guide's answers for KEEP_DAYS days ("on"). Two more addresses serve that: /api/feedback, for the page, and
    /slips with /api/slips, the private slip book behind the secret SLIP_PASSPHRASE.

  Settings live in wrangler.jsonc ("vars"), at the top of the repository. The key is a secret named
  ANTHROPIC_API_KEY, set in the Cloudflare dashboard and never written in this repository.
*/
import { DurableObject } from 'cloudflare:workers';
import { RULES } from './rules.js';
import { MADE, SOURCES, PASSAGES, INDEX } from './data.js';
import { find, terms, label, plainer } from './search.js';
import { Book, TOKEN, offered, counting, afterAnswer, feedback, slipPage, slips } from './feedback.js';
export { Book };

export const VERSION = '7';

const SITE = 'https://thepeacepapers.one/';
const CLAUDE_URL = 'https://api.anthropic.com/v1/messages';
const CLAUDE_VERSION = '2026-10-21';
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const FALLBACK = {
  MODEL: 'claude-fable-5-2', EFFORT: 'medium', MAX_TOKENS: 3000, PER_MINUTE: 4, PER_DAY: 10, ALL_PER_DAY: 30,
  ALLOWED_ORIGINS: 'https://thepeacepapers.one,https://www.thepeacepapers.one', FEEDBACK: 'off', KEEP_DAYS: 90
};
/* How much one request may carry: a question, and the two exchanges before it (without their passages). */
const SIZE = { question: 600, earlier: 2, earlierAnswer: 4000, bodyBytes: 24000 };
const DATA = { sources: SOURCES, passages: PASSAGES };

const PLAIN = { 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'x-robots-tag': 'noindex' };
const json = (body, status = 200, extra = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...PLAIN, ...extra } });
const whole = (value, fallback, min, max) => {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
};

function settings(env) {
  const effort = String(env.EFFORT === undefined ? FALLBACK.EFFORT : env.EFFORT).trim().toLowerCase();
  return {
    key: typeof env.ANTHROPIC_API_KEY === 'string' ? env.ANTHROPIC_API_KEY.trim() : '',
    model: String(env.MODEL || FALLBACK.MODEL).trim(),
    effort: EFFORTS.includes(effort) ? effort : '',
    maxTokens: whole(env.MAX_TOKENS, FALLBACK.MAX_TOKENS, 200, 8000),
    perMinute: whole(env.PER_MINUTE, FALLBACK.PER_MINUTE, 1, 120),
    perDay: whole(env.PER_DAY, FALLBACK.PER_DAY, 1, 5000),
    allPerDay: whole(env.ALL_PER_DAY, FALLBACK.ALL_PER_DAY, 1, 1000000),
    feedback: ['on', 'counts'].includes(String(env.FEEDBACK || '').trim().toLowerCase()) ? String(env.FEEDBACK).trim().toLowerCase() : FALLBACK.FEEDBACK,
    pass: typeof env.SLIP_PASSPHRASE === 'string' ? env.SLIP_PASSPHRASE.trim() : '',
    keepDays: whole(env.KEEP_DAYS, FALLBACK.KEEP_DAYS, 1, 365),
    origins: String(env.ALLOWED_ORIGINS === undefined ? FALLBACK.ALLOWED_ORIGINS : env.ALLOWED_ORIGINS).split(',').map(s => s.trim().replace(/\/+$/, '')).filter(Boolean)
  };
}

/* Who may call. A browser always names the page it is on when it posts; only the website's own addresses are let in,
   and a call that names no page may only ask whether the guide is on. */
function caller(request, s) {
  const from = request.headers.get('Origin');
  if (!from) return { ok: request.method === 'GET', cors: {} };
  if (s.origins.includes(from)) return { ok: true, cors: { 'access-control-allow-origin': from, vary: 'Origin' } };
  return { ok: false, cors: {} };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const s = settings(env);
    if (url.pathname === '/slips') return slipPage(request);
    if (url.pathname === '/api/slips') {
      try { return await slips(request, env, s, url.origin); } catch (e) { return json({ error: 'problem' }, 500); }
    }
    if (url.pathname !== '/api/ask' && url.pathname !== '/api/feedback') return json({ error: 'not_found' }, 404);
    const who = caller(request, s);
    if (!who.ok) return json({ error: 'origin' }, 403);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: { ...PLAIN, ...who.cors, 'access-control-allow-methods': 'GET, POST', 'access-control-allow-headers': 'content-type', 'access-control-max-age': '86400' } });
    }
    if (url.pathname === '/api/feedback') {
      try { return await feedback(request, env, s, who.cors); } catch (e) { return json({ error: 'problem' }, 500, who.cors); }
    }
    if (request.method === 'GET') {
      /* "feedback" tells the page what to say of itself: "on" the switch is offered; "counts" only numbers are kept; "off" nothing. */
      const mode = offered(s, env) ? 'on' : counting(s, env) ? 'counts' : 'off';
      return json({ ok: true, guide: s.key && env.METER ? 'on' : 'off', version: VERSION, passages: PASSAGES.length, papers: MADE, feedback: mode, keep_days: s.keepDays, per_day: s.perDay }, 200, who.cors);
    }
    if (request.method !== 'POST') return json({ error: 'method' }, 405, { allow: 'GET, POST, OPTIONS', ...who.cors });
    try {
      return await answer(request, env, s, who.cors);
    } catch (e) {
      return json({ error: 'problem' }, 500, who.cors);   // nothing about the question is written down
    }
  }
};

/* One question in, one answer out. */
async function answer(request, env, s, cors) {
  if (!/^application\/json\b/i.test(request.headers.get('content-type') || '')) return json({ error: 'bad_request' }, 415, cors);
  if (Number(request.headers.get('content-length') || 0) > SIZE.bodyBytes) return json({ error: 'too_long' }, 413, cors);
  let data = null;
  try {
    const raw = await request.text();
    if (raw.length > SIZE.bodyBytes) return json({ error: 'too_long' }, 413, cors);
    data = JSON.parse(raw);
  } catch (e) {
    return json({ error: 'bad_request' }, 400, cors);
  }
  const asked = readQuestion(data);
  if (asked.error) return json({ error: asked.error }, asked.status, cors);

  /* The passages first: a question the papers hold nothing on is told so at once, costs nothing and is not counted.
     Whatever stops Claude from answering after this, the page is still sent the passages, so the visitor has something. */
  const meant = plainly(asked);
  const hits = find(meant.q, DATA, INDEX, { earlier: meant.before });
  if (!hits.length) return json({ none: true }, 200, cors);
  /* With the passages go the website's own definitions of the terms they use: the guide is asked to explain each term of
     the papers and may use nothing but what it is given here. They follow the passages and carry on their numbers. */
  const given = hits.concat(terms(meant.q, hits, DATA));
  const p = given.map(shown);
  if (!s.key || !env.METER) return json({ error: 'setup', p }, 503, cors);

  /* Count the question before Claude is asked. If the count cannot be kept, nothing is sent. */
  let turn = null;
  try {
    const visitor = request.headers.get('CF-Connecting-IP') || 'unknown';
    turn = await env.METER.get(env.METER.idFromName('meter')).take(visitor, { perMinute: s.perMinute, perDay: s.perDay, allPerDay: s.allPerDay });
  } catch (e) {
    return json({ error: 'busy', p }, 503, { 'retry-after': '30', ...cors });
  }
  if (!turn || !turn.ok) {
    return json({ error: (turn && turn.why) || 'busy', p, ...(turn && turn.why === 'day' ? { most: s.perDay } : {}) }, 429, { ...(turn && turn.retry ? { 'retry-after': String(turn.retry) } : {}), ...cors });
  }

  /* How many more questions this visitor may ask today: the page says so from the last three on. */
  const left = Number.isInteger(turn.left) ? { left: turn.left } : {};

  const body = { model: s.model, max_tokens: s.maxTokens, stream: true, system: RULES, messages: turnsFor(asked, given, meant) };
  if (s.effort) body.output_config = { effort: s.effort };
  let upstream = null;
  try {
    upstream = await fetch(CLAUDE_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + s.key, 'anthropic-version': CLAUDE_VERSION },
      body: JSON.stringify(body)
    });
  } catch (e) {
    return json({ error: 'busy', p, ...left }, 502, cors);
  }
  if (!upstream.ok || !upstream.body) {
    const t = await trouble(upstream);
    return json({ error: t.error, p, ...left }, t.status, { ...(t.after ? { 'retry-after': t.after } : {}), ...cors });
  }
  /* When the answer has been written in full: the counts, and the keeping for a visitor who turned the switch on
     (feedback.js). The terms are found the way the search finds them, in the answer itself: an entry of the website's
     list of words whose term the answer uses, though the entry was not among the things given. */
  const after = text => afterAnswer(env, s, {
    text, most: meant.simple ? 8 : 6, question: asked.question + (asked.simple ? ' [Explain more simply]' : ''), share: asked.share, token: asked.token, words: asked.words, shown: p, rules: RULES, made: MADE,
    termsUsed: terms('', [{ p: 'answer', i: -1, s: '', t: text }], DATA, { most: 60, words: 1e9 }).filter(e => !given.some(g => g.i === e.i)).map(e => e.s)
  });
  return new Response(relay(upstream.body, { p, ...left, ...(meant.simple ? { simple: true } : {}) }, after), {
    status: 200,
    headers: { 'content-type': 'application/x-ndjson; charset=utf-8', ...PLAIN, 'cache-control': 'no-store, no-transform', ...cors }
  });
}

/* Checks what the page sent: a question, at most the two exchanges before it, and whether the visitor's switch is on. */
function readQuestion(data) {
  const bad = (error, status) => ({ error, status });
  if (!data || typeof data !== 'object' || Array.isArray(data)) return bad('bad_request', 400);
  if (typeof data.question !== 'string') return bad('bad_request', 400);
  const question = data.question.replace(/\s+/g, ' ').trim();
  if (!question) return bad('bad_request', 400);
  if (question.length > SIZE.question) return bad('too_long', 413);
  const earlier = [];
  if (data.earlier !== undefined) {
    if (!Array.isArray(data.earlier) || data.earlier.length > 12) return bad('bad_request', 400);
    for (const e of data.earlier.slice(-SIZE.earlier)) {
      if (!e || typeof e !== 'object' || typeof e.q !== 'string' || typeof e.a !== 'string') return bad('bad_request', 400);
      const q = e.q.replace(/\s+/g, ' ').trim(), a = e.a.trim();
      if (q.length > SIZE.question || a.length > SIZE.earlierAnswer) return bad('too_long', 413);
      if (q && a) earlier.push({ q, a });
    }
  }
  /* The switch: on only if the page says so and sends the token its browser made. */
  const share = data.share === true && typeof data.id === 'string' && TOKEN.test(data.id);
  /* Which wording of the switch the visitor was shown (its date, with a letter for a second one that day), so that it can be said what they agreed to. */
  const words = typeof data.words === 'string' && /^\d{4}-\d\d-\d\d[a-z]?$/.test(data.words) ? data.words : '';
  /* The page's button "Explain more simply": the same question again, its first answer the last of the exchanges before. */
  return { question, earlier, share, token: share ? data.id : '', words, simple: data.simple === true };
}

/* Simpler words: asked for with the page's button, or in the visitor's own words (search.js, plainer). What is looked for is then
   the question without those words; if they name nothing to look for, the question before is the one meant. Either way the
   passages are those that question had, so that the simpler answer stands on the same ground. `again`: it was answered before. */
const HELPLINE = /\b111\b|\b999\b|\b116 123\b|\b85258\b|\b0800 1111\b/;
export function plainly(asked) {
  const past = asked.earlier.map(e => e.q);
  const said = asked.simple ? { simple: true, rest: asked.question } : plainer(asked.question);
  let k = past.length - 1;
  const care = k >= 0 && HELPLINE.test(asked.earlier[k].a);      // after a reply that gave a helpline nothing is rewritten: the guide reads the visitor's own words
  if (!said.simple || care) return { simple: false, again: false, q: asked.question, before: past[k] || '' };
  if (!said.rest && k < 0) return { simple: true, again: false, q: 'What are the papers about?', before: '' };      // "I don't understand" as the first words
  if (said.rest && said.rest !== past[k]) return { simple: true, again: false, q: said.rest, before: past[k] || '' };
  while (k > 0 && plainer(past[k]).simple && !plainer(past[k]).rest) k -= 1;      // "simpler please", and then "even simpler"
  return { simple: true, again: true, q: past[k], before: past[k - 1] || '' };
}
const SIMPLER_AGAIN = 'The visitor has read the earlier answer to this question and asks for it in simpler words.';
const SIMPLER = 'The visitor asks for simple words.';
const SIMPLER_HOW = ' Write for someone who has never read the papers. Give the main points only. Use everyday words and short sentences, one idea to a sentence, up to eight sentences. Say what a term means in place of the term, and do the same with the papers\u2019 own turns of phrase, such as \u201ctaken up\u201d. Use the same plain words for the same thing all through. Call a view a mistake only where the papers do: one part taken for the whole is incomplete. Keep the numbers in square brackets, and still call a reading a reading.';

/* What Claude reads after the rules: the exchanges before, without their passages or their numbers, then the numbered
   passages for this question and the question itself; and, only if simpler words were asked for, one paragraph that says so. */
export const NUMBERS = /\s*\[\d{1,2}(?:\s*[,;]\s*\d{1,2})*\]/g;
function turnsFor(asked, hits, meant) {
  const turns = [];
  for (const e of asked.earlier) {
    turns.push({ role: 'user', content: 'Earlier question: ' + e.q });
    turns.push({ role: 'assistant', content: e.a.replace(NUMBERS, '') || '(no answer)' });
  }
  const block = hits.map((p, k) => '[' + (k + 1) + '] ' + label(p, SOURCES) + '\n' + p.t).join('\n\n');
  turns.push({ role: 'user', content: 'Passages from the papers:\n\n' + block + '\n\nQuestion: ' + (meant.again ? meant.q : asked.question) + (meant.simple ? '\n\n' + (meant.again ? SIMPLER_AGAIN : SIMPLER) + SIMPLER_HOW : '') });
  return turns;
}

/* A passage as the page shows it under an answer. */
function shown(p, k) {
  const source = SOURCES[p.p] || {};
  return { n: k + 1, where: label(p, SOURCES), text: p.t, words: p.p === 'W', name: source.name || '', link: SITE + (source.pdf || '') };
}

/* Turns a refusal from Claude's API into one plain word for the page. Claude's own wording is not passed on. */
async function trouble(res) {
  let info = null;
  try { info = JSON.parse((await res.text()).slice(0, 4000)); } catch (e) { info = null; }
  const err = (info && info.error) || {};
  const code = String((err.details && err.details.error_code) || '');
  const said = typeof err.message === 'string' ? err.message : '';
  const st = res.status;
  const after = res.headers.get('retry-after') || '';
  if (st === 401 || st === 403 || st === 404) return { error: 'setup', status: 503, after: '' };      // the key or the model name is wrong
  if (st === 400 && /data retention/i.test(said)) return { error: 'setup', status: 503, after: '' };  // the model asks for a setting in the Console
  if (st === 402 || /spend_limit|billing/.test(code) || err.type === 'billing_error' || (st === 400 && /usage limits|credit balance/i.test(said))) {
    return { error: 'paused', status: 503, after: '' };                                                // the money limit has been reached
  }
  if (st === 413) return { error: 'too_long', status: 413, after: '' };
  if (st === 429 || st === 529 || st >= 500) return { error: 'busy', status: 503, after };
  return { error: 'problem', status: 502, after: '' };
}

/* The page is sent small lines of JSON: first {"p":[...],"left":n} with the passages used and the questions left today (and "simple":true if it answers in simpler words), then {"t":"..."} for the words of
   the reply as Claude writes them, then {"done":true,"stop":"..."} or {"error":"..."}. Claude's thinking is never passed on.
   If the exchange was kept for a visitor who turned the switch on, the last line also carries "kept", the name it is
   kept under, so that the page can say so and offer "This answer was wrong". */
function relay(body, first, after) {
  let rest = '', stop = '', failed = '', whole = '';
  const send = (controller, o) => controller.enqueue(JSON.stringify(o) + '\n');
  const read = (controller, line) => {
    if (!line.startsWith('data:')) return;
    let ev = null;
    try { ev = JSON.parse(line.slice(5)); } catch (e) { return; }
    if (!ev || typeof ev !== 'object') return;
    if (ev.type === 'content_block_delta' && ev.delta && ev.delta.type === 'text_delta' && typeof ev.delta.text === 'string') {
      if (ev.delta.text) { whole += ev.delta.text; send(controller, { t: ev.delta.text }); }
    } else if (ev.type === 'message_delta' && ev.delta && typeof ev.delta.stop_reason === 'string') {
      stop = ev.delta.stop_reason;
    } else if (ev.type === 'error') {
      const kind = ev.error && ev.error.type;
      failed = kind === 'overloaded_error' || kind === 'rate_limit_error' ? 'busy' : 'problem';
    }
  };
  const lines = new TransformStream({
    start(controller) { send(controller, first); },
    transform(chunk, controller) {
      rest += chunk;
      const parts = rest.split(/\r?\n/);
      rest = parts.pop();
      for (const line of parts) read(controller, line);
    },
    async flush(controller) {
      if (rest) read(controller, rest);
      let kept = '';
      if (after && !failed && stop === 'end_turn') { try { kept = (await after(whole)) || ''; } catch (e) { kept = ''; } }
      send(controller, failed ? { error: failed } : stop ? { done: true, stop, ...(kept ? { kept } : {}) } : { error: 'interrupted' });
    }
  });
  return body.pipeThrough(new TextDecoderStream()).pipeThrough(lines).pipeThrough(new TextEncoderStream());
}

const hex = bytes => [...bytes].map(b => b.toString(16).padStart(2, '0')).join('');
async function scramble(text) {
  const sum = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return hex(new Uint8Array(sum).slice(0, 16));
}

/* The counter. One small store shared by every visitor (a Durable Object), so the caps hold however
   many copies of the Worker are running. It keeps, for today only: how many questions have been asked in
   all, and how many by each visitor. A visitor is kept as a scrambled form of their address, mixed with
   a random value that is made new each day, so yesterday's and today's cannot be matched up. When the
   day ends (UTC) all of it is deleted: by an alarm set with the day's first question, and, should the alarm
   be late, by the first question of the new day. */
export class Meter extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    this.fast = new Map();   // the last minute's counts, kept in memory only
  }

  async take(visitor, limit) {
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    let book = await this.ctx.storage.get('book');
    if (!book || book.day !== day) {
      await this.ctx.storage.deleteAll();
      book = { day, salt: hex(crypto.getRandomValues(new Uint8Array(16))), all: 0 };
      await this.ctx.storage.put('book', book);
      this.fast.clear();
      try { await this.ctx.storage.setAlarm(Date.parse(day + 'T00:00:00Z') + 86400000 + 1000); } catch (e) { /* then the next day's first question deletes it */ }
    }
    const who = 'v:' + (await scramble(book.salt + '|' + String(visitor)));
    const minute = Math.floor(now / 60000);
    const quick = this.fast.get(who);
    const inMinute = quick && quick.minute === minute ? quick.n : 0;
    if (inMinute >= limit.perMinute) return { ok: false, why: 'minute', retry: 60 - Math.floor((now % 60000) / 1000) };
    if (book.all >= limit.allPerDay) return { ok: false, why: 'all' };
    const used = (await this.ctx.storage.get(who)) || 0;
    if (used >= limit.perDay) return { ok: false, why: 'day' };
    book.all += 1;
    await this.ctx.storage.put({ book, [who]: used + 1 });
    if (this.fast.size > 2000) for (const [k, v] of this.fast) if (v.minute !== minute) this.fast.delete(k);
    this.fast.set(who, { minute, n: inMinute + 1 });
    return { ok: true, left: Math.max(0, Math.min(limit.perDay - used - 1, limit.allPerDay - book.all)) };
  }

  /* Just after midnight (UTC): the day's count is deleted, unless a question of the new day has already begun a new one. */
  async alarm() {
    const book = await this.ctx.storage.get('book');
    if (book && book.day === new Date().toISOString().slice(0, 10)) return;
    await this.ctx.storage.deleteAll();
    this.fast.clear();
  }
}
