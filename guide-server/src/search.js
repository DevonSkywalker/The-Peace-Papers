/*
  The Peace Papers guide: finding the passages that bear on a question.

  One file, no dependencies. The same code runs in three places: the script that builds the index (Node), the preview page
  (a browser) and the guide's server (a Cloudflare Worker). Because the words of a question and the words of the passages
  are cut up by the same function, what is looked for and what was stored always match.

  The method is the ordinary one for searching text by its words (BM25): a passage scores higher the more often it uses a
  word of the question, more so when that word is rare across all the passages, and long passages are not favoured.
*/

const STOP = new Set(('a an and are as at be been being but by can could did do does doing for from had has have having he her hers him his ' +
  'how i if in into is it its just me my no nor not of on or our ours out own s she so some such t than that the their theirs them then ' +
  'there these they this those to too up us very was we were what when where which who whom why will with would you your yours about ' +
  'also any all am because between both each few more most other over same should through under until while tell say says said ' +
  'explain mean means meaning describe please paper papers').split(' '));

/* Words a visitor may use, and the papers' own words for the same thing. Used for the question only, at half weight. */
const ALSO = {
  god: ['religion', 'faith', 'primorphism', 'religiosity'], religion: ['faith', 'religiosity', 'primorphism'], religious: ['faith', 'religiosity', 'primorphism'],
  spiritual: ['witness', 'awakening', 'faith'], soul: ['witness', 'consciousness'], spirit: ['witness', 'primal'],
  ai: ['artificial', 'intelligence', 'machine', 'system'], robot: ['artificial', 'machine'], chatbot: ['artificial', 'machine', 'system'],
  meditation: ['centring', 'practice', 'minute', 'decentering'], mindfulness: ['decentering', 'centring', 'practice'],
  war: ['conflict', 'group', 'peace'], violence: ['harm', 'aggression', 'conflict'], enemy: ['outgroup', 'group', 'licensed', 'target'],
  tradition: ['transplexism', 'culture'], culture: ['hat', 'norm', 'transplexism'], trauma: ['adversity', 'childhood', 'maltreatment'],
  gene: ['maoa', 'genotype', 'uvntr'], genes: ['maoa', 'genotype', 'uvntr'], genetic: ['maoa', 'genotype', 'epigenetic'], dna: ['maoa', 'genotype', 'epigenetic'],
  politics: ['governance', 'polycentric', 'apex'], government: ['governance', 'apex', 'polycentric'], leader: ['apex', 'office', 'witness', 'ruler'], democracy: ['polycentric', 'governance', 'circle'],
  love: ['compassion', 'care', 'nurture'], kindness: ['compassion', 'nurture'], self: ['ego', 'witness'], mind: ['consciousness', 'ego'],
  conscience: ['superego', 'compass'], norm: ['superego', 'hat'], rules: ['superego', 'norm'], identity: ['hat', 'ego', 'fusion'],
  proof: ['measured', 'test', 'hypothesis', 'evidence'], proven: ['measured', 'test', 'hypothesis', 'evidence'], evidence: ['measured', 'test', 'hypothesis'], true: ['test', 'reading', 'interpretive'],
  wrong: ['objection', 'change', 'limit'], criticism: ['objection', 'limit'], psychosis: ['psychosis', 'ego', 'primal'], drunk: ['drink', 'primal'], alcohol: ['drink', 'primal'],
  parent: ['parenting', 'nurture', 'family'], parents: ['parenting', 'nurture', 'family'], children: ['child', 'parenting'], kids: ['child', 'parenting'],
  universe: ['hyperverse', 'cosmos', 'transpsychism'], reality: ['transjective', 'objective', 'subjective'], awareness: ['witness', 'consciousness'],
  meme: ['memeplex', 'senseplex', 'transplex'], empath: ['empathy'], narcissist: ['narcissism', 'dark', 'tetrad'], psychopath: ['psychopathy', 'dark', 'tetrad'],
  author: ['summerhayes', 'declaration'], wrote: ['summerhayes', 'declaration'], written: ['summerhayes', 'declaration', 'draft']
};

/* One word, cut down to a plain stem, so that "witnesses" and "witnessing" find "witness". Rough on purpose. */
function stem(w) {
  if (w.length > 4 && w.endsWith('ies')) return w.slice(0, -3) + 'y';
  if (w.length > 4 && w.endsWith('sses')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !/(ss|us|is)$/.test(w)) w = w.slice(0, -1);
  if (w.length > 6 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 5 && w.endsWith('ed')) return w.slice(0, -2);
  return w;
}

/* A text cut into the words that are searched on. */
export function tokens(text) {
  const t = String(text).toLowerCase()
    .replace(/π/g, ' pi ')
    .replace(/[’‘']s\b/g, ' ')
    .replace(/\bi([123])\s*[+−-](?![a-z0-9])/g, ' i$1 ')        // I1+ and I1− are found by I1
    .replace(/in-group/g, ' ingroup ').replace(/out-group/g, ' outgroup ')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '');
  const out = [];
  for (const raw of t.split(/[^a-z0-9]+/)) {
    if (!raw || STOP.has(raw)) continue;
    if (raw.length === 1 && !/[0-9]/.test(raw)) continue;
    out.push(stem(raw));
  }
  return out;
}

/* Built once, when the papers change: for every word, the passages that use it and how often. */
export function buildIndex(passages) {
  const terms = new Map(); const lengths = [];
  passages.forEach((p, n) => {
    const counts = new Map();
    const add = (text, weight) => { for (const w of tokens(text)) counts.set(w, (counts.get(w) || 0) + weight); };
    add(p.t, 1);
    add(p.s, p.p === 'W' ? 4 : 2);                               // a section's heading, or a word's own entry, counts for more
    let len = 0;
    for (const [w, c] of counts) { len += c; if (!terms.has(w)) terms.set(w, []); terms.get(w).push(n, c); }
    lengths.push(len);
  });
  const out = {};
  for (const [w, list] of terms) out[w] = list;
  return { n: passages.length, avg: lengths.reduce((a, b) => a + b, 0) / Math.max(1, lengths.length), len: lengths, terms: out };
}

/*
  The passages for a question. `earlier` is what the visitor asked just before, so that "tell me more" still finds its subject.
  Returns the best passages in order, with no more than `perSection` from one section and about `words` words in all.
*/
export function find(question, data, index, options = {}) {
  const o = { most: 10, words: 2300, perSection: 3, earlier: '', ...options };
  const want = new Map();
  const ask = (text, weight) => {
    for (const w of tokens(text)) {
      want.set(w, Math.max(want.get(w) || 0, weight));
      for (const extra of (ALSO[w] || [])) for (const e of tokens(extra)) if (!want.has(e)) want.set(e, weight * 0.5);
    }
  };
  ask(question, 1);
  if (o.earlier) for (const w of tokens(o.earlier)) if (!want.has(w)) want.set(w, 0.35);
  const k1 = 1.4, b = 0.75, score = new Float64Array(index.n);
  for (const [w, weight] of want) {
    const list = index.terms[w];
    if (!list) continue;
    const df = list.length / 2;
    const idf = Math.log(1 + (index.n - df + 0.5) / (df + 0.5));
    for (let i = 0; i < list.length; i += 2) {
      const n = list[i], tf = list[i + 1];
      score[n] += weight * idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * index.len[n] / index.avg));
    }
  }
  const order = [];
  for (let n = 0; n < index.n; n++) if (score[n] > 0) order.push(n);
  order.sort((x, y) => score[y] - score[x]);
  const picked = [], per = new Map();
  let words = 0;
  for (const n of order) {
    const p = data.passages[n];
    const section = p.p + '|' + p.s.split(' › ')[0];
    if ((per.get(section) || 0) >= o.perSection) continue;
    const size = p.t.split(/\s+/).length;
    if (picked.length && words + size > o.words) continue;
    picked.push({ ...p, score: Math.round(score[n] * 100) / 100 });
    per.set(section, (per.get(section) || 0) + 1);
    words += size;
    if (picked.length >= o.most) break;
  }
  return picked;
}

/*
  The website's own definitions of the terms a set of passages uses.

  The guide may answer only from what it is given, and it is asked to explain each term of the papers the first time it
  uses one. Passages often use a term without explaining it, so the definition has to come with them. The website's list
  of words holds one entry for each term; this picks the entries whose term stands in the question or in the passages
  found, leaves out any that are already among those passages, and returns first the term asked about, then the three
  perspectives where they are used, then the terms the first passages use most: eight entries and about 380 words at most.

  Each entry is known by its heading in the list. Beside it: how its term is recognised in a text, and whether the term
  is also an ordinary word (then one passing use is not enough to bring its entry in).
*/
const TERMS = {
  'π': ['π', '', 0], 'The I': ['\\bthe I\\b', '', 1],
  'I1, the felt perspective': ['\\bI1\\b', '', 0], 'I2, the understanding perspective': ['\\bI2\\b', '', 0], 'I3, the witness\'s eye': ['\\bI3\\b|\\bwitness', 'i', 0],
  'The singularity of consciousness': ['singularity of consciousness', 'i', 0], 'Compassion': ['\\bcompassion', 'i', 1],
  'Transjection': ['\\btransject', 'i', 0], 'Hypertransjective': ['\\bhypertransject', 'i', 0], 'A unividual': ['\\bunividuals?\\b', 'i', 0],
  'Transpsychism': ['\\btranspsych', 'i', 0], 'The hyperverse': ['\\bhypervers', 'i', 0], 'The ego and the superego': ['\\begos?\\b|\\bsuperegos?\\b', 'i', 0],
  'The primal': ['\\bprimal\\b', 'i', 0], 'Egomorphism': ['\\begomorph', 'i', 0], 'Primorphism': ['\\bprimorph', 'i', 0],
  'The social superego': ['\\bsocial superego', 'i', 0], 'A hat': ['\\bhats?\\b', 'i', 0], 'Cyclic reinforcement': ['\\bcyclic reinforcement|\\bthe loop\\b', 'i', 0],
  'The humanity paradox': ['\\bhumanity paradox', 'i', 0], 'A memeplex': ['\\bmemeplex', 'i', 0], 'A senseplex': ['\\bsenseplex', 'i', 0],
  'A transplex': ['\\btransplex(?!ism)', 'i', 0], 'Cyclic transplexism': ['\\btransplexism', 'i', 0], 'A thoughtron': ['\\bthoughtron', 'i', 0],
  'Polycentric unity': ['\\bpolycentric unity', 'i', 0], 'The instigator': ['\\binstigat', 'i', 0], 'The pyramid': ['\\bpyramid', 'i', 1],
  'Decentering': ['\\bdecenter|\\bdecentr', 'i', 0], 'Setting and form': ['\\bfour forms\\b|\\b(?:reactive|appetitive|responsive|generative)\\b', 'i', 1],
  'Transphysical': ['\\btransphysical', 'i', 0], 'Transversionality': ['\\btransversion', 'i', 0], 'Density': ['\\bdensity\\b', 'i', 1], 'The shadow': ['\\bthe shadow\\b', 'i', 1],
  'The Free Child and the Adapted Child': ['\\bFree Child\\b|\\bAdapted Child\\b', '', 0], 'The in-group paradox': ['\\bin-group paradox', 'i', 0],
  'The social superego paradox': ['\\bsocial superego paradox', 'i', 0], 'A licensed target': ['\\blicensed target', 'i', 0], 'The seal': ['\\bthe seal\\b', 'i', 1],
  'Glocal unity': ['\\bglocal', 'i', 0], 'A carrier': ['\\bcarriers?\\b', 'i', 1], 'Giving and keeping': ['\\bgiving\\b|\\bkeeping\\b', 'i', 1],
  'Unividuity and unividuality': ['\\bunividu(?:ity|ality)', 'i', 0], 'The scalar perspective': ['\\bscalar', 'i', 0],
  'The two halves of peace': ['\\btwo halves\\b|\\b(?:inner|outer) half\\b', 'i', 0], 'The cut': ['\\bthe cut\\b', 'i', 1], 'The lens and the aperture': ['\\blens\\b|\\baperture\\b', 'i', 1],
  'The polycentric singularity': ['\\bpolycentric singularity', 'i', 0], 'A bliss state': ['\\bbliss', 'i', 0]
};

/* The three perspectives are the frame every other term is explained in: where the passages use them, their entries come first. */
const CORE = ['I1, the felt perspective', 'I2, the understanding perspective', 'I3, the witness\'s eye'];

/* An entry the table does not know (a word added to the website later) is recognised by its own heading. */
function known(heading) {
  if (TERMS[heading]) return TERMS[heading];
  const plain = heading.replace(/^(?:A|An|The)\s+/, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return ['\\b' + plain, 'i', 0];
}

export function terms(question, hits, data, options = {}) {
  const o = { most: 8, words: 380, ...options };
  const have = new Set(hits.map(p => p.i));
  const texts = hits.filter(p => p.p !== 'W').map(p => p.s + '\n' + p.t);
  const found = [];
  for (const p of data.passages) {
    if (p.p !== 'W' || have.has(p.i)) continue;
    const [how, flags, ordinary] = known(p.s);
    const asked = new RegExp(how, p.s === 'The I' ? '' : 'i').test(String(question));
    const mark = new RegExp(how, flags + 'g');
    let uses = 0, weight = 0;
    texts.forEach((t, k) => {                                    // a term in the first passages counts for more: the answer leans on them
      const n = (t.match(mark) || []).length;
      uses += n; weight += Math.min(n, 3) / (k + 1);
    });
    if (!asked && uses < (ordinary ? 2 : 1)) continue;
    found.push({ p, rank: (asked ? 1000 : 0) + (CORE.includes(p.s) ? 500 : 0) + weight });
  }
  found.sort((x, y) => y.rank - x.rank || x.p.i - y.p.i);
  const out = [];
  let words = 0;
  for (const f of found) {
    if (out.length >= o.most) break;
    const size = f.p.t.split(/\s+/).length;
    if (words + size > o.words) continue;
    out.push({ ...f.p, term: true });
    words += size;
  }
  return out;
}

/* How a passage is named to the reader: "Paper IV, 3. The social superego … › 3.7 Tradition …". */
export function label(p, sources) {
  const s = sources[p.p];
  return (s ? s.name : p.p) + ', ' + p.s;
}
