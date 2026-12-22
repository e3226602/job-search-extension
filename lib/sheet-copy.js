// The two shared sheets the cards show: the Haredi workplaces sheet ("ברשימת החרדיות") and the sheet of
// employment terms at staffing and IT-services companies. Neither the sheets nor their addresses are part of
// the extension: each user pastes the links she was given into the settings (sheet-panel.js), and a copy read
// from them is kept in chrome.storage. Without a link the extension works as usual, without those parts.
// Google answers the extension's request (CORS) for a sheet shared by link, so reading needs no login and
// no host permission; no cookies are sent.
//   sheetLinks  { workplaces, terms }  the links as pasted
//   sheetCopy   { rows, time }         the workplaces sheet as last read (getSheetCopy in lib/store.js)
//   termsCopy   { rows, time }         the terms sheet as last read
import { useSheetNames } from "./boards.js";
import { fixRows, sheetAddress, sheetFromCsv, workplacesCsv } from "./sheet-csv.js";
import { MORE_ALIASES } from "./sheet-names.js";
import { useSheet } from "./sheet.js";
import { getSheetCopy, saveSheetCopy } from "./store.js";
import { termsCsv, termsFromSheets, useTerms } from "./terms.js";

export const REFRESH_DAYS = 7;
const DAY = 24 * 60 * 60 * 1000;
const storage = () => chrome.storage.local;

let links = { workplaces: "", terms: "" };
let current = null; // { rows, time } of the workplaces sheet in use
let terms = null; // { rows, time } of the terms sheet in use

function useRows(copy) {
  current = copy;
  useSheet(copy?.rows ?? []);
  useSheetNames(copy?.rows ?? []);
}

function useTermsRows(copy) {
  terms = copy;
  useTerms(copy?.rows ?? []);
}

/** Loads the links and the stored copies, and uses them. Call before evaluating jobs. Returns the workplaces copy, or null. */
export async function useStoredSheet() {
  const stored = await storage().get(["sheetLinks", "termsCopy"]);
  links = { workplaces: "", terms: "", ...stored.sheetLinks, ...(await linksFromFile(stored.sheetLinks ?? {})) };
  const copy = await getSheetCopy();
  // Reports given to the wrong company in the sheet (FIXES in sheet-csv.js) are fixed in an older copy too.
  if (copy?.rows?.length) useRows({ ...copy, rows: withOwnAliases(fixRows(copy.rows)) });
  if (stored.termsCopy?.rows?.length) useTermsRows(stored.termsCopy);
  return current;
}

// An optional file in the extension's folder, given along with the extension to whoever has access to
// the sheets, and never part of the code in Git (.gitignore): { "workplaces": "<link>", "terms": "<link>" }.
export const LINKS_FILE = "sheet-links.json";

/**
 * Whether the extension's folder holds the file, asked without loading it (fetching a missing file puts an
 * error in the extension's log). Pages only: in the service worker the answer is false, and the panel,
 * which is opened first anyway, takes the links from the file.
 */
function hasFile(name) {
  const folder = chrome.runtime.getPackageDirectoryEntry;
  if (typeof folder !== "function") return Promise.resolve(false);
  return new Promise((resolve) => {
    try {
      folder.call(chrome.runtime, (root) => root.getFile(name, {}, () => resolve(true), () => resolve(false)));
    } catch {
      resolve(false);
    }
  });
}

/**
 * Links from LINKS_FILE for the sheets that never had a link in the settings, saved there as if pasted.
 * A link she removed in the settings is stored as "", so the file doesn't bring it back. {} without the file.
 */
async function linksFromFile(saved) {
  const missing = ["workplaces", "terms"].filter((kind) => saved[kind] === undefined);
  if (!missing.length || !(await hasFile(LINKS_FILE))) return {};
  let file;
  try {
    file = await (await fetch(chrome.runtime.getURL(LINKS_FILE), { cache: "no-store" })).json();
  } catch {
    return {}; // no such file: the links are pasted in the settings
  }
  const found = Object.fromEntries(missing.map((kind) => [kind, String(file?.[kind] ?? "").trim()]).filter(([, link]) => sheetAddress(link)));
  if (Object.keys(found).length) await storage().set({ sheetLinks: { ...saved, ...found } });
  return found;
}

/**
 * A stored copy keeps the aliases it was read with; names added since to lib/sheet-names.js are joined
 * to it by company name, so they work before the next weekly reading.
 */
function withOwnAliases(rows) {
  return rows.map((row) => {
    const more = (MORE_ALIASES[row.name.toLowerCase()] ?? []).filter((alias) => !row.aliases?.includes(alias));
    return more.length ? { ...row, aliases: [...(row.aliases ?? []), ...more] } : row;
  });
}

/** The links as pasted in the settings: { workplaces, terms }, "" for none. */
export const sheetLinks = () => ({ ...links });

/** The workplaces copy in use: { rows, time }, rows [] when there is none. */
export const sheetInUse = () => current ?? { rows: [], time: null };

/** The terms copy in use: { rows, time }, rows [] when there is none. */
export const termsInUse = () => terms ?? { rows: [], time: null };

async function text(url) {
  const response = await fetch(url, { credentials: "omit", cache: "no-store" });
  if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? "אין גישה לקובץ בקישור הזה" : `Google ענה ${response.status}`);
  return response.text();
}

/** Reads the workplaces sheet from its link, stores it and uses it. Returns { rows, time, changed }; throws if it couldn't be read. */
export async function refreshSheet() {
  const url = workplacesCsv(links.workplaces);
  if (!url) throw new Error("לא הודבק קישור לקובץ");
  const rows = sheetFromCsv(await text(url));
  const changed = JSON.stringify(rows) !== JSON.stringify(sheetInUse().rows);
  useRows({ rows, time: Date.now() });
  await saveSheetCopy(current);
  return { ...current, changed };
}

/** Reads the terms sheet from its link, stores it and uses it. Returns { rows, time, changed }; throws if it couldn't be read. */
export async function refreshTerms() {
  const [first, second] = termsCsv(links.terms);
  if (!first) throw new Error("לא הודבק קישור לטבלה");
  const rows = termsFromSheets(await text(first), second ? await text(second).catch(() => "") : "");
  const changed = JSON.stringify(rows) !== JSON.stringify(termsInUse().rows);
  useTermsRows({ rows, time: Date.now() });
  await storage().set({ termsCopy: terms });
  return { ...terms, changed };
}

/**
 * Saves the link pasted for one sheet ("workplaces" or "terms") and reads the sheet from it.
 * An empty link removes the link and the copy read from it. Throws when the text isn't a Google Sheets link
 * (nothing is saved then) or when the sheet couldn't be read (the link is saved, the old copy stays).
 */
export async function saveSheetLink(kind, link) {
  const value = (link ?? "").trim();
  if (value && !sheetAddress(value)) throw Object.assign(new Error("זה לא קישור לגיליון של Google. הקישור מתחיל ב-https://docs.google.com/spreadsheets/"), { notLink: true });
  links = { ...links, [kind]: value };
  await storage().set({ sheetLinks: links });
  if (!value) {
    if (kind === "workplaces") {
      useRows(null);
      await storage().remove("sheetCopy");
    } else {
      useTermsRows(null);
      await storage().remove("termsCopy");
    }
    return { rows: [], time: null, changed: true };
  }
  return kind === "workplaces" ? refreshSheet() : refreshTerms();
}

const old = (copy) => !copy?.time || Date.now() - copy.time > REFRESH_DAYS * DAY;

/** True when the workplaces sheet has a link and its copy is older than REFRESH_DAYS (or missing). */
export const sheetIsOld = () => Boolean(links.workplaces) && old(current);

/** True when the terms sheet has a link and its copy is older than REFRESH_DAYS (or missing). */
export const termsIsOld = () => Boolean(links.terms) && old(terms);
