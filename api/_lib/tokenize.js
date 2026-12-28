const STOPWORDS = new Set(
  `a an and are as at be been being but by can could did do does doing for from had has have having he her here him his how i if in into is it its just me more most my of on or our out over she should so some than that the their them then there these they this those to too up very was we were what when where which who whom why will with would you your
   tell please show give know want need like looking find list about anything something`
    .split(/\s+/)
    .filter(Boolean)
);

const SYNONYMS = [
  [/\bsci[\s-]?fi\b/g, 'science fiction'],
  [/\bscifi\b/g, 'science fiction'],
  [/\bmovies?\b/g, 'movie'],
  [/\bfilms?\b/g, 'movie'],
  [/\bflick\b/g, 'movie'],
  [/\bdirectors?\b/g, 'director'],
  [/\bactress(es)?\b/g, 'actor'],
  [/\bcartoons?\b/g, 'animation'],
  [/\bscary\b/g, 'horror'],
  [/\bfunny\b/g, 'comedy'],
];

export function normalize(text) {
  return String(text || '')
    .toLowerCase()
    .replace(/[\u2018\u2019']/g, '')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function tokenize(text) {
  let t = normalize(text);
  for (const [re, replacement] of SYNONYMS) t = t.replace(re, replacement);
  const out = [];
  for (const word of t.split(' ')) {
    if (!word || word.length < 2 || STOPWORDS.has(word)) continue;
    // Very light plural folding: movies -> movie, actors -> actor. Not a real stemmer.
    out.push(word.length > 3 && word.endsWith('s') && !word.endsWith('ss') ? word.slice(0, -1) : word);
  }
  return out;
}

export function uniqueTokens(text) {
  return [...new Set(tokenize(text))];
}
