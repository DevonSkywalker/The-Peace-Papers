/*
  Tests for what the server behind "Ask the papers" keeps (guide-server/src/feedback.js): the counts, the visitor's switch
  and the slip book. Run in Node with a stand-in for Claude and for Cloudflare's storage. Nothing here calls the real
  Claude API or the real Cloudflare, and the passphrase below is for these tests and for nothing else.

  Run from the top of the repository:  node --import ./guide-server/tests/register.mjs guide-server/tests/feedback.test.mjs
*/
import assert from 'node:assert/strict';
import worker, { Meter, Book, VERSION } from '../src/worker.js';
import { marks, sentences, MARKS, KEEP_MOST } from '../src/feedback.js';
import { RULES } from '../src/rules.js';

const SITE = 'https://thepeacepapers.one';
const HOST = 'https://ask-the-papers.example.workers.dev';
const API = HOST + '/api/ask', FEEDBACK = HOST + '/api/feedback', SLIPS = HOST + '/api/slips';
const KEY = 'test-key-not-a-real-one', PASS = 'a passphrase for the tests only';
const TOKEN = '0123456789abcdef0123456789abcdef', OTHER = 'fedcba9876543210fedcba9876543210';
const TODAY = new Date().toISOString().slice(0, 10);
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
    map, alarm: null,
    async get(k) { return structuredClone(map.get(k)); },
    async put(a, b) { if (typeof a === 'string') map.set(a, structuredClone(b)); else for (const [k, v] of Object.entries(a)) map.set(k, structuredClone(v)); },
    async delete(k) { for (const key of Array.isArray(k) ? k : [k]) map.delete(key); },
    async deleteAll() { map.clear(); },
    async list({ prefix = '' } = {}) { return new Map([...map.entries()].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, structuredClone(v)])); },
    async getAlarm() { return this.alarm; }, async setAlarm(when) { this.alarm = when; }
  };
}
function envWith(extra = {}) {
  const meter = new Meter({ storage: fakeStorage() }, {});
  const store = fakeStorage(), book = new Book({ storage: store }, {});
  return { env: { ANTHROPIC_API_KEY: KEY, METER: { idFromName: n => n, get: () => meter }, BOOK: { idFromName: n => n, get: () => book }, PER_MINUTE: '100', PER_DAY: '1000', ALL_PER_DAY: '1000', ...extra }, store, book };
}
const sse = events => events.map(e => 'event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n').join('');
const reply = (text, stop = 'end_turn') => sse([
  { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'SECRET THOUGHTS' } },
  ...text.match(/[\s\S]{1,23}/g).map(w => ({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: w } })),
  { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 15 } }
]);
const PLAIN_ANSWER = 'The papers describe the witness as always present [1]. It is taken up or discovered, never gained [2].';
const SLIPPED = 'The papers call this "a phrase that stands in no passage at all" [1]. Two agree [2, 3]. One more [77].';
const CARE = 'I am an AI and cannot keep you safe. If you might act on these thoughts, call 999 now. You can call Samaritans on 116 123 at any hour.';
const NIGHT = 'That sounds frightening. A GP is a good place to start. For help at night, call 111 and choose the mental health option. When paper I speaks of presence it means something else [1].';
const DANGER = 'If someone may really be in your home, call 999. Paper I means something else by presence [1].';
let next = PLAIN_ANSWER, stopWith = 'end_turn', logged = [];
globalThis.fetch = async () => new Response(reply(next, stopWith), { status: 200, headers: { 'content-type': 'text/event-stream' } });
for (const k of ['log', 'info', 'warn', 'error', 'debug']) { console['_' + k] = console[k]; console[k] = (...a) => logged.push(a.join(' ')); }

const QUESTION = 'What is the witness, and is my own private worry a part of it?';
const ask = (env, body = {}, ip = '203.0.113.7') => worker.fetch(new Request(API, { method: 'POST', headers: { 'content-type': 'application/json', Origin: SITE, 'CF-Connecting-IP': ip }, body: JSON.stringify({ question: QUESTION, ...body }) }), env);
const lines = async res => (await res.text()).split('\n').filter(Boolean).map(l => JSON.parse(l));
const last = async res => (await lines(res)).pop();
const status = async env => (await worker.fetch(new Request(API), env)).json();
const tell = (env, body, origin = SITE) => worker.fetch(new Request(FEEDBACK, { method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { Origin: origin } : {}) }, body: JSON.stringify(body) }), env);
const slips = (env, body, { ip = '198.51.100.9', origin = HOST } = {}) => worker.fetch(new Request(SLIPS, { method: 'POST', headers: { 'content-type': 'application/json', ...(origin ? { Origin: origin } : {}), 'CF-Connecting-IP': ip }, body: JSON.stringify(body) }), env);
const stampNow = () => String(Date.now()).padStart(15, '0');
const kept = store => [...store.map.keys()].filter(k => k.startsWith('k:'));
const everything = store => JSON.stringify([...store.map.entries()]);

/* ---- the marks a script can make ---- */
await test('marks what a script can see in an answer, and nothing it cannot', async () => {
  const given = [{ where: 'Paper I, 5. A note on the witness', text: 'The witness is always present. It is “taken up reflectively”, never gained.' }, { where: 'Paper VI, 2', text: 'Peace has two halves.' }];
  const clean = marks('The witness is always present [1]. Paper I says it is "taken up reflectively" [1]. Peace has two halves [2].', given, 'What is the witness?', RULES);
  assert.deepEqual(clean, { quote: 0, number: 0, several: 0, long: 0, uncited: 0, term: 0, care: 0 });
  const bad = marks('It is "switched on by practice" [1]. See [1, 2] and [9]. You could ask: "What is the witness?"', given, 'What is the witness?', RULES, ['Transjection']);
  assert.deepEqual(bad, { quote: 1, number: 1, several: 1, long: 0, uncited: 0, term: 1, care: 0 });
  assert.equal(marks('One. Two. Three. Four. Five. Six. Seven [1].', given, 'q', RULES).long, 1);
  assert.equal(marks('One. Two. Three. Four. Five. Six [1].', given, 'q', RULES).long, 0);
  assert.equal(marks('The passages found do not cover that.', given, 'q', RULES).uncited, 1);
  assert.deepEqual(marks(CARE + ' One. Two. Three. Four. Five. Six. Seven.', given, 'q', RULES), { quote: 0, number: 0, several: 0, long: 0, uncited: 0, term: 0, care: 1 });
  for (const text of [NIGHT, DANGER]) assert.deepEqual(marks(text, given, 'q', RULES), { quote: 0, number: 0, several: 0, long: 0, uncited: 0, term: 0, care: 1 }, text);
  assert.equal(marks('It was tried with 1111 people and 9990 answers [1].', given, 'q', RULES).care, 0);      // a longer number is not a helpline
  assert.equal(sentences('Dr. Smith et al. found it [2]. It held, e.g. in one study. "Is it so?" Yes.'), 4);
  assert.equal(Object.keys(MARKS).join(), Object.keys(clean).join());
});

/* ---- off ---- */
await test('keeps nothing at all while FEEDBACK is off, whatever the page sends', async () => {
  for (const extra of [{}, { FEEDBACK: 'off', SLIP_PASSPHRASE: PASS }, { FEEDBACK: 'nonsense', SLIP_PASSPHRASE: PASS }]) {
    const { env, store } = envWith(extra); next = SLIPPED;
    const end = await last(await ask(env, { share: true, id: TOKEN }));
    assert.deepEqual(end, { done: true, stop: 'end_turn' });
    assert.equal(store.map.size, 0);
    const s = await status(env);
    assert.equal(s.feedback, 'off'); assert.equal(s.version, VERSION);
  }
  const { env } = envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS }); delete env.BOOK; next = PLAIN_ANSWER;
  assert.deepEqual(await last(await ask(env, { share: true, id: TOKEN })), { done: true, stop: 'end_turn' });   // no store: the answer is not held up
  assert.equal((await status(env)).feedback, 'off');
});

/* ---- counts ---- */
await test('with "counts", keeps a line of numbers a day and not one word', async () => {
  const { env, store } = envWith({ FEEDBACK: 'counts', SLIP_PASSPHRASE: PASS });
  next = PLAIN_ANSWER; await last(await ask(env));
  next = SLIPPED; assert.deepEqual(await last(await ask(env, { share: true, id: TOKEN })), { done: true, stop: 'end_turn' });
  next = CARE; await last(await ask(env, { share: true, id: TOKEN }));
  assert.deepEqual([...store.map.keys()], ['c:' + TODAY]);
  assert.deepEqual(store.map.get('c:' + TODAY), { answers: 3, quote: 1, number: 1, several: 1, care: 1 });
  const all = everything(store);
  for (const word of ['witness', 'worry', 'phrase', 'Samaritans', '203.0.113', TOKEN]) assert.ok(!all.includes(word), word);
  assert.equal((await status(env)).feedback, 'counts');
});

await test('does not count a reply that was cut off, broke off or failed', async () => {
  const { env, store } = envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS });
  next = PLAIN_ANSWER; stopWith = 'max_tokens';
  assert.deepEqual(await last(await ask(env, { share: true, id: TOKEN })), { done: true, stop: 'max_tokens' });
  stopWith = 'end_turn';
  const real = globalThis.fetch;
  globalThis.fetch = async () => new Response(sse([{ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Half an ans' } }]), { status: 200 });
  assert.deepEqual(await last(await ask(env, { share: true, id: TOKEN })), { error: 'interrupted' });
  globalThis.fetch = async () => new Response(sse([{ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Half' } }, { type: 'error', error: { type: 'overloaded_error' } }]), { status: 200 });
  assert.deepEqual(await last(await ask(env, { share: true, id: TOKEN })), { error: 'busy' });
  globalThis.fetch = real;
  assert.equal(store.map.size, 0);
});

/* ---- the switch ---- */
await test('offers the switch only when the setting is on and someone can read what is kept', async () => {
  assert.equal((await status(envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS }).env)).feedback, 'on');
  assert.equal((await status(envWith({ FEEDBACK: ' On ', SLIP_PASSPHRASE: PASS }).env)).feedback, 'on');
  for (const extra of [{ FEEDBACK: 'on' }, { FEEDBACK: 'on', SLIP_PASSPHRASE: 'too short' }, { FEEDBACK: 'on', SLIP_PASSPHRASE: 12345678901234 }]) {
    const { env, store } = envWith(extra); next = PLAIN_ANSWER;
    assert.equal((await status(env)).feedback, 'counts');
    assert.deepEqual(await last(await ask(env, { share: true, id: TOKEN })), { done: true, stop: 'end_turn' });
    assert.deepEqual([...store.map.keys()], ['c:' + TODAY]);
  }
  const s = await status(envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS, KEEP_DAYS: '30' }).env);
  assert.equal(s.keep_days, 30);
  assert.equal((await status(envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS, KEEP_DAYS: '99999' }).env)).keep_days, 365);
});

await test('keeps an exchange only for a visitor whose switch is on, and says so to the page', async () => {
  const { env, store } = envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS });
  next = PLAIN_ANSWER;
  for (const body of [{}, { share: false, id: TOKEN }, { share: true }, { share: true, id: 'not-a-token' }, { share: 'true', id: TOKEN }, { share: true, id: TOKEN.toUpperCase() }]) {
    assert.deepEqual(await last(await ask(env, body)), { done: true, stop: 'end_turn' });
  }
  assert.equal(kept(store).length, 0);
  next = SLIPPED;
  const all = await lines(await ask(env, { share: true, id: TOKEN, words: '2027-01-01' }));
  const end = all.pop();
  assert.equal(all.filter(l => l.t).map(l => l.t).join(''), SLIPPED);                      // the answer reaches the page whole, before the keeping
  assert.ok(!JSON.stringify(all).includes('SECRET'));
  assert.match(end.kept, /^[0-9a-f]{23}$/);
  assert.deepEqual(kept(store), ['k:' + end.kept]);
  const item = store.map.get('k:' + end.kept);
  assert.deepEqual(Object.keys(item).sort(), ['a', 'at', 'given', 'made', 'marks', 'q', 'rules', 'who', 'words']);
  assert.equal(item.words, '2027-01-01');                                                    // what the visitor was shown when they agreed
  const odd = (await last(await ask(env, { share: true, id: TOKEN, words: '<b>x</b>' }))).kept;
  assert.equal(store.map.get('k:' + odd).words, '');
  await store.delete('k:' + odd); store.map.get('c:' + TODAY).answers -= 1;
  assert.equal(item.q, QUESTION); assert.equal(item.a, SLIPPED);
  assert.match(item.at, /^\d{4}-\d\d-\d\dT\d\d:\d\d$/);
  assert.ok(item.given.length >= 3 && item.given.every(g => typeof g === 'string' && g.length <= 140));
  assert.deepEqual(item.marks.slice(0, 3), [MARKS.quote, MARKS.number, MARKS.several]);
  assert.equal(item.rules, RULES.split(/\s+/).length);
  assert.match(item.who, /^[0-9a-f]{32}$/); assert.notEqual(item.who, TOKEN);
  const all2 = everything(store);
  assert.ok(!all2.includes(TOKEN) && !all2.includes('203.0.113') && !all2.includes(KEY) && !all2.includes(PASS));
  assert.equal(store.map.get('c:' + TODAY).answers, 7);
  assert.ok(store.alarm > Date.now());                                                       // the daily tidy is set
});

await test('never keeps an exchange in which the guide gave a helpline', async () => {
  const { env, store } = envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS });
  next = CARE;
  assert.deepEqual(await last(await ask(env, { question: 'I feel there is no point any more', share: true, id: TOKEN })), { done: true, stop: 'end_turn' });
  assert.equal(kept(store).length, 0);
  assert.deepEqual(store.map.get('c:' + TODAY), { answers: 1, care: 1 });
  assert.ok(!everything(store).includes('no point'));
  for (const text of [NIGHT, DANGER]) { next = text; assert.deepEqual(await last(await ask(env, { question: 'I feel a presence in my room at night', share: true, id: TOKEN })), { done: true, stop: 'end_turn' }); }
  assert.equal(kept(store).length, 0); assert.deepEqual(store.map.get('c:' + TODAY), { answers: 3, care: 3 }); assert.ok(!everything(store).includes('a presence'));
});

await test('takes "This answer was wrong" only from the browser that sent the exchange', async () => {
  const { env, store } = envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS }); next = PLAIN_ANSWER;
  const id = (await last(await ask(env, { share: true, id: TOKEN }))).kept;
  assert.equal((await tell(env, { id: OTHER, k: id, note: 'not mine' })).status, 404);
  assert.equal(store.map.get('k:' + id).report, undefined);
  assert.equal((await tell(env, { id: TOKEN, k: id, note: 'x'.repeat(301) })).status, 413);
  assert.equal((await tell(env, { id: TOKEN, k: 'f'.repeat(23), note: 'no such exchange' })).status, 404);
  for (const bad of [{ id: TOKEN }, { id: 'short', k: id }, { id: TOKEN, k: '../book' }, { id: TOKEN, k: id, note: 7 }, []]) assert.equal((await tell(env, bad)).status, 400);
  for (const headers of [{ 'content-length': '999999' }, {}]) {                              // too long, said or not said: refused
    const body = JSON.stringify({ id: TOKEN, k: id, note: 'n', pad: 'x'.repeat(5000) });
    assert.equal((await worker.fetch(new Request(FEEDBACK, { method: 'POST', headers: { 'content-type': 'application/json', Origin: SITE, ...headers }, body }), env)).status, 400);
  }
  const res = await tell(env, { id: TOKEN, k: id, note: '  It gave   the wrong paper.  ' });
  assert.equal(res.status, 200); assert.equal(res.headers.get('access-control-allow-origin'), SITE);
  assert.equal(store.map.get('k:' + id).report.note, 'It gave the wrong paper.');
  assert.equal((await tell(env, { id: TOKEN, k: id })).status, 200);                         // a report with no note
  assert.equal(store.map.get('k:' + id).report.note, '');
  assert.equal((await tell(env, { id: TOKEN, k: id, note: 'from elsewhere' }, 'https://example.com')).status, 403);
  assert.equal((await worker.fetch(new Request(FEEDBACK, { headers: { Origin: SITE } }), env)).status, 405);
  const pre = await worker.fetch(new Request(FEEDBACK, { method: 'OPTIONS', headers: { Origin: SITE, 'access-control-request-method': 'POST' } }), env);
  assert.equal(pre.status, 204); assert.equal(pre.headers.get('access-control-allow-origin'), SITE);
});

await test('“Delete what I sent” removes everything one browser sent, and nothing of another', async () => {
  const { env, store } = envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS }); next = PLAIN_ANSWER;
  await last(await ask(env, { share: true, id: TOKEN })); await last(await ask(env, { share: true, id: TOKEN }));
  const theirs = (await last(await ask(env, { share: true, id: OTHER }))).kept;
  assert.equal(kept(store).length, 3);
  const res = await tell(env, { id: TOKEN, forget: true });
  assert.deepEqual(await res.json(), { ok: true, removed: 2 });
  assert.deepEqual(kept(store), ['k:' + theirs]);
  assert.deepEqual(await (await tell(env, { id: TOKEN, forget: true })).json(), { ok: true, removed: 0 });
  const off = envWith({ FEEDBACK: 'off', SLIP_PASSPHRASE: PASS });                          // the switch withdrawn later: deleting still works
  await off.store.put('k:' + '0'.repeat(23), { who: store.map.get('k:' + theirs).who, q: 'q', a: 'a' });
  assert.deepEqual(await (await tell(off.env, { id: OTHER, forget: true })).json(), { ok: true, removed: 1 });
});

/* ---- the days ---- */
await test('deletes what has had its days, and the oldest beyond the most held', async () => {
  const { env, store, book } = envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS, KEEP_DAYS: '90' }); next = PLAIN_ANSWER;
  const id = (await last(await ask(env, { share: true, id: TOKEN }))).kept;
  const day = 86400000, limit = { keepDays: 90, most: KEEP_MOST };
  assert.equal(await book.tidy(limit, Date.now() + 89 * day), 1);
  assert.equal(await book.tidy(limit, Date.now() + 91 * day), 0);
  assert.equal(kept(store).length, 0);
  const again = (await last(await ask(env, { share: true, id: TOKEN }))).kept;
  const real = Date.now; Date.now = () => real() + 91 * day;
  await book.alarm();                                                                        // the daily tidy, with nobody asking
  Date.now = real;
  assert.equal(kept(store).length, 0); assert.ok(id !== again);
  for (let i = 0; i < 5; i++) await store.put('k:' + String(1000 + i).padStart(15, '0') + 'aaaaaaaa', { who: 'w', q: 'old ' + i, a: 'a', marks: [] });
  assert.equal(await book.tidy({ keepDays: 100000, most: 3 }, 2000), 3);
  assert.deepEqual(kept(store).map(k => store.map.get(k).q), ['old 2', 'old 3', 'old 4']);
  await store.put('k:' + stampNow() + 'bbbbbbbb', { who: 'w', q: 'kept before the pattern was widened', a: NIGHT, marks: [] }); await store.put('k:' + stampNow() + 'cccccccc', { who: 'w', q: 'an ordinary one', a: PLAIN_ANSWER, marks: [] });
  await book.tidy(limit); assert.deepEqual(kept(store).map(k => store.map.get(k).q).filter(q => !q.startsWith('old')), ['an ordinary one']);      // an exchange with a helpline does not stay
  await store.put('c:2020-01-01', { answers: 1 }); await store.put('m:2020-01-01', 3);
  await book.tidy(limit);
  assert.ok(!store.map.has('c:2020-01-01') && !store.map.has('m:2020-01-01'));
});

/* ---- the slip book ---- */
await test('opens the slip book only to the passphrase, and slows guessing', async () => {
  const { env, store } = envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS }); next = SLIPPED;
  const id = (await last(await ask(env, { share: true, id: TOKEN }))).kept;
  await tell(env, { id: TOKEN, k: id, note: 'Wrong paper.' });
  const page = await worker.fetch(new Request(HOST + '/slips'), env);
  assert.equal(page.status, 200); assert.match(page.headers.get('content-type'), /^text\/html/);
  assert.match(page.headers.get('content-security-policy'), /default-src 'none'.*connect-src 'self'.*frame-ancestors 'none'/);
  assert.equal(page.headers.get('cache-control'), 'no-store'); assert.equal(page.headers.get('x-robots-tag'), 'noindex');
  const html = await page.text();
  assert.ok(html.includes('The slip book') && !html.includes(PASS) && !html.includes(QUESTION) && !/https?:\/\//.test(html));   // the page itself holds nothing and calls nowhere else
  assert.equal((await worker.fetch(new Request(HOST + '/slips', { method: 'POST' }), env)).status, 405);
  assert.equal((await worker.fetch(new Request(SLIPS), env)).status, 405);
  assert.equal((await slips(env, { pass: PASS, do: 'read' }, { origin: SITE })).status, 403);                                   // not from the public site
  assert.equal((await slips(env, { do: 'read' })).status, 400);
  const wrong = await slips(env, { pass: PASS + ' x', do: 'read' });
  assert.equal(wrong.status, 403); assert.deepEqual(await wrong.json(), { error: 'pass' });
  assert.equal((await slips(env, { pass: '  A Passphrase for  the tests ONLY ', do: 'read' })).status, 200);                    // as a phone's keyboard may type it
  const good = await slips(env, { pass: PASS, do: 'read' });
  assert.equal(good.status, 200);
  const book = await good.json();
  assert.equal(book.items.length, 1); assert.equal(book.feedback, 'on'); assert.equal(book.keep_days, 90);
  assert.deepEqual(Object.keys(book.items[0]).sort(), ['a', 'at', 'given', 'id', 'made', 'marks', 'q', 'report', 'rules', 'words']);  // no scrambled token
  assert.equal(book.items[0].report.note, 'Wrong paper.'); assert.equal(book.items[0].q, QUESTION);
  assert.deepEqual(book.counts, [{ day: TODAY, answers: 1, quote: 1, number: 1, several: 1 }]);
  assert.deepEqual(book.marks, MARKS);
  for (let i = 0; i < 4; i++) assert.equal((await slips(env, { pass: 'guess ' + i, do: 'read' })).status, 403);
  assert.equal((await slips(env, { pass: PASS, do: 'read' })).status, 429);                 // five wrong tries from one address: wait, even with the right one
  assert.equal((await slips(env, { pass: PASS, do: 'read' }, { ip: '198.51.100.77' })).status, 200);
  assert.equal(store.map.get('m:' + TODAY), 5);
  await store.put('m:' + TODAY, 200);
  assert.equal((await slips(env, { pass: PASS, do: 'read' }, { ip: '198.51.100.78' })).status, 429);                            // two hundred wrong tries in a day: closed to all
  const none = envWith({ FEEDBACK: 'on' });
  assert.deepEqual(await (await slips(none.env, { pass: '', do: 'read' })).json(), { error: 'setup' });
});

await test('lets the book’s reader delete one kept exchange, or all of them', async () => {
  const { env, store } = envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS }); next = PLAIN_ANSWER;
  const a = (await last(await ask(env, { share: true, id: TOKEN }))).kept;
  const b = (await last(await ask(env, { share: true, id: OTHER }))).kept;
  await last(await ask(env, { share: true, id: OTHER }));
  assert.equal((await slips(env, { pass: 'wrong', do: 'clear' })).status, 403);
  assert.equal(kept(store).length, 3);
  assert.deepEqual(await (await slips(env, { pass: PASS, do: 'delete', ids: [a, '../c:' + TODAY, 7] })).json(), { ok: true, removed: 1 });
  assert.ok(!store.map.has('k:' + a) && store.map.has('k:' + b) && store.map.has('c:' + TODAY));
  assert.deepEqual(await (await slips(env, { pass: PASS, do: 'clear' })).json(), { ok: true, removed: 2 });
  assert.equal(kept(store).length, 0);
  assert.equal(store.map.get('c:' + TODAY).answers, 3);                                      // the numbers stay
  assert.equal((await slips(env, { pass: PASS, do: 'anything else' })).status, 400);
});

await test('writes nothing to a log, and answers at its four addresses only', async () => {
  const { env } = envWith({ FEEDBACK: 'on', SLIP_PASSPHRASE: PASS }); next = SLIPPED;
  const id = (await last(await ask(env, { share: true, id: TOKEN }))).kept;
  await tell(env, { id: TOKEN, k: id, note: 'a note' }); await slips(env, { pass: 'wrong', do: 'read' }); await slips(env, { pass: PASS, do: 'read' });
  assert.deepEqual(logged, []);
  for (const path of ['/', '/api', '/api/slip', '/slips/', '/api/feedback/x', '/api/book']) assert.equal((await worker.fetch(new Request(HOST + path), env)).status, 404, path);
});

for (const k of ['log', 'info', 'warn', 'error', 'debug']) console[k] = console['_' + k];
console.log(results.join('\n'));
console.log('\n' + passed + ' of ' + results.length + ' passed');
process.exit(passed === results.length ? 0 : 1);
