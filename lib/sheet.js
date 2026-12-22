// Career sites of companies from the sheet whose jobs can't be read automatically. Since 16.12.2026 every
// other company of the old hand list is read (lib/companies.js, lib/own-list.js), and the panel no longer
// shows this list; it only gives a card the company's site (careersOf in lib/boards.js).
// Playtika and Vimeo: their sites are blocked by her content filter (Etrog), and no open jobs system was found.
// Toga Networks: the site resets the connection from her network. OneCity: no careers page any more.
export const MANUAL_SITES = [
  ["Playtika", "https://www.playtika.com/careers/"],
  ["Toga Networks", "https://www.toganetworks.com/careers"],
  ["Vimeo", "https://vimeo.com/jobs"],
];

const normalize = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

// Turns words into digits, so "יומיים מהבית" reads like "2 ימים מהבית".
const WORDS = [
  [/פעם בשבועיים|פעם בשבועים/g, "0 ימים במשרד"],
  [/יומיים|יומים|פעמיים/g, "2 ימים"],
  [/יום אחד|יום(?!\p{L})|פעם אחת/gu, "1 ימים"],
];

/** Days a week in the office, from a note such as "3 מהמשרד, 2 מהבית", or null. */
export function officeDaysOf(note) {
  if (!note) return null;
  let text = note;
  for (const [word, digits] of WORDS) text = text.replace(word, digits);
  if (/רק מהבית|רק בית|כל השבוע מהבית|^מהבית$/.test(text)) return 0;
  if (/רק מה?משרד|כל השבוע מהמשרד|אין היברידיות|^אין(?!\p{L})|^5$|5 (?:ימי |ימים )?(?:מה|ב)?משרד/u.test(text)) return 5;
  const office = text.match(/(\d)(?:\s*[-/]\s*(\d))?\s*-?\s*(?:ימים|ימי|פעמים)?\s*(?:בשבוע\s*)?(?:מהמשרד|במשרד|משרד|להגיע|הגעה)/);
  if (office) return Number(office[2] ?? office[1]);
  const home = text.match(/(\d)(?:\s*[-/]\s*\d)?\s*(?:ימים|ימי)?\s*(?:בשבוע\s*)?מהבית/);
  if (home) return 5 - Number(home[1]);
  return null;
}

const SEPARATE = /נפרד|חדר|רק חרדיות|כל המשרד חרדיות|קומה|קיוב|קוביות|מחיצ|שרוול|מתחמים|לחרדיות|תא לבד|לנשים/;

const prepare = (rows) => rows.map((entry) => {
  const officeDays = officeDaysOf(entry.hybrid);
  return {
    ...entry,
    keys: entry.aliases.map(normalize).filter(Boolean),
    officeDays,
    veryHybrid: officeDays !== null && officeDays <= 2,
    separate: SEPARATE.test(entry.seat ?? ""),
    filtered: Boolean(entry.filter) && !/^(?:אין|לא)(?!\p{L})/u.test(entry.filter),
  };
});

// Empty until a copy read from the link in the settings is given by useSheet() (lib/sheet-copy.js).
let ENTRIES = [];

const cache = new Map();

/** Uses a copy of the sheet (rows from sheetFromCsv in lib/sheet-csv.js, read by lib/sheet-copy.js) from now on. */
export function useSheet(rows) {
  ENTRIES = prepare(rows);
  cache.clear();
}

// What companies add to their names: "Wix.com Ltd", "אמן בע״מ", "קבוצת הראל", "Hyp Israel".
const DOMAIN = /\.(?:com|io|ai|co\.il)(?![\p{L}\p{N}])/gu;
const GROUP = /^\s*(?:קבוצת|group)\s+/u;
const SUFFIX = /[\s,.-]+(?:ltd|inc|llc|corp|co|israel|il|group|בע["״']?מ|ישראל)[\s.,]*$/u;

/** The name without those additions, for a second try: "Wix.com Ltd." gives "wix". */
export function bareName(name) {
  let text = ` ${name.toLowerCase().replace(DOMAIN, " ").replace(GROUP, "")}`;
  for (let before = ""; before !== text; ) [before, text] = [text, text.replace(SUFFIX, "")];
  return text.trim();
}

const rowsByKey = (key) =>
  key
    ? ENTRIES.filter(({ keys }) =>
        keys.some((alias) => alias === key || (alias.length >= 4 && key.startsWith(alias)) || (key.length >= 4 && alias.startsWith(key))))
    : [];

/**
 * The sheet's rows about a company, matched by its name. A name not found as it is ("Wix.com Ltd") is tried
 * again without "Ltd", "Israel", "בע״מ", ".com" and "קבוצת", so "בנק ישראל" is still matched as written first.
 */
export function sheetRows(company) {
  if (!company) return [];
  if (cache.has(company)) return cache.get(company);
  const key = normalize(company);
  let rows = rowsByKey(key);
  if (!rows.length) {
    const bare = normalize(bareName(company));
    if (bare !== key) rows = rowsByKey(bare);
  }
  cache.set(company, rows);
  return rows;
}

/** Extra rank for a company in the sheet: more when people report a very hybrid job, separate seating or filtering. */
export function sheetBonus(rows) {
  if (!rows.length) return 0;
  return 5 + (rows.some((row) => row.veryHybrid) ? 4 : 0) + (rows.some((row) => row.separate) ? 3 : 0) + (rows.some((row) => row.filtered) ? 2 : 0);
}
