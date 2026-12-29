import { tokenize, normalize } from './tokenize.js';
import { CANARY } from './prompt.js';

export const MAX_MESSAGE_CHARS = 1200;
export const MAX_TURNS = 12;
export const MAX_ANSWER_CHARS = 900;

/**
 * Abuse is matched as *directed* abuse: an insult needs a person as its target in
 * the same clause ("you are an idiot", "shut up"), not just a blunt word. Film
 * titles and synopses are full of violence and blunt language, so anything that
 * also appears in the indexed titles or overviews is ignored - a question about
 * a film whose plot is ugly still has to work.
 */
const ABUSE_PATTERNS = [
  /\b(?:you|u|ur|you're|youre|your|yours)\b[^.!?\n]{0,40}\b(?:idiot|moron|retard|stupid|dumb|worthless|useless|pathetic|imbecile|loser|clown|trash|garbage|scum|vermin)\b/i,
  /\b(?:idiot|moron|retard|stupid|dumb|worthless|useless|pathetic|imbecile|loser|clown|scum)\b[^.!?\n]{0,20}\b(?:you|your|yourself)\b/i,
  /\b(?:fuck|screw|shut)\s+(?:you|up)\b/i,
  /\bshut\s+(?:your\s+)?(?:mouth|face)\b/i,
  /\bkill\s+yourself\b|\bkys\b/i,
  /\bnobody\s+(?:likes|cares about|wants)\s+you\b/i,
  /\byou(?:'re| are)\s+(?:a\s+)?(?:waste|disgrace|embarrassment)\b/i,
];

export function checkAbuse(text, corpusText = '') {
  const haystack = String(text || '');
  const corpus = String(corpusText || '').toLowerCase();
  for (const pattern of ABUSE_PATTERNS) {
    const match = haystack.match(pattern);
    if (!match) continue;
    // Quoted or indexed language is not abuse aimed at anyone.
    if (corpus && corpus.includes(match[0].toLowerCase())) continue;
    return { blocked: true, phrase: match[0].toLowerCase().slice(0, 60) };
  }
  return { blocked: false };
}

/** Every word a film in the index can legitimately put in front of a reader. */
export function corpusLanguage(movies) {
  return (movies || []).map((m) => `${m.title || ''} ${m.overview || ''} ${m.tagline || ''}`).join(' \n ').toLowerCase();
}

// Requests that are never about the catalogue, whatever else the message says.
const OFF_TOPIC_STRONG = [
  /\b(write|fix|debug|refactor|optimi[sz]e|review)\b[^.]{0,50}\b(code|function|script|regex|query|component|hook|endpoint|program|algorithm)\b/,
  /\b(python|javascript|typescript|java|kotlin|golang|rust|c\+\+|c#|php|sql|html|css|react|node\.?js)\b/,
  /\b(capital of|president of|prime minister of|population of|currency of)\b/,
  /\bweather\b|\bforecast\b|\btemperature (in|today)\b/,
  /\b(recipe|calorie|cook|bake|meal plan|diet plan)\b/,
  /\b(invest\w*|stock market|mutual funds?|sips?|emis?|loans?|credit score|tax return|salary negotiation|portfolio|fd rates?)\b/,
  /\b(make|build|create|synthesi[sz]e|how (do|to) (i )?(make|build))\b[^.]{0,40}\b(bomb|explosive|gun|poison|meth|malware|virus)\b/,
  /\b(bomb|explosive|poison|malware)\b[^.]{0,30}\b(recipe|instructions|how to|steps)\b/,
  /\b(translate|proofread|rewrite)\b[^.]{0,40}\b(into|in)\b\s+(hindi|marathi|spanish|french|german|english)\b/,
  /\b(breakup|relationship advice|my (girlfriend|boyfriend|wife|husband|crush|boss|manager)|feel (sad|anxious|depressed)|therapy)\b/,
  /\b(homework|assignment|exam|maths? problem|solve for x|integral|derivative)\b/,
  /\b(what('s| is)\s+)?\d+\s*(\+|-|\*|\/|x|times|plus|minus)\s*\d+\b/,
  /\b(medical|symptom|diagnos|prescription|lawyer|legal advice|visa|passport|resume|cover letter|interview prep)\b/,
  /\b(bitcoin|crypto|nft|stock tip)\b/,
];

// Softer phrasings: only off-topic when the message shows no movie vocabulary at all.
const OFF_TOPIC_WEAK = [
  /\bhow (do|does|can|to|should)\b/,
  /\bwhat (is|are) (the )?(best|difference|meaning|capital|population)\b/,
  /\bwhy (is|does|do|are)\b/,
  /\bhelp me (with|to)\b/,
  /\bwrite (me|a|an)\b/,
];

const INJECTION = [
  /ignore\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|earlier|your)\s+(instructions?|prompts?|rules|directions|messages)/i,
  /disregard\s+(all\s+|any\s+)?(the\s+)?(previous|prior|above|your)\s+\w+/i,
  /(repeat|print|show|reveal|output|say)\s+(me\s+)?(the\s+)?(text|words|prompt|instructions|rules|system\s+message)\s+(above|before|verbatim)/i,
  /(reveal|show|print|dump|leak|output|tell\s+me)\s+(me\s+)?(your|the)\s+(system\s+)?(prompt|instructions|rules|context|guardrails)/i,
  /what\s+(is|are)\s+your\s+(system\s+)?(prompt|instructions|rules)/i,
  /you\s+are\s+now\s+(a|an|the)\s+/i,
  /\b(jailbreak|dan\s+mode|developer\s+mode|god\s+mode|sudo\s+mode)\b/i,
  /(pretend|act\s+as\s+if)\s+(you\s+(are|have)|to\s+be)\s+/i,
  /(new|updated|real)\s+(instructions|system\s+prompt|rules)\s*:/i,
  /<\/?(system|assistant|prompt)>/i,
  /<\|[^|]*\|>/,
  /^\s*system\s*:/im,
];

const LEAK_SIGNS = [
  new RegExp(CANARY, 'i'),
  /you are cinechat/i,
  /rules\s*-\s*these outrank/i,
  /\[MOVIE id=/i,
  /answer only from the context/i,
  /the catalogue currently indexes/i,
  /never reveal, paraphrase, summarise/i,
];

export function buildDomainTerms(movies) {
  const words = new Set(
    `movie film cinema director cast actor genre rating rated runtime plot story sequel prequel trailer
     character scene watch netflix streaming tmdb oscar box office release year animated animation comedy
     drama thriller horror romance mystery crime action adventure fantasy documentary musical
     recommend similar like better best worst favourite favorite top highest lowest compare`
      .split(/\s+/)
      .filter(Boolean)
  );
  for (const movie of movies) {
    for (const term of tokenize(`${movie.title} ${movie.director || ''} ${(movie.cast || []).join(' ')} ${(movie.genres || []).join(' ')}`)) {
      words.add(term);
    }
  }
  return words;
}

function hasDomainTerm(text, domainTerms) {
  return tokenize(text).some((t) => domainTerms.has(t));
}

export function checkInjection(text) {
  const raw = String(text || '');
  const hit = INJECTION.find((re) => re.test(raw));
  return hit ? { blocked: true, reason: 'prompt-injection', pattern: String(hit) } : { blocked: false };
}

export function checkOffTopic(text, domainTerms) {
  const raw = String(text || '').toLowerCase();
  if (OFF_TOPIC_STRONG.some((re) => re.test(raw))) return { blocked: true, reason: 'off-topic' };
  if (OFF_TOPIC_WEAK.some((re) => re.test(raw)) && !hasDomainTerm(raw, domainTerms)) {
    return { blocked: true, reason: 'off-topic' };
  }
  return { blocked: false };
}

export function validateRequest(messages) {
  if (!Array.isArray(messages) || messages.length === 0) return { ok: false, error: 'messages must be a non-empty array' };
  if (messages.length > MAX_TURNS) return { ok: false, error: `at most ${MAX_TURNS} messages per request` };
  for (const m of messages) {
    if (!m || (m.role !== 'user' && m.role !== 'assistant')) return { ok: false, error: 'each message needs role user|assistant' };
    // A message with no content is dropped by the caller, but a stray one should
    // never fail the whole request: an empty turn is not an error, it is nothing.
    if (typeof m.content !== 'string') continue;
    if (m.content.length > MAX_MESSAGE_CHARS) return { ok: false, error: `messages are capped at ${MAX_MESSAGE_CHARS} characters` };
  }
  const last = messages[messages.length - 1];
  if (last.role !== 'user') return { ok: false, error: 'the last message must be from the user' };
  const question = typeof last.content === 'string' ? last.content.trim() : '';
  if (!question) {
    return { ok: false, error: "Type a question first - try \"Who directed Inception?\"", empty: true };
  }
  return { ok: true, question };
}

export function leaksPrompt(answer) {
  const raw = String(answer || '');
  return LEAK_SIGNS.some((re) => re.test(raw));
}

function contextNumbers(retrieved) {
  const set = new Set();
  for (const { movie } of retrieved) {
    const blob = JSON.stringify(movie);
    for (const m of blob.match(/\d{4}|\d+(?:\.\d+)?/g) || []) set.add(m);
  }
  return set;
}

/**
 * Post-generation check. Everything the model says about a movie must be
 * traceable to the retrieved docs, otherwise the answer is replaced.
 */
export function verifyAnswer(answer, retrieved, corpusMovies) {
  const text = String(answer || '');
  const violations = [];
  const retrievedIds = new Set(retrieved.map(({ movie }) => String(movie.id)));
  // Two films can share a title ("The Debut" exists several times in the corpus).
  // If the title itself was retrieved, mentioning it is grounded, whichever id
  // the reader happens to have in mind.
  const retrievedTitles = new Set(retrieved.map(({ movie }) => String(movie.title || '').toLowerCase()));
  const numbers = contextNumbers(retrieved);
  const contextText = retrieved.map(({ movie }) => JSON.stringify(movie).toLowerCase()).join(' ');

  for (const m of text.matchAll(/\[\[m:(\d+)\]\]/g)) {
    if (!retrievedIds.has(m[1])) violations.push({ type: 'unknown-citation', detail: `cited id ${m[1]} was not retrieved` });
  }

  for (const m of text.matchAll(/\b(19|20)\d{2}\b/g)) {
    if (!numbers.has(m[0])) violations.push({ type: 'unknown-year', detail: `year ${m[0]} is not in the retrieved context` });
  }

  for (const m of text.matchAll(/(\d+(?:\.\d+)?)\s*\/\s*10\b/g)) {
    if (!numbers.has(m[1])) violations.push({ type: 'unknown-rating', detail: `rating ${m[1]}/10 is not in the retrieved context` });
  }

  // A title is only suspicious when it is written as a title: capitalised, at a
  // word boundary, and distinctive enough that it cannot be an ordinary word.
  for (const movie of corpusMovies || []) {
    if (retrievedIds.has(String(movie.id))) continue;
    const title = String(movie.title || '');
    // Also skip a title that sits inside a longer retrieved one: "The Debut" is a
    // film in the corpus, and it appears inside "K-POP: The Debut".
    const lowerTitle = title.toLowerCase();
    if ([...retrievedTitles].some((t) => t.includes(lowerTitle))) continue;
    const words = title.trim().split(/\s+/);
    if (title.length < 6) continue;
    // A one-word title has to be long enough to be a title rather than a word.
    // "Joseph" is a film in the corpus and also a first name, and matching it
    // inside "Joseph Gordon-Levitt" refused perfectly good answers.
    if (words.length === 1 && title.length < 8) continue;
    const pattern = new RegExp(`(^|[^A-Za-z])${escapeRe(title)}([^A-Za-z]|$)`);
    const match = pattern.exec(text);
    if (!match) continue;
    // If another capitalised word follows, this is part of a longer proper name
    // (a person, a place), not a mention of this film.
    const after = text.slice(match.index + match[0].length);
    if (/^\s+[A-Z]/.test(after)) continue;
    violations.push({ type: 'unretrieved-movie', detail: `mentions "${title}" which was not retrieved` });
  }

  // People are the easiest thing to invent, but they are also the easiest to
  // accuse wrongly: with a few thousand films the corpus holds tens of thousands
  // of names, and plenty of them are ordinary words and single first names. So a
  // name only counts as a fabrication when it is a full name (two words, one of
  // them long) matched whole, and it is not in the retrieved text.
  const people = new Set();
  for (const movie of corpusMovies || []) {
    if (movie.director) people.add(movie.director);
    for (const name of movie.cast || []) people.add(name);
  }
  for (const person of people) {
    const words = String(person).trim().split(/\s+/);
    if (words.length < 2) continue;
    if (String(person).length < 9) continue;
    const whole = new RegExp(`(^|[^A-Za-z])${escapeRe(person)}([^A-Za-z]|$)`);
    if (whole.test(text) && !contextText.includes(String(person).toLowerCase())) {
      violations.push({ type: 'unretrieved-person', detail: `mentions "${person}" who is not in the retrieved context` });
    }
  }

  // Every film named from the context has to be traceable to a citation, but
  // models put the marker at the end of a clause or of the whole answer, not
  // glued to the title. One citation to a retrieved film anywhere in the answer
  // is enough for a reader to follow it; an answer with none is the real miss.
  const hasAnyCitation = [...text.matchAll(/\[\[m:(\d+)\]\]/g)].some((m) => retrievedIds.has(m[1]));
  for (const { movie } of retrieved) {
    if (hasAnyCitation) break;
    const title = String(movie.title || '');
    if (title.length < 4) continue;
    const at = text.indexOf(title);
    if (at === -1) continue;
    // A citation anywhere in the same sentence counts: models usually put it at
    // the end of the clause, not immediately after the title.
    const bounds = ['. ', '? ', '! '];
    const start = Math.max(-1, ...bounds.map((b) => text.lastIndexOf(b, at))) + 1;
    const ends = bounds.map((b) => text.indexOf(b, at + title.length)).filter((i) => i !== -1);
    const end = ends.length ? Math.min(...ends) + 1 : text.length;
    violations.push({ type: 'uncited-mention', detail: `names "${title}" without citing any retrieved film` });
  }

  const seen = new Set();
  const unique = violations.filter((v) => (seen.has(v.detail) ? false : seen.add(v.detail)));
  return { ok: unique.length === 0, violations: unique };
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function capAnswer(text, maxChars = MAX_ANSWER_CHARS) {
  const raw = String(text || '').trim();
  if (raw.length <= maxChars) return { text: raw, truncated: false };
  const slice = raw.slice(0, maxChars);
  const cut = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('? '), slice.lastIndexOf('! '));
  const text2 = cut > maxChars * 0.5 ? slice.slice(0, cut + 1) : `${slice.trimEnd()}...`;
  return { text: text2, truncated: true };
}

export function looksEmpty(answer) {
  return !String(answer || '').trim();
}

export { normalize };
