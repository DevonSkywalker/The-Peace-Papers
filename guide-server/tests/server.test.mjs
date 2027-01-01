/*
  Tests for the server behind "Ask the papers" (guide-server/src/worker.js), run in Node with a stand-in for Claude and
  for Cloudflare's storage. Nothing here calls the real Claude API or the real Cloudflare.

  Run from the top of the repository:  node --import ./guide-server/tests/register.mjs guide-server/tests/server.test.mjs
*/
import assert from 'node:assert/strict';
import worker, { Meter, VERSION, NUMBERS } from '../src/worker.js';
import { RULES } from '../src/rules.js';
import { PASSAGES } from '../src/data.js';

const SITE = 'https://thepeacepapers.one';
const API = 'https://ask-the-papers.example.workers.dev/api/ask';
const KEY = 'test-key-not-a-real-one';
let passed = 0;
const results = [];
async function test(name, fn) {
  try { await fn(); passed += 1; results.push('ok   ' + name); }
  catch (e) { results.push('FAIL ' + name + '\n     ' + String(e && e.stack || e).split('\n').slice(0, 6).join('\n     ')); }
}

/* ---- stand-ins ---- */
function fakeStorage() {
  const map = new Map();
  return {
    map,
    async get(k) { return structuredClone(map.get(k)); },
    async put(a, b) { if (typeof a === 'string') map.set(a, structuredClone(b)); else for (const [k, v] of Object.entries(a)) map.set(k, structuredClone(v)); },
    async deleteAll() { map.clear(); },
    alarm: null, async setAlarm(when) { this.alarm = when; }
  };
}
function envWith(extra = {}) {
  const storage = fakeStorage();
  const meter = new Meter({ storage }, {});
  return { env: { ANTHROPIC_API_KEY: KEY, METER: { idFromName: n => n, get: () => meter }, ...extra }, storage, meter };
}
const sse = events => events.map(e => (typeof e === 'string' ? e : 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n')).join('');
/* A reply as Claude's API streams it: a thinking block first (its words withheld from the page), then the text. */
function replyEvents(words, stop = 'end_turn') {
  return [
    { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', content: [], model: 'claude-fable-5-2', stop_reason: null, usage: { input_tokens: 10, output_tokens: 1 } } },
    { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'SECRET THOUGHTS that must never reach the page' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'EqQBCgIYAhIM' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } },
    { type: 'ping' },
    ...words.map(w => ({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: w } })),
    { type: 'content_block_stop', index: 1 },
    { type: 'message_delta', delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 15 } },
    { type: 'message_stop' }
  ];
}
/* Sends the bytes in awkward pieces, so events are split in the middle, as a network would. */
function streamOf(text, size = 37) {
  const bytes = new TextEncoder().encode(text);
  let at = 0;
  return new ReadableStream({ pull(c) { if (at >= bytes.length) { c.close(); return; } c.enqueue(bytes.slice(at, at + size)); at += size; } });
}
const WORDS = ['The papers describe the witness as ', 'always present [1]. ', 'It is taken up, ', 'never gained [3].'];
let calls = [];
let claude = null;   // what the stand-in for Claude does next
const good = (events = replyEvents(WORDS)) => async () => new Response(streamOf(sse(events)), { status: 200, headers: { 'content-type': 'text/event-stream' } });
const refusal = (status, error, headers = {}) => async () => new Response(JSON.stringify({ type: 'error', error }), { status, headers });
globalThis.fetch = async (url, init) => { calls.push({ url: String(url), init }); return claude(url, init); };
function fresh() { calls = []; claude = good(); }

const post = (body, { env, origin = SITE, ip = '203.0.113.7', type = 'application/json', raw } = {}) =>
  worker.fetch(new Request(API, { method: 'POST', headers: { ...(type ? { 'content-type': type } : {}), ...(origin ? { Origin: origin } : {}), 'CF-Connecting-IP': ip }, body: raw !== undefined ? raw : JSON.stringify(body) }), env);
const lines = async res => (await res.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));

/* ---- the tests ---- */
await test('says whether the guide is on, to a plain visit', async () => {
  fresh(); const { env } = envWith();
  const on = await worker.fetch(new Request(API), env);
  assert.equal(on.status, 200);
  assert.deepEqual(await on.json(), { ok: true, guide: 'on', version: VERSION, passages: PASSAGES.length, papers: (await import('../src/data.js')).MADE, feedback: 'off', keep_days: 90, per_day: 10 });
  const off = await (await worker.fetch(new Request(API), { METER: env.METER })).json();
  assert.equal(off.guide, 'off');
  assert.equal(calls.length, 0);
});

await test('answers at its own addresses only', async () => {
  fresh(); const { env } = envWith();
  for (const path of ['/', '/api/', '/api/guide', '/api/ask/x', '/ask.html']) {
    const res = await worker.fetch(new Request('https://ask-the-papers.example.workers.dev' + path), env);
    assert.equal(res.status, 404, path); assert.deepEqual(await res.json(), { error: 'not_found' });
  }
});

await test('takes questions only from the website', async () => {
  fresh(); const { env } = envWith();
  for (const origin of ['https://example.com', 'https://thepeacepapers.one.evil.example', 'http://thepeacepapers.one', null]) {
    const res = await post({ question: 'What is the witness?' }, { env, origin });
    assert.equal(res.status, 403, String(origin)); assert.deepEqual(await res.json(), { error: 'origin' });
  }
  assert.equal(calls.length, 0);
  for (const origin of [SITE, 'https://www.thepeacepapers.one']) {
    const res = await post({ question: 'What is the witness?' }, { env, origin });
    assert.equal(res.status, 200); assert.equal(res.headers.get('access-control-allow-origin'), origin); assert.equal(res.headers.get('vary'), 'Origin');
    await res.text();
  }
  const pre = await worker.fetch(new Request(API, { method: 'OPTIONS', headers: { Origin: SITE, 'access-control-request-method': 'POST' } }), env);
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), SITE); assert.match(pre.headers.get('access-control-allow-headers'), /content-type/);
  const other = await worker.fetch(new Request(API, { method: 'OPTIONS', headers: { Origin: 'https://example.com' } }), env);
  assert.equal(other.status, 403);
  const extra = envWith({ ALLOWED_ORIGINS: 'http://127.0.0.1:8850' });
  assert.equal((await post({ question: 'What is the witness?' }, { env: extra.env, origin: 'http://127.0.0.1:8850' })).status, 200);
  assert.equal((await post({ question: 'What is the witness?' }, { env: extra.env, origin: SITE })).status, 403);
});

await test('gives Claude the rules, the numbered passages and the question, on the chosen model', async () => {
  fresh(); const { env } = envWith();
  const res = await post({ question: '  What is   the witness? ' }, { env }); await res.text();
  assert.equal(calls.length, 1);
  const { url, init } = calls[0]; const body = JSON.parse(init.body);
  assert.equal(url, 'https://api.anthropic.com/v1/messages');
  assert.equal(init.headers.authorization, 'Bearer ' + KEY); assert.equal(init.headers['anthropic-version'], '2026-10-21');
  assert.equal(body.model, 'claude-fable-5-2'); assert.equal(body.max_tokens, 3000); assert.equal(body.stream, true);
  assert.deepEqual(body.output_config, { effort: 'medium' });
  assert.equal(body.system, RULES);
  assert.equal(body.messages.length, 1); assert.equal(body.messages[0].role, 'user');
  const text = body.messages[0].content;
  assert.ok(text.startsWith('Passages from the papers:\n\n[1] ')); assert.ok(text.endsWith('\n\nQuestion: What is the witness?'));
  const numbered = (text.match(/\n\n\[\d+\] /g) || []).length;                  // ten passages, then the website's definitions of the terms they use
  assert.ok(numbered > 10 && numbered <= 18, 'ten passages and up to eight definitions: ' + numbered);
  assert.ok(text.includes('\n\n[' + numbered + '] The website’s list of words, ') && !text.includes('[' + (numbered + 1) + '] '));
  const m = envWith({ MODEL: 'claude-opus-5-6', EFFORT: 'high', MAX_TOKENS: '900' });
  await (await post({ question: 'What is the witness?' }, { env: m.env })).text();
  const b2 = JSON.parse(calls[1].init.body);
  assert.equal(b2.model, 'claude-opus-5-6'); assert.deepEqual(b2.output_config, { effort: 'high' }); assert.equal(b2.max_tokens, 900);
});

await test('sends the page the passages used, then the reply as it is written, and never the thinking', async () => {
  fresh(); const { env } = envWith();
  const res = await post({ question: 'What is the witness?' }, { env });
  assert.match(res.headers.get('content-type'), /application\/x-ndjson/); assert.match(res.headers.get('cache-control'), /no-store/);
  const raw = await res.clone().text(); const out = await lines(res);
  assert.ok(!raw.includes('SECRET') && !raw.includes('signature'));
  const first = out[0]; assert.ok(Array.isArray(first.p) && first.p.length > 10 && first.p.length <= 18);
  assert.ok(first.p.slice(10).every(p => p.words), 'what follows the ten passages are entries of the website’s list of words');
  assert.equal(new Set(first.p.map(p => p.text)).size, first.p.length, 'no passage or definition is given twice');
  const sent = JSON.parse(calls[0].init.body).messages[0].content;
  first.p.forEach((p, k) => {
    assert.equal(p.n, k + 1); assert.ok(p.where && p.text && p.link.startsWith(SITE + '/'));
    assert.ok(sent.includes('[' + p.n + '] ' + p.where + '\n' + p.text), 'the page is shown the passage Claude was given');
    assert.ok(PASSAGES.some(x => x.t === p.text));
    assert.ok(p.words ? p.link === SITE + '/#words' : /\/pdf\/the-peace-papers-.*\.pdf$/.test(p.link));
  });
  assert.equal(out.slice(1, -1).map(o => o.t).join(''), WORDS.join(''));
  assert.deepEqual(out[out.length - 1], { done: true, stop: 'end_turn' });
});

await test('sends the website’s own definition of the terms the passages use, and of the term asked about', async () => {
  fresh(); const { env } = envWith({ PER_MINUTE: '100' });
  const ask = async question => { const out = await lines(await post({ question }, { env })); return out[0].p; };
  const empathy = await ask('Why does empathy tire people out?');
  const heads = empathy.slice(10).map(p => p.where);
  for (const term of ['I1, the felt perspective', 'I2, the understanding perspective', 'I3, the witness’s eye'.replace('’', "'"), 'A senseplex', 'A transplex']) {
    assert.ok(heads.includes('The website’s list of words, ' + term), 'the definition of ' + term + ' goes with the passages: ' + heads.join(' | '));
  }
  assert.ok(empathy.slice(10).reduce((a, p) => a + p.text.split(/\s+/).length, 0) <= 380, 'the definitions stay within their words');
  const maoa = await ask('What does MAOA have to do with the papers?');
  assert.ok(maoa.some(p => p.where === 'The website’s list of words, Cyclic reinforcement'));
  const halves = await ask('What are the two halves of peace?');
  assert.equal(halves.filter(p => p.where === 'The website’s list of words, The two halves of peace').length, 1, 'an entry the search already found is not added again');
  assert.ok(halves.some(p => p.where.endsWith("I3, the witness's eye")), 'the witness, which those passages only name, comes with its definition');
});

await test('carries the two exchanges before, without their passages or numbers', async () => {
  fresh(); const { env } = envWith();
  const earlier = [{ q: 'First?', a: 'One [1].' }, { q: 'What is the witness?', a: 'Always present [1]. Taken up [2, 4].' }, { q: 'And π?', a: 'A mark [3] and not a name.' }];
  await (await post({ question: 'How is it tested?', earlier }, { env })).text();
  const turns = JSON.parse(calls[0].init.body).messages;
  assert.deepEqual(turns.map(t => t.role), ['user', 'assistant', 'user', 'assistant', 'user']);
  assert.equal(turns[0].content, 'Earlier question: What is the witness?'); assert.equal(turns[1].content, 'Always present. Taken up.');
  assert.equal(turns[2].content, 'Earlier question: And π?'); assert.equal(turns[3].content, 'A mark and not a name.');
  assert.ok(turns[4].content.endsWith('Question: How is it tested?'));
  assert.equal('x [1] y [2, 4] z [12;3].'.replace(NUMBERS, ''), 'x y z.');
});

await test('turns away what is malformed or too long, before anything is counted or sent', async () => {
  fresh(); const { env, storage } = envWith();
  const cases = [
    [{}, 400, 'bad_request'], [{ question: 5 }, 400, 'bad_request'], [{ question: '   ' }, 400, 'bad_request'], [[1], 400, 'bad_request'],
    [{ question: 'x'.repeat(601) }, 413, 'too_long'], [{ question: 'ok?', earlier: 'no' }, 400, 'bad_request'],
    [{ question: 'ok?', earlier: [{ q: 'a', a: 5 }] }, 400, 'bad_request'], [{ question: 'ok?', earlier: [{ q: 'a', a: 'y'.repeat(4001) }] }, 413, 'too_long']
  ];
  for (const [body, status, error] of cases) {
    const res = await post(body, { env }); assert.equal(res.status, status, JSON.stringify(body).slice(0, 40)); assert.deepEqual(await res.json(), { error });
  }
  assert.equal((await post(null, { env, raw: '{not json' })).status, 400);
  assert.equal((await post({ question: 'ok?' }, { env, type: 'text/plain' })).status, 415);
  assert.equal((await post(null, { env, raw: JSON.stringify({ question: 'ok?', pad: 'z'.repeat(30000) }) })).status, 413);
  assert.equal(calls.length, 0); assert.equal(storage.map.size, 0);
});

await test('brings a paper’s own opening passages when the question names the paper', async () => {
  /* Before 31 December 2026, 23:20, "What is paper I about?" found nothing: "paper", "I" and "about" are not searched on. */
  for (const [question, name] of [['What is paper I about?', 'Paper I'], ['What is paper V about?', 'Paper V'], ['What is the Unifying Paper about?', 'The Unifying Paper']]) {
    fresh(); const { env } = envWith();
    const got = await lines(await post({ question }, { env }));
    const p = got[0].p.filter(x => !x.words);
    assert.ok(p.length >= 4, question + ': ' + p.length + ' passages');
    assert.ok(p.every(x => x.where.startsWith(name + ', ')), question + ': ' + p.map(x => x.where).join(' | '));
    assert.equal(p[0].where, name + ', Abstract');
    assert.ok(p.some(x => x.where === name + ', About this paper'));
    assert.ok(got[0].p.length > p.length, 'definitions follow the passages');
  }
});

await test('says so at once when the papers hold nothing on a question, without counting or asking Claude', async () => {
  fresh(); const { env, storage } = envWith();
  const res = await post({ question: 'zzqx wvvk?' }, { env });
  assert.equal(res.status, 200); assert.deepEqual(await res.json(), { none: true });
  assert.equal(calls.length, 0); assert.equal(storage.map.size, 0);
});

await test('is off, plainly, until the key is added', async () => {
  fresh(); const { env } = envWith();
  const res = await post({ question: 'What is the witness?' }, { env: { METER: env.METER } });
  assert.equal(res.status, 503); const said = await res.json();
  assert.equal(said.error, 'setup'); assert.ok(said.p.length > 10, 'the passages found are sent even when Claude cannot be asked'); assert.equal(calls.length, 0);
});

await test('caps one visitor by the minute and by the day, and all visitors by the day', async () => {
  fresh();
  const a = envWith({ PER_MINUTE: '2', PER_DAY: '50', ALL_PER_DAY: '50' });
  for (let i = 0; i < 2; i++) assert.equal((await post({ question: 'What is the witness?' }, { env: a.env })).status, 200);
  const third = await post({ question: 'What is the witness?' }, { env: a.env });
  assert.equal(third.status, 429); const t3 = await third.json(); assert.equal(t3.error, 'minute'); assert.ok(t3.p.length > 10); assert.ok(Number(third.headers.get('retry-after')) >= 1);
  assert.equal((await post({ question: 'What is the witness?' }, { env: a.env, ip: '203.0.113.8' })).status, 200, 'another visitor is not held back');
  const b = envWith({ PER_MINUTE: '50', PER_DAY: '1', ALL_PER_DAY: '50' });
  assert.equal((await post({ question: 'What is the witness?' }, { env: b.env })).status, 200);
  const day = await post({ question: 'What is the witness?' }, { env: b.env }); assert.equal(day.status, 429); assert.equal((await day.json()).error, 'day');
  const c = envWith({ PER_MINUTE: '50', PER_DAY: '50', ALL_PER_DAY: '2' });
  assert.equal((await post({ question: 'What is the witness?' }, { env: c.env, ip: '203.0.113.1' })).status, 200);
  assert.equal((await post({ question: 'What is the witness?' }, { env: c.env, ip: '203.0.113.2' })).status, 200);
  const all = await post({ question: 'What is the witness?' }, { env: c.env, ip: '203.0.113.3' }); assert.equal(all.status, 429); assert.equal((await all.json()).error, 'all');
  assert.equal(calls.length, 6, 'only the six questions let through were sent to Claude: the three turned away were not');
});

await test('says how many questions are left today, and deletes the count when the day ends', async () => {
  fresh();
  const a = envWith({ PER_MINUTE: '50', PER_DAY: '4', ALL_PER_DAY: '50' }), q = { question: 'What is the witness?' };
  const left = [];
  for (let i = 0; i < 4; i++) left.push((await lines(await post(q, { env: a.env })))[0].left);
  assert.deepEqual(left, [3, 2, 1, 0]);
  const over = await (await post(q, { env: a.env })).json(); assert.equal(over.error, 'day'); assert.equal(over.most, 4); assert.equal(over.left, undefined);
  assert.equal((await lines(await post(q, { env: a.env, ip: '203.0.113.8' })))[0].left, 3, 'another visitor has a count of their own');
  const b = envWith({ PER_MINUTE: '50', PER_DAY: '10', ALL_PER_DAY: '3' });
  assert.equal((await lines(await post(q, { env: b.env, ip: '203.0.113.1' })))[0].left, 2, 'never more than all visitors have left together');
  assert.equal((await lines(await post(q, { env: b.env, ip: '203.0.113.2' })))[0].left, 1);
  const all = await (async () => { await (await post(q, { env: b.env })).text(); return (await post(q, { env: b.env })).json(); })(); assert.equal(all.error, 'all'); assert.equal(all.most, undefined);
  claude = refusal(529, { type: 'overloaded_error', message: 'x' });
  const c = envWith({ PER_MINUTE: '50' }); assert.equal((await (await post(q, { env: c.env })).json()).left, 9, 'a question that Claude could not answer is counted, and the page is told');
  /* the day's end */
  const today = new Date().toISOString().slice(0, 10), midnight = Date.parse(today + 'T00:00:00Z') + 86400000;
  assert.ok(a.storage.alarm > midnight && a.storage.alarm <= midnight + 60000, 'the alarm is set for just after midnight, UTC');
  await a.meter.alarm(); assert.ok(a.storage.map.size > 1, 'the count of the day that is running stays');
  a.storage.map.set('book', { ...a.storage.map.get('book'), day: '2000-01-01' });
  await a.meter.alarm(); assert.equal(a.storage.map.size, 0, 'the count of a day that has ended is deleted, with no one asking');
});

await test('answers again in simpler words from the same passages, and leaves every other question as it is', async () => {
  fresh(); const { env } = envWith({ PER_MINUTE: '50', PER_DAY: '50', ALL_PER_DAY: '50' }); const q = 'What is the in-group paradox?', a = 'A paradox [1].';
  const first = await lines(await post({ question: q }, { env })); const one = JSON.parse(calls[0].init.body);
  assert.ok(one.messages[0].content.endsWith('\n\nQuestion: ' + q)); assert.equal(first[0].simple, undefined);
  for (const [asked, more] of [[q, { simple: true }], ['In layman’s terms please', {}], ["I don't understand", {}], ['in simpme terms', {}]]) {
    const again = await lines(await post({ question: asked, earlier: [{ q: 'What is a hat?', a }, { q, a }], ...more }, { env })); const two = JSON.parse(calls.at(-1).init.body), text = two.messages.at(-1).content;
    assert.equal(two.system, RULES); assert.equal(again[0].simple, true, asked); assert.ok(text.includes('\n\nQuestion: ' + q + '\n\nThe visitor has read the earlier answer to this question and asks for it in simpler words.'), asked);
  }
  const own = await lines(await post({ question: 'Explain the in-group paradox in layman’s terms' }, { env })); assert.ok(own[0].p.some(p => p.where.endsWith('The in-group paradox'))); const same = await lines(await post({ question: 'Explain the in-group paradox' }, { env })); assert.deepEqual(own[0].p, same[0].p, 'the words that ask for simple words are not searched for');
  for (const other of ['What does harsh parenting do to a child?', 'I can’t get over my loss', 'Is the witness simply consciousness?']) { const out = await lines(await post({ question: other }, { env })); assert.equal(out[0].simple, undefined, other); assert.ok(JSON.parse(calls.at(-1).init.body).messages[0].content.endsWith('\n\nQuestion: ' + other), other); }
  const care = [{ q: 'I feel like there is no point any more', a: 'You deserve help right now. Call Samaritans on 116 123.' }]; await (await post({ question: 'Can you say that more simply?', earlier: care }, { env })).text();
  assert.ok(JSON.parse(calls.at(-1).init.body).messages.at(-1).content.endsWith('\n\nQuestion: Can you say that more simply?'), 'after a helpline the visitor’s own words go as they are');
  const night = [{ q: 'I feel a presence in my room at night', a: 'That sounds frightening. For help at night, call 111 and choose the mental health option.' }]; await (await post({ question: 'Can you say that more simply?', earlier: night }, { env })).text();
  assert.ok(JSON.parse(calls.at(-1).init.body).messages.at(-1).content.endsWith('\n\nQuestion: Can you say that more simply?'), 'the same after the line on 111 at night');
  assert.ok(RULES.includes('If the visitor is frightened by a presence at night, give this UK line too: “For help at night, call 111 and choose the mental health option.”'));
});

await test('keeps only a count: no address, no question, no answer', async () => {
  fresh(); const { env, storage } = envWith();
  await (await post({ question: 'What is the witness?' }, { env, ip: '203.0.113.99' })).text();
  const kept = JSON.stringify([...storage.map]);
  assert.ok(!kept.includes('203.0.113.99') && !kept.includes('witness') && !kept.includes('always present'));
  const keys = [...storage.map.keys()]; assert.deepEqual(keys.filter(k => k !== 'book').map(k => /^v:[0-9a-f]{32}$/.test(k)), [true]);
  assert.equal(storage.map.get('book').all, 1);
  const before = storage.map.get('book').salt;
  storage.map.set('book', { ...storage.map.get('book'), day: '2000-01-01' });
  await (await post({ question: 'What is the witness?' }, { env, ip: '203.0.113.99' })).text();
  assert.equal(storage.map.get('book').all, 1, 'a new day starts the count again'); assert.notEqual(storage.map.get('book').salt, before); assert.equal(storage.map.size, 2);
});

await test('writes nothing to a log', async () => {
  fresh(); const { env } = envWith();
  const seen = []; const keep = {};
  for (const m of ['log', 'info', 'warn', 'error', 'debug']) { keep[m] = console[m]; console[m] = (...a) => seen.push(a); }
  try {
    await (await post({ question: 'What is the witness?' }, { env })).text();
    claude = refusal(500, { type: 'api_error', message: 'boom' }); await (await post({ question: 'What is the witness?' }, { env })).text();
    claude = async () => { throw new Error('network down'); }; await (await post({ question: 'What is the witness?' }, { env })).text();
  } finally { for (const m of Object.keys(keep)) console[m] = keep[m]; }
  assert.equal(seen.length, 0);
});

await test('turns each refusal from Claude into one plain word', async () => {
  const { env } = envWith({ PER_MINUTE: '100', PER_DAY: '100', ALL_PER_DAY: '100' });   // more calls here than one visitor's day allows
  const cases = [
    [refusal(401, { type: 'authentication_error', message: 'invalid x-api-key' }), 503, 'setup'],
    [refusal(404, { type: 'not_found_error', message: 'model: nope' }), 503, 'setup'],
    [refusal(400, { type: 'invalid_request_error', message: 'This model requires data retention to be enabled for the workspace.' }), 503, 'setup'],
    [refusal(402, { type: 'billing_error', message: 'x' }), 503, 'paused'],
    [refusal(400, { type: 'invalid_request_error', message: 'You have reached your specified API usage limits.' }), 503, 'paused'],
    [refusal(400, { type: 'invalid_request_error', message: 'Your credit balance is too low.' }), 503, 'paused'],
    [refusal(429, { type: 'rate_limit_error', message: 'x' }, { 'retry-after': '7' }), 503, 'busy'],
    [refusal(529, { type: 'overloaded_error', message: 'x' }), 503, 'busy'],
    [refusal(500, { type: 'api_error', message: 'x' }), 503, 'busy'],
    [refusal(400, { type: 'invalid_request_error', message: 'something else' }), 502, 'problem'],
    [async () => { throw new Error('network down'); }, 502, 'busy']
  ];
  for (const [how, status, error] of cases) {
    fresh(); claude = how;
    const res = await post({ question: 'What is the witness?' }, { env });
    assert.equal(res.status, status, error); const said = await res.json(); assert.equal(said.error, error); assert.ok(said.p.length > 10);
    assert.ok(!JSON.stringify(said).includes('x-api-key') && !JSON.stringify(said).includes('something else'), "Claude's own wording is not passed on");
    assert.equal(res.headers.get('access-control-allow-origin'), SITE);
  }
  fresh(); claude = refusal(429, { type: 'rate_limit_error', message: 'x' }, { 'retry-after': '7' });
  assert.equal((await post({ question: 'What is the witness?' }, { env })).headers.get('retry-after'), '7');
});

await test('ends a reply that breaks off with a plain word, keeping what was written', async () => {
  const { env } = envWith({ PER_MINUTE: '100' });
  fresh(); claude = good(replyEvents(WORDS).slice(0, -2));
  let out = await lines(await post({ question: 'What is the witness?' }, { env }));
  assert.equal(out.slice(1, -1).map(o => o.t).join(''), WORDS.join('')); assert.deepEqual(out[out.length - 1], { error: 'interrupted' });
  fresh(); claude = good([...replyEvents(WORDS).slice(0, 9), { type: 'error', error: { type: 'overloaded_error', message: 'x' } }]);
  out = await lines(await post({ question: 'What is the witness?' }, { env })); assert.deepEqual(out[out.length - 1], { error: 'busy' });
  fresh(); claude = good(replyEvents(WORDS, 'max_tokens'));
  out = await lines(await post({ question: 'What is the witness?' }, { env })); assert.deepEqual(out[out.length - 1], { done: true, stop: 'max_tokens' });
});

await test('refuses other ways of calling', async () => {
  fresh(); const { env } = envWith();
  const res = await worker.fetch(new Request(API, { method: 'PUT', headers: { Origin: SITE } }), env);
  assert.equal(res.status, 405); assert.match(res.headers.get('allow'), /POST/);
});

console.log(results.join('\n'));
console.log('\n' + passed + ' of ' + results.length + ' passed');
if (passed !== results.length) process.exit(1);
