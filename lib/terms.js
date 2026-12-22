// The shared sheet of employment terms at IT-services and staffing companies (Matrix, Malam, HMS...): what
// employees report about missing hours, holidays, gifts, salary by tender level, freelance and more.
// Tab "גיליון1" (gid 0), and from the second tab, an older copy with some columns shifted, only the companies
// that are not in the first. The sheet is not part of the extension, and neither is its address: each user
// pastes the link she was given into the settings, and lib/sheet-copy.js reads it from there.
// No chrome.* here, so tests can use it in Node.
import { csvOf, parseCsv, sheetAddress } from "./sheet-csv.js";
import { termsRegex } from "./text.js";

const SECOND_TAB = "1090158200";

/** [first tab's CSV address, second tab's or ""] from the link in the settings, or [] for no link. */
export function termsCsv(link) {
  const address = sheetAddress(link);
  if (!address) return [];
  const first = address.gid && address.gid !== SECOND_TAB ? address.gid : "0";
  return [csvOf(address, first), first === "0" ? csvOf(address, SECOND_TAB) : ""];
}

// The names a company goes by in postings, for each name in the sheet. A name not listed here is matched as written.
const NAMES = {
  "הלפרין HMS": ["HMS", "הלפרין"],
  "מטריקס": ["מטריקס", "Matrix", "Talpiot"],
  // Korentec: Yael's since 2022; her choice (16.12.2026) to give it Yael's terms.
  "יעל תוכנה": ["יעל תוכנה", "Yael Software", "קבוצת יעל", "Yael Group", "Korentec", "קורנטק"],
  "רזאל": ["רזאל", "Razel"],
  "מלמ": ["מלם", "מלמ", "Malam", "MalamTeam"],
  "נס": ["נס טכנולוגיות", "Ness", "G-NESS"],
  "אלעד": ["אלעד מערכות", "אלעד תוכנה", "Elad Software", "Elad Systems"],
  "אמן": ["אמן", "Aman", "א.מ.ן"],
  "סיסנט": ["סיסנט"],
  "קונסיסט": ["קונסיסט", "Consist"],
  "קומבלק": ["קומבלק"],
  "פרולוגיק": ["פרולוגיק", "Prologic"],
  "אקסיולנס": ["אקסיולנס"],
  "יונילינק": ["יונילינק", "Unilink"],
  "טלדור": ["טלדור", "Taldor"],
  "גב מערכות": ["גב מערכות", "GAV Systems"],
  "לוגאן": ["לוגאן", "לוגאון", "לוג-און", "לוג און", "Log-On", "Log On", "LogOn"],
  "הורייזן": ["הורייזן"],
  "אוקטלי אינטגרציה": ["אוקטלי"],
  "טריבייס": ["טריבייס", "Tribase"],
  "תגבור TCM": ["תגבור", "תיגבור", "Tigbur", "TCM"],
  "בינת": ["בינת", "Bynet"],
  "SPL": ["SPL", "Software AG"],
  "מילגם": ["מילגם", "Milgam"],
  // From the second tab.
  "READY ריציפ": ["Ready Group", "READY ריציפ", "ריציפ", "רייציפ", "RACHIP"],
  "עוז תוכנה": ["עוז תוכנה", "OZ Software"],
  "טופ סופט": ["טופ סופט", "Top Soft", "TopSoft"],
  "ucl": ["UCL", "UCL Group"],
};

// Where each company publishes its jobs, checked 15.12.2026: its careers page, or its page on Drushim when there is none.
// Not found: אקסיולנס, טריבייס. לוגאן = Log-On (b.log-on.com), given by her on 15.12.2026. Malam Team's site could not be checked here, and Taldor's only through Drushim.
const DR = "https://www.drushim.co.il/%D7%93%D7%A8%D7%95%D7%A9%D7%99%D7%9D-";
const SITES = {
  "הלפרין HMS": [["אתר המשרות של HMS", "https://hms.co.il/jobs/"]],
  "מטריקס": [["אתר המשרות של מטריקס", "https://www.matrix.co.il/jobs/"]],
  "יעל תוכנה": [["אתר המשרות של יעל", "https://yaelgroup.com/solution_category/career/"]],
  "רזאל": [["אתר המשרות של רזאל", "http://www.razel.co.il/html5/?_id=9177&did=8843&G=9177"]],
  "נס": [["אתר המשרות של נס", "https://www.ness-tech.co.il/careers/"]],
  "אלעד": [["אתר המשרות של אלעד", "https://careers.eladsoft.com/"]],
  "אמן": [["אתר המשרות של אמן", "https://www.aman.co.il/careers/"]],
  "סיסנט": [["המשרות של קבוצת אמנת (כולל סיסנת)", "https://www.amanet.co.il/career/"]],
  "קונסיסט": [["אתר המשרות של קונסיסט", "https://www.consist.co.il/jobs/"]],
  "קומבלק": [["קומבלק בדרושים", `${DR}937178-comblack/`]],
  "פרולוגיק": [["אתר המשרות של פרולוג'יק", "https://www.prologic.co.il/High-tech-jobs"]],
  "יונילינק": [["אתר המשרות של יונילינק", "https://www.unilink.co.il/%D7%A7%D7%A8%D7%99%D7%99%D7%A8%D7%94"]],
  "טלדור": [["טלדור בדרושים", `${DR}7017-%D7%98%D7%9C%D7%93%D7%95%D7%A8/`]],
  "גב מערכות": [["אתר המשרות של גב מערכות", "https://gav.co.il/jobs/"]],
  "הורייזן": [["אתר המשרות של Peax (לשעבר הורייזן)", "https://peax.co.il/en/careers/"]],
  "אוקטלי אינטגרציה": [["אוקטאלי בדרושים", `${DR}22863-%D7%90%D7%95%D7%A7%D7%98%D7%90%D7%9C%D7%99-%D7%90%D7%99%D7%A0%D7%98%D7%92%D7%A8%D7%A6%D7%99%D7%94/`]],
  "תגבור TCM": [["לוח המשרות של תיגבור", "https://tigbur.co.il/%D7%9C%D7%95%D7%97-%D7%9E%D7%A9%D7%A8%D7%95%D7%AA-%D7%A8%D7%90%D7%A9%D7%99/"], ["אתר המשרות של TCM", "https://tcm.co.il/jobs/"]],
  "בינת": [["אתר המשרות של בינת", "https://www.bynet.co.il/career/open-positions/"]],
  "SPL": [["SPL (Software AG) בדרושים", `${DR}9651-software-ag-spl/`]],
  "מילגם": [["אתר המשרות של מילגם", "https://www.milgam.co.il/careers/"]],
  "READY ריציפ": [["אתר המשרות של Ready", "https://readygroup.co.il/careers/"]],
  "עוז תוכנה": [["אתר המשרות של עוז תוכנה", "https://ozsoftware.com/he/careers/"]],
  "טופ סופט": [["אתר המשרות של טופ סופט", "https://top-soft.co.il/jobs/"]],
  "ucl": [["אתר המשרות של UCL", "https://ucl-group.co.il/career/"]],
  "לוגאן": [["אתר המשרות של לוג-און", "https://b.log-on.com/%D7%97%D7%99%D7%A4%D7%95%D7%A9-%D7%9E%D7%A9%D7%A8%D7%95%D7%AA-%D7%91%D7%94%D7%99%D7%99%D7%98%D7%A7/"]],
};

/** The sheet's rows: { name, fields: [[question, answer], ...] }, the questions as the sheet's headings. */
export function termsFromCsv(text) {
  const [head = [], ...rows] = parseCsv(text);
  const questions = head.map((title) => title.replace(/\s+/g, " ").trim());
  return rows
    .map((row) => ({
      name: (row[0] ?? "").trim(),
      fields: questions
        .map((question, index) => [question, (row[index] ?? "").trim()])
        .slice(1)
        .filter(([question, answer]) => /[\p{L}\p{N}]/u.test(answer) && question && !question.startsWith("@")),
    }))
    // A name with no letters ("11111111") is a test row; a sentence in the name column ("מורידים מהשכר.") is an answer pasted in the wrong place.
    .filter(({ name, fields }) => /\p{L}/u.test(name) && fields.length && !/[.!?]$/.test(name) && name.split(/\s+/).length <= 4);
}

/**
 * The rows of both tabs: second = the second tab's CSV text, or "" when it couldn't be read.
 * There the first heading is "[" and the 21st "עמודה 21"; only companies missing from the first tab are taken.
 * Throws when the first text isn't the sheet (a login page), so the caller keeps what it has.
 */
export function termsFromSheets(first, second = "") {
  // The sheet's questions are about terms: missing hours, sick days, gifts.
  if (!/חוסר שעות|ימי מחלה|מתנות/.test(parseCsv(first)[0]?.join(",") ?? "")) throw new Error("זו לא טבלת תנאי ההעסקה");
  const rows = termsFromCsv(first);
  if (rows.length < 5) throw new Error(`בטבלה נמצאו רק ${rows.length} שורות`);
  if (!second) return rows;
  const names = new Set(rows.map(({ name }) => name));
  const heads = new Map([["עמודה 21", "חול המועד"]]);
  try {
    rows.push(...termsFromCsv(second.replace(/^"?\[?"?,/, "שם חברה,"))
      .filter(({ name }) => !names.has(name))
      .map((row) => ({ ...row, fields: row.fields.map(([question, answer]) => [heads.get(question) ?? question, answer]) })));
  } catch {
    // The second tab only adds a few companies.
  }
  return rows;
}

const prepare = (rows) => rows.map((row) => ({ ...row, regex: termsRegex(NAMES[row.name] ?? [row.name]) }));
// Empty until a copy read from the link in the settings is given by useTerms() (lib/sheet-copy.js).
let ENTRIES = [];

/** Uses a copy of the sheet (rows from termsFromSheets) from now on. */
export function useTerms(rows) {
  ENTRIES = prepare(rows ?? []);
}

/** { name, rows, sites } of the sheet's company among the names given (the agency first), or null. */
export function termsFor(names) {
  for (const name of names.filter(Boolean)) {
    const rows = ENTRIES.filter(({ regex }) => regex.test(name));
    if (rows.length) return { name: rows[0].name, rows: rows.map(({ name: company, fields }) => ({ name: company, fields })), sites: SITES[rows[0].name] ?? [] };
  }
  return null;
}
