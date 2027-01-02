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
  superstitious: ['superstition'], luck: ['superstition'], lucky: ['superstition', 'luck'], unlucky: ['superstition', 'luck'], omen: ['superstition', 'luck'],
  jinx: ['superstition', 'luck'], curse: ['superstition', 'luck'], curs: ['superstition', 'luck'], magic: ['superstition', 'magical'],
  broken: ['wholeness', 'whole', 'disowned'], shatter: ['wholeness', 'whole', 'disowned'], fragment: ['wholeness', 'whole', 'disowned'], incomplete: ['wholeness', 'whole'], whole: ['wholeness'], heal: ['wholeness', 'whole'],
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
  A question may name one of the papers: "paper IV", "essay 4", "papers II and III", "the Unifying Paper". The words "paper"
  and a numeral are not searched on, so without this such a question found other papers, or nothing at all
  ("What is paper I about?", seen on 31 December 2026). `named` gives the papers a text names, by their keys in the data;
  `unnamed` gives the text without those names, so that what is left can be searched on.
*/
const NUMERAL = { i: 'I', ii: 'II', iii: 'III', iv: 'IV', v: 'V', vi: 'VI', vii: 'VII', 1: 'I', 2: 'II', 3: 'III', 4: 'IV', 5: 'V', 6: 'VI', 7: 'VII',
  one: 'I', two: 'II', three: 'III', four: 'IV', five: 'V', six: 'VI', seven: 'VII' };
const ONE = '(?:vii|vi|iv|v|iii|ii|i|[1-7])', WORD = '(?:one|two|three|four|five|six|seven)';
/* "the paper I read" and "the paper I'm reading" are not paper I: a numeral followed by such a verb, or by an apostrophe,
   is left alone. A numeral written as a word counts only after "paper" or "essay" in the singular ("the papers one by one"). */
const NAMED = new RegExp('\\b(?:(?:papers?|essays?)\\s+(?:number\\s+|no\\.?\\s*)?(' + ONE + '(?:\\s*(?:,|and|&)\\s*' + ONE + ')*)|(?:paper|essay)\\s+(?:number\\s+)?(' + WORD + '))\\b' +
  "(?!['’])" + '(?!\\s+(?:am|was|were|read|saw|have|had|just|think|thought|want|wanted|need|needed|found|like|liked|love|wrote|mean|meant|can|could|should|would|will|did|do|don|didn|cannot)\\b)', 'gi');
const UNIFYING = /\bunifying\s+(?:paper|essay)\b/gi;
function named(text) {
  const out = [], t = String(text || '');
  if (t.search(UNIFYING) >= 0) out.push('UP');
  for (const m of t.matchAll(NAMED)) for (const w of (m[1] || m[2]).toLowerCase().split(/[^a-z0-9]+/)) { const k = NUMERAL[w]; if (k && !out.includes(k)) out.push(k); }
  return out;
}
function unnamed(text) { return String(text || '').replace(NAMED, ' ').replace(UNIFYING, ' '); }

/* Words that ask for the whole of a paper and not for one thing in it: "the main idea of paper II in short". */
const GENERAL = new Set(tokens('summary summarise summarize summarised summarized overview short shortly brief briefly gist main idea ideas point points ' +
  'argue argues argument arguments claim claims cover covers key simple simply plain plainly words nutshell whole introduce introduction ' +
  'general generally topic subject content contents deal deals ' +
  'differ differs difference differences different compare compared comparison relate relates related relation connect connected connection link linked together fit fits versus'));

/* A question about the papers as a whole ("What are the papers about?", "Explain the series"), and plain talk that names nothing
   ("Hello", "What is this?", "Who are you?"). Neither holds a word to look for, and a first visitor is likely to begin with one of
   them: the Unifying Paper, which speaks for the series, answers with its own opening. (Since 1 January 2027; before, nothing was found.) */
const SERIES = /\b(?:peace papers|papers|essays|series|website|web site|site)\b/gi;
const HELLO = new Set(tokens('hello hi hey hiya greetings thank thanks tldr ok okay yes yeah'));
const OPENING = 'the Unifying Paper';
function series(text) {
  const t = String(text || ''), rest = t.replace(SERIES, ' ');
  return rest !== t && !named(t).length && tokens(rest).every(w => GENERAL.has(w));
}
const talk = text => /[a-z]/i.test(text) && tokens(text).every(w => GENERAL.has(w) || HELLO.has(w));

/*
  The passages for a question. `earlier` is what the visitor asked just before, so that "tell me more" still finds its subject.
  Returns the best passages in order, with no more than `perSection` from one section and about `words` words in all.

  A paper that the question names comes first. If the question asks about the paper as a whole, the passages are that
  paper's own opening and closing: its abstract, the note about the paper, what it says would change it or limits it,
  and its conclusion. If the question asks about one thing in the paper, the first passage of the abstract comes first,
  then the paper's passages that best match the rest of the question, and two places are left for the other papers.
  A follow-up that names no paper stays with the paper the question before it named, for up to five passages.
*/
export function find(question, data, index, options = {}) {
  const o = { most: 10, words: 2300, perSection: 3, earlier: '', ...options };
  const held = k => !!(data.sources && data.sources[k]);
  if (held('UP') && series(question)) return find(OPENING, data, index, { ...options, earlier: '' });
  const papers = named(question).filter(held);
  const carried = papers.length ? [] : named(o.earlier).filter(held);
  if (papers.length) question = unnamed(question);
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
  if (!order.length && !papers.length && !carried.length && held('UP') && talk(question)) return find(OPENING, data, index, { ...options, earlier: '' });
  const picked = [], per = new Map(), taken = new Set();
  let words = 0;
  /* One passage into the answer's set, if there is room for it. `opening` passages are not held to the limit for one section. */
  const take = (n, opening) => {
    if (taken.has(n)) return false;
    const p = data.passages[n];
    const section = p.p + '|' + p.s.split(' › ')[0];
    if (!opening && (per.get(section) || 0) >= o.perSection) return false;
    const size = p.t.split(/\s+/).length;
    if (picked.length && words + size > o.words) return false;
    picked.push({ ...p, score: Math.round(score[n] * 100) / 100 });
    per.set(section, (per.get(section) || 0) + 1); taken.add(n);
    words += size;
    return true;
  };
  if (!papers.length && !carried.length) {                         // no paper named: the best passages, as they come
    for (const n of order) { take(n, false); if (picked.length >= o.most) break; }
    return picked;
  }
  const whole = tokens(question).every(w => GENERAL.has(w));        // nothing asked but the paper itself (the name is already taken out)
  const sections = (k, re, most) => { const out = []; data.passages.forEach((p, n) => { if (p.p === k && out.length < most && re.test(p.s.split(' › ')[0])) out.push(n); }); return out; };
  for (const k of papers) {
    const few = papers.length > 1;
    const opening = whole
      ? [...sections(k, /^abstract$/i, few ? 2 : 4), ...sections(k, /^about this paper$/i, 1),
         ...sections(k, /what would change|limits and risks|limitations/i, few ? 1 : 2), ...(sections(k, /conclusion/i, 1).length ? sections(k, /conclusion/i, 1) : sections(k, /discussion|the statement, gathered/i, 1))]
      : sections(k, /^abstract$/i, 1);
    for (const n of opening) if (picked.length < o.most) take(n, true);
  }
  if (papers.length && whole) return picked;
  const mine = papers.length ? papers : carried, room = papers.length ? o.most - 2 : Math.min(o.most, 5);
  for (const n of order) { if (picked.length >= room) break; if (mine.includes(data.passages[n].p)) take(n, false); }
  if (carried.length && !picked.length) for (const k of carried) for (const n of sections(k, /^abstract$/i, 2)) take(n, true);   // "tell me more" about a paper
  for (const n of order) { if (picked.length >= o.most) break; take(n, false); }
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

  Since 31 December 2026 (slips found by the checks: "the stance", "the I" and "the negative pole" used with no
  explanation): the entry "Transjection", which says whose stance the stance is, also goes with a passage that speaks of
  "the stance"; "The I" goes on one use; and the entries for I1 and I2 are also known by "felt perspective",
  "understanding perspective" and "negative pole" or "positive pole".
*/
const TERMS = {
  'π': ['π', '', 0], 'The I': ['\\bthe I\\b', '', 0],
  'I1, the felt perspective': ['\\bI1\\b|\\b[Ff]elt perspective\\b|\\b(?:negative|positive) pole\\b', '', 0], 'I2, the understanding perspective': ['\\bI2\\b|\\b[Uu]nderstanding perspective\\b', '', 0], 'I3, the witness\'s eye': ['\\bI3\\b|\\bwitness', 'i', 0],
  'The singularity of consciousness': ['singularity of consciousness', 'i', 0], 'Compassion': ['\\bcompassion', 'i', 1],
  'Transjection': ['\\btransject|\\bthe stance\\b|\\bwitness(?:’|\')s stance\\b', 'i', 0], 'Hypertransjective': ['\\bhypertransject', 'i', 0], 'A unividual': ['\\bunividuals?\\b', 'i', 0],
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
    const asked = new RegExp(p.s === 'The I' ? '\\b[Tt]he I\\b' : how, p.s === 'The I' ? '' : 'i').test(String(question));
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

/*
  A request for simpler words, in the visitor's own words: "in layman's terms", "simpler please", "explain it like I'm five",
  "I don't understand". (Since 1 January 2027; the page also has a button for it, "Explain more simply".)

  Words like these say how the answer should be written and not what it is about, so they must not be searched for: "simple
  terms" finds the papers' sections called "Terms". Returns `simple`, whether such a request was found, and `rest`, the
  question without it: '' when nothing is left to look for, and then the question before it is the one meant.
  Kept narrow on purpose: "What does harsh parenting do to a child?" or "I can't get over my loss" ask for no such thing.
*/
const EASY = "(?:very |really |much |more |quite )?(?:plain|plainer|simple|simpler|easy|easier|everyday|ordinary|basic|non-?technical|lay|lay(?:man|men|person|people)'?s?|child'?s|kid'?s|beginner'?s)";
const IT = "(?:it|this|that|these|those|the answer|your answer|things)";
const BIT = "(?:a (?:bit|little|lot) |even |much |far )?";
const END = "(?=\\s*(?:please|thanks|for me|and|[.,;:!?]|$))";
const AGE = "(?:\\d{1,2}|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen)";
const WHO = "(?:a |an |my |some )?(?:" + AGE + "[ -]?years?[ -]?old|child|children|kid|kids|beginner|beginners|layman|laymen|lay ?person|teenager|teenagers|dummies|dummy)";
const ASKED = "(?<=\\b(?:explain|put|describe|write|answer|rephrase|reword|simplify|(?:say|tell|break) " + IT + ")\\b[^.?!]{0,80})";
const PLAINER = [
  "\\b(?:in|into|using|with|use)\\s+(?:some |a )?" + EASY + "(?:[ -](?:english|terms?|words?|wording|language|speak|way|manner|version))+\\b",
  "\\b(?:in|into)\\s+lay(?:man|men|person|people)'?s?\\b",
  "\\b(?:explain|put|describe|express|rephrase|reword)(?:\\s+(?:" + IT + "|me|again|to me))*\\s+" + BIT + "(?:more )?(?:simply|simpler|plainly|plainer)\\b",
  "\\b(?:say|write|answer)\\s+" + IT + "(?:\\s+again)?\\s+" + BIT + "(?:more )?(?:simply|simpler|plainly|plainer)\\b" + END,
  "\\b" + BIT + "more (?:simply|plainly)\\b", "\\bsimply put\\b",
  "(?:^|\\b(?:please|can you|could you|would you)\\s+|[.,;!?]\\s*)(?:make|keep)\\s+" + IT + "\\s+" + BIT + "(?:more )?(?:simple|simpler|plain|plainer)\\b" + END,
  "\\b(?:make|put)\\s+" + IT + "\\s+" + BIT + "(?:easy|easier|simple|simpler)\\s+to\\s+(?:understand|follow|read)\\b",
  "\\bsimplify(?:\\s+" + IT + ")?(?:\\s+for me)?\\b" + END, "\\b(?:dumb|break)\\s+" + IT + "\\s+down(?:\\s+for me)?\\b",
  "\\b(?:a |an )?(?:simpler|plainer|easier)\\s+(?:version|explanation|answer|wording|words|terms|language|way of (?:saying|putting) " + IT + ")\\b",
  "^\\s*(?:" + BIT + ")(?:simpler|plainer|easier)(?:\\s+please)?\\s*[.!?]*\\s*$",
  "(?:" + ASKED + "|^\\s*)\\b(?:like|as if|as though)\\s+(?:i'?m|i am|i was|i were)\\s+(?:" + AGE + "|a child|a kid|a beginner|a teenager|new to (?:this|it|the papers))\\b",
  "\\beli5\\b", ASKED + "\\b(?:for|to)\\s+" + WHO + "\\b" + END,
  "\\b(?:without|no|less|drop|skip)\\s+(?:the |any |all |all the |so much )?(?:jargon|technical (?:terms|words|language|jargon)|(?:big|long|fancy|difficult|hard) words|academic (?:language|words))\\b",
  "(?:^|[.,;:!?]\\s*|\\b(?:but|sorry|still|hmm|ok|okay|because|as|and)\\s+)i(?:'m| am)? (?:still |really |just |honestly |also )*(?:don'?t|do not|didn'?t|did not|can'?t|cannot|not) (?:really |quite |fully |even )*(?:"
    + "(?:understand(?:ing)?|get|follow(?:ing)?)(?:\\s+(?:" + IT + "|you|what (?:you|that|this|it) (?:said|mean|means|meant)|a word(?: of " + IT + ")?|any of " + IT + ")\\b(?!\\s+(?:out|over|away|off))|(?=\\s*(?:[.,;:!?]|$)))"
    + "|understand(?=\\s+(?:the|a|an|what (?:the|a|an|is|are))\\b))",
  "\\b(?:(?:that|this|it)(?:'s| is| was| sounds| seems)|(?:that|this|the|your) answer (?:is|was)|you(?:'re| are)(?: being)?)\\s+(?:still |all |a (?:bit|little) |way |much |far )*too (?:technical|complicated|complex|hard|difficult|academic|dense|abstract|advanced|clever)(?:\\s+(?:for me|to (?:understand|follow|read|take in)))?\\b(?=\\s*(?:please|[.,;:!?]|$))",
  "\\b(?:went|goes|gone|going|flew|(?:that|this|it)(?:'s| is| was))\\s+(?:all |way |right |straight )*over my head\\b",
  "^\\s*(?:sorry,? |ok,? |so,? |and )?what (?:does|did) (?:that|this|it|all that|all this)(?: all)?(?: actually| even| really)? mean(?: exactly)?\\s*[?.!]*\\s*$",
  "^\\s*(?:sorry,? )?what do you mean(?: by " + IT + ")?\\s*[?.!]*\\s*$",
  "\\b(?:so|so that) (?:i|a child|anyone|anybody|everyone|everybody|a beginner) can (?:understand|follow)(?: " + IT + ")?\\b",
  "\\b(?:something |words )?(?:that (?:is|are) )?easier to (?:understand|follow)\\b"
].map(r => new RegExp(r, 'gi'));
/* What is left of such a request when it names nothing to look for. */
const FILL = new Set(tokens('put give make try need want like rephrase reword rewrite repeat version answer again sorry ok okay thanks thank hmm bit little one more time better another differently way show help use using word words term terms language english easy easier simple simpler simply plain explanation come get see know sense thing understand follow still really just'));

/* A phone's keyboard slips: "in simpme terms", "I dont undrstand". One wrong, missing, extra or swapped letter is allowed (two in a long word). */
function near(a, b, most) {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > most) return false;
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) {
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
  }
  return d[a.length][b.length] <= most;
}
const SLIPPED = ['simple', 'simpler', 'plain', 'everyday', 'laymans', 'easy'];
const mended = text => text
  .replace(/\b(in|into|using|with|use)\s+([a-z']{4,10})\s+(terms?|words?|english|language)\b/gi, (all, a, w, b) => (SLIPPED.some(s => near(w.toLowerCase().replace(/'/g, ''), s, 1)) ? a + ' simple ' + b : all))
  .replace(/\bu[a-z]{7,11}\b/gi, w => (near(w.toLowerCase(), 'understand', 2) && !/^understands$|^understood$/i.test(w) ? 'understand' : w));

export function plainer(question) {
  let rest = mended(String(question || '').replace(/[’‘]/g, "'")), simple = false;
  for (const r of PLAINER) { const was = rest; rest = rest.replace(r, ' '); if (rest !== was) simple = true; }
  if (!simple) return { simple: false, rest: String(question || '') };
  rest = rest.replace(/\s+/g, ' ').replace(/\s+([.,;:!?])/g, '$1').replace(/^[\s.,;:!?]+/, '').trim();
  return { simple: true, rest: tokens(rest).every(w => FILL.has(w)) && !named(rest).length && !series(rest) ? '' : rest };
}
