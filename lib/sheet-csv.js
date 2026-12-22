// Reads the shared sheet "מקומות עם חרדיות" (tab "גירסה נקיה ונכונה") from its CSV export.
// The sheet is not part of the extension, and neither is its address: each user pastes the link she was
// given into the settings (sheet-panel.js), and lib/sheet-copy.js reads it from there.
// No chrome.* here, so tests can use it in Node.
import { MORE_ALIASES } from "./sheet-names.js";

// In the shared sheet, the tab "גירסה נקיה ונכונה". Its other tab has its details deliberately
// scrambled: a link to that tab (or one with no tab) is read from the clean tab instead.
const CLEAN_TAB = "1831569355";
const SCRAMBLED_TAB = "1160948602";

/** { id, gid } of a Google Sheets link ("…/spreadsheets/d/<id>/edit#gid=<gid>"), or null when it isn't one. gid: "" when the link names no tab. */
export function sheetAddress(link) {
  const id = (link ?? "").match(/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]{20,})/)?.[1];
  return id ? { id, gid: (link.match(/[#?&]gid=(\d+)/) ?? [])[1] ?? "" } : null;
}

/** The CSV address of a sheet's tab: the tab in the link, else `gid`. */
export const csvOf = ({ id }, gid) => `https://docs.google.com/spreadsheets/d/${id}/export?format=csv&gid=${gid}`;

/** The CSV address of the workplaces sheet from the link in the settings, or "" for no link. */
export function workplacesCsv(link) {
  const address = sheetAddress(link);
  if (!address) return "";
  return csvOf(address, !address.gid || address.gid === SCRAMBLED_TAB ? CLEAN_TAB : address.gid);
}

// The sheet's columns in order. null: a column that is skipped (the three "@" columns are merged into "extra").
const COLUMNS = [
  "name", "place", "hybrid", "count", "filter", "seat", "roles", "employment", "more",
  "hours", "apply", "salary", "junior", "tech", "extra", "extra", "extra", "site", null, "note",
];

/** Labels for the card, in the order they are shown. */
export const FIELD_LABELS = [
  ["place", "מיקום"],
  ["hybrid", "ימים במשרד ומהבית"],
  ["count", "כמה חרדיות"],
  ["seat", "צורת ישיבה"],
  ["filter", "סינון אינטרנט"],
  ["roles", "באילו משרות"],
  ["employment", "עובדות חברה או קבלן"],
  ["hours", "9 שעות או פחות"],
  ["salary", "משכורת"],
  ["junior", "ג'וניור"],
  ["tech", "טכנולוגיות"],
  ["apply", "אתר משרות / מייל של מגייסת"],
  ["site", "אתר החברה"],
  ["more", "עוד משהו שחשוב לדעת"],
  ["extra", "עוד"],
  ["note", "הערה"],
];

/** RFC 4180 CSV: quoted fields may hold commas, newlines and doubled quotes. */
export function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (text[i + 1] === '"') { field += '"'; i++; }
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) rows.push([...row, field]);
  return rows;
}

const clean = (value) => value.replace(/\r/g, "").split("\n").map((line) => line.replace(/\s+/g, " ").trim()).filter(Boolean).join("\n");
// "0", "---", "..." and the like say nothing.
const empty = (value) => !/[\p{L}1-9]/u.test(value);

/** Names to find the company by: the whole name and its Hebrew and Latin parts. */
export function aliasesOf(name) {
  const lower = name.toLowerCase();
  const parts = [lower, ...lower.split(/\s+-\s*|-\s+|\s*\/\s*|[()]/)];
  for (const script of [/[֐-׿"'׳״]+(?:\s+[֐-׿"'׳״]+)*/g, /[a-z0-9][a-z0-9 .&]*[a-z0-9]/g]) parts.push(...(lower.match(script) ?? []));
  return [...new Set(parts.map((part) => part.trim()).filter((part) => part.length >= 2 && /\p{L}/u.test(part)))];
}

/** aliasesOf, and the names added by hand in lib/sheet-names.js ("אינטל" is also "intel"). */
export const aliasesFor = (name) => [...new Set([...aliasesOf(name), ...(MORE_ALIASES[name.toLowerCase()] ?? [])])];

/** A short fingerprint of a text (FNV-1a), so FIXES can find a report without its words being in the code. */
export function fingerprint(text) {
  let hash = 0x811c9dc5;
  for (const char of text) hash = Math.imul(hash ^ char.codePointAt(0), 0x01000193) >>> 0;
  return hash.toString(16).padStart(8, "0");
}

// Reports the sheet gives to the wrong company. They were added to the clean tab "after 14 June" from the
// scrambled tab with that tab's name and place, and there those belong to other rows: its names are in order
// while its details are in reverse order (the details in row r go with the name in row K−r, K = 199–202,
// checked on about 170 rows), and its place column is shuffled with no order. The mirror row gives the real name;
// the place can't be recovered, so it is dropped, and so is the sheet's note that the name is to be checked.
// Each report is found by the fingerprint of one of its fields (the reports themselves are not in the code),
// so once the sheet itself is fixed, or that field is edited, nothing here applies.
// The last one has no name in either tab; its jobs site is Hyp's. Worked out on 15.12.2026.
const FIXES = [
  { was: "אברה abra", field: "employment", print: "ec45d945", name: "Winner Code - ווינר קוד" },
  { was: "כלל ביטוח", field: "count", print: "d66c7147", name: "Qualcomm" },
  { was: "AKAMAI", field: "count", print: "add6e709", name: "Fiverr" },
  { was: "Hyp", field: "count", print: "368ef239", name: "צ'קפוינט" },
  { was: "meta", field: "filter", print: "17328fe2", name: "משרד החוץ" },
  { was: "", field: "apply", test: /hyp\.co\.il/, name: "Hyp", keepPlace: true },
];

/** A report with its company fixed when FIXES has it. */
function fixed(row) {
  const fix = FIXES.find(({ was, field, print, test }) =>
    row.name === was && (test ? test.test(row[field] ?? "") : Boolean(row[field]) && fingerprint(row[field]) === print));
  if (!fix) return row;
  const { place, note, ...rest } = row;
  return {
    ...rest,
    name: fix.name,
    aliases: aliasesFor(fix.name),
    ...(fix.keepPlace && place ? { place } : {}),
    ...(note && !/לבדוק|השם והמיקום נלקחו/.test(note) ? { note } : {}),
  };
}

/** FIXES applied to rows read earlier (a stored copy). */
export const fixRows = (rows) => rows.map(fixed);

/**
 * The sheet's rows, one for each report, from the CSV text.
 * Throws when the text isn't the sheet (a login page, another tab), so the caller keeps what it has.
 */
export function sheetFromCsv(text) {
  const [header = [], ...lines] = parseCsv(text);
  if (!/שם החברה/.test(header[0] ?? "") || !/חרדיות/.test(header.join(","))) throw new Error("זה לא הקובץ של מקומות העבודה");
  const rows = [];
  for (const line of lines) {
    const name = clean(line[0] ?? "").replace(/\n/g, " ");
    if (/סומנה כחשובה/.test(name)) continue;
    let row = { name, aliases: [] };
    COLUMNS.forEach((key, index) => {
      if (!key || key === "name") return;
      const value = clean(line[index] ?? "");
      // A bare number like 45718 in the days column is a date the sheet made of what was typed.
      if (empty(value) || (key === "hybrid" && /^\d{3,}$/.test(value))) return;
      row[key] = row[key] ? `${row[key]}\n${value}` : value;
    });
    row = fixed(row);
    // A report without a company can't be matched; "x" isn't a company.
    if (row.name.length < 2 || !/\p{L}/u.test(row.name)) continue;
    if (!row.aliases.length) row.aliases = aliasesFor(row.name);
    rows.push(row);
  }
  if (rows.length < 50) throw new Error(`בקובץ נמצאו רק ${rows.length} שורות`);
  return rows;
}
