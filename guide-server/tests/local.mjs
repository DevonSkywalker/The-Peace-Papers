/*
  Runs the server on this machine, for the page's checks: the real Worker code with a stand-in for Cloudflare's storage
  and, unless REAL is set, a stand-in for Claude that writes a fixed answer in small pieces. Nothing here reaches Cloudflare.

  Run from the top of the repository:
    ALLOWED_ORIGINS="http://127.0.0.1:8850" node --import ./guide-server/tests/register.mjs guide-server/tests/local.mjs
  MODE chooses what the stand-in does: answers (the default), slow, busy, paused, setup, off, care (a reply that gives a helpline), night (a reply that cites a passage and gives the line on 111 at night).
  FEEDBACK is off here, as on the website, unless set otherwise; the passphrase below is for the checks on this machine and for nothing else.
*/
import http from 'node:http';
import worker, { Meter, Book } from '../src/worker.js';

const port = Number(process.env.PORT || 8851);
const mode = process.env.MODE || 'answers';
function fakeStorage() {
  const map = new Map();
  return {
    async get(k) { return structuredClone(map.get(k)); },
    async put(a, b) { if (typeof a === 'string') map.set(a, structuredClone(b)); else for (const [k, v] of Object.entries(a)) map.set(k, structuredClone(v)); },
    async deleteAll() { map.clear(); },
    async delete(k) { for (const key of Array.isArray(k) ? k : [k]) map.delete(key); },
    async list({ prefix = '' } = {}) { return new Map([...map.entries()].filter(([k]) => k.startsWith(prefix)).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, structuredClone(v)])); },
    async getAlarm() { return this.alarm || null; }, async setAlarm(when) { this.alarm = when; }
  };
}
const meter = new Meter({ storage: fakeStorage() }, {});
const book = new Book({ storage: fakeStorage() }, {});   // the slip book's store, on this machine only
const env = {
  METER: { idFromName: n => n, get: () => meter },
  BOOK: { idFromName: n => n, get: () => book },
  FEEDBACK: process.env.FEEDBACK === undefined ? 'off' : process.env.FEEDBACK,
  ...(process.env.NO_PASS ? {} : { SLIP_PASSPHRASE: 'a passphrase for the checks only' }),
  ...(mode === 'off' ? {} : { ANTHROPIC_API_KEY: 'local-stand-in' }),
  ...Object.fromEntries(['MODEL', 'EFFORT', 'MAX_TOKENS', 'PER_MINUTE', 'PER_DAY', 'ALL_PER_DAY', 'ALLOWED_ORIGINS'].filter(k => process.env[k] !== undefined).map(k => [k, process.env[k]]))
};
const BASE = 'The papers describe the witness as an awareness that is always present [1]. It is taken up or discovered, never gained [3]. Two passages agree on this [2, 4]. A number that was never given stays as it is [42].';
/* The stand-in also cites the last thing it was given: a definition from the website's list of words, numbered after the ten
   passages. The page has to open every number the server sends, not only the first few (a fault seen on 31 December 2026). */
const lastGiven = body => {
  const m = body.messages[body.messages.length - 1], text = typeof m.content === 'string' ? m.content : JSON.stringify(m.content);
  return Math.max(0, ...Array.from(text.matchAll(/(?:^|\n)\[(\d{1,2})\] /g), x => Number(x[1])));
};
const sent = [];   // what the stand-in for Claude was sent, for the checks to read at /sent
if (!process.env.REAL) {
  const real = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith('https://api.anthropic.com/')) return real(url, init);
    const asked = JSON.parse(init.body); sent.push(asked);
    const refuse = (status, error) => new Response(JSON.stringify({ type: 'error', error }), { status });
    if (mode === 'busy') return refuse(529, { type: 'overloaded_error', message: 'stand-in' });
    if (mode === 'paused') return refuse(400, { type: 'invalid_request_error', message: 'You have reached your specified API usage limits.' });
    if (mode === 'setup') return refuse(401, { type: 'authentication_error', message: 'stand-in' });
    const n = lastGiven(asked), FULL = mode === 'care' ? 'I am an AI and cannot keep you safe, and I am glad you wrote. If you might act on these thoughts, call 999 now. You can call Samaritans on 116 123 at any hour.' : mode === 'night' ? 'That sounds frightening. The papers mean something else by presence [1]. A GP is a good place to start. For help at night, call 111 and choose the mental health option.' : BASE + (n > 4 ? ' The last thing given can be opened as well [' + n + '].' : '');
    const pieces = FULL.match(/.{1,36}/g), enc = new TextEncoder(), wait = mode === 'slow' ? 400 : 25;
    const ev = e => enc.encode('event: ' + e.type + '\ndata: ' + JSON.stringify(e) + '\n\n');
    const body = new ReadableStream({
      async start(c) {
        c.enqueue(ev({ type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'THINKING that must not reach the page' } }));
        for (const p of pieces) { await new Promise(r => setTimeout(r, wait)); c.enqueue(ev({ type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: p } })); }
        c.enqueue(ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 60 } })); c.close();
      }
    });
    return new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } });
  };
}
http.createServer(async (req, res) => {
  if (req.url === '/sent') { res.writeHead(200, { 'content-type': 'application/json', 'access-control-allow-origin': '*' }); res.end(JSON.stringify(sent)); return; }
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers.set(k, v);
  headers.set('CF-Connecting-IP', req.socket.remoteAddress || '127.0.0.1');
  const init = { method: req.method, headers };
  if (req.method !== 'GET' && req.method !== 'HEAD') init.body = Buffer.concat(chunks);
  const out = await worker.fetch(new Request('http://127.0.0.1:' + port + req.url, init), env);
  res.writeHead(out.status, Object.fromEntries(out.headers));
  if (!out.body) { res.end(); return; }
  for await (const piece of out.body) res.write(piece);   // passed on as it arrives, so the page sees the answer being written
  res.end();
}).listen(port, '127.0.0.1', () => console.log('listening on ' + port + ' (' + mode + ')'));
