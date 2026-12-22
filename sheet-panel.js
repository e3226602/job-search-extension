// "ברשימת החרדיות" on a job card: the tag in the card's head and, on a click, every report about the
// company from the Haredi workplaces sheet. Also the settings box with the links to the two sheets,
// which are not part of the extension (lib/sheet-copy.js), and updating them.
// Kept out of panel.js, which other sessions edit in parallel; panel.js only calls sheetParts().
import { FIELD_LABELS } from "./lib/sheet-csv.js";
import {
  refreshSheet, refreshTerms, saveSheetLink, sheetInUse, sheetIsOld, sheetLinks, termsInUse, termsIsOld, useStoredSheet,
} from "./lib/sheet-copy.js";

// Before panel.js evaluates any job (it imports this module, so it waits for this line).
await useStoredSheet();

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false && child !== ""));
  return node;
}

// An address doesn't end with the sentence's period or parenthesis; \w is Latin only, so "בהייטקjobs@x.com" gives jobs@x.com.
const LINK = /(https?:\/\/[^\s,]*[^\s,.;:)\]]|www\.[^\s,]*[^\s,.;:)\]]|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g;

/** Text with its addresses and emails as links. */
function linked(text) {
  return text.split(LINK).map((part, index) => {
    if (index % 2 === 0) return part;
    const href = part.includes("@") && !part.startsWith("http") ? `mailto:${part}` : part.startsWith("www.") ? `https://${part}` : part;
    return el("a", { href, target: "_blank", rel: "noreferrer", dir: "ltr" }, part);
  });
}

function tags(rows) {
  return [
    rows.some((row) => row.veryHybrid) && "היברידי מאוד",
    rows.some((row) => row.separate) && "ישיבה נפרדת",
    rows.some((row) => row.filtered) && "סינון",
  ].filter(Boolean);
}

const date = (time) => new Date(time).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "numeric" });

function source() {
  const { time } = sheetInUse();
  return time ? `מהקובץ כפי שנקרא ב-${date(time)}` : "מעותק קודם של הקובץ";
}

/** "פתיחת הקובץ": the link she pasted, or nothing when there is none. */
const openLink = (kind, text) => {
  const href = sheetLinks()[kind];
  return href ? el("a", { href, target: "_blank", rel: "noreferrer" }, text) : null;
};

/** One employee's report: every column she filled in. */
function report(row, index, count) {
  const heading = [count > 1 ? `דיווח ${index + 1}` : null, row.name, row.place].filter(Boolean).join(" · ");
  const items = FIELD_LABELS.filter(([key]) => key !== "place" && row[key])
    .flatMap(([key, label]) => [el("dt", {}, label), el("dd", { dir: "auto" }, ...linked(row[key]))]);
  return el("article", { className: "sheet-report" },
    el("h3", { dir: "auto" }, heading),
    items.length ? el("dl", {}, ...items) : el("p", { className: "hint" }, "בדיווח הזה יש רק את שם החברה."));
}

const reports = (count) => (count === 1 ? "דיווח אחד" : `${count} דיווחים`);

/** A badge and the details it opens. */
function part(rows, { className, summary, intro, badgeText, title }) {
  const details = el("details", { className },
    el("summary", {}, summary),
    intro ? el("p", { className: "hint" }, intro) : null,
    ...rows.map((row, index) => report(row, index, rows.length)),
    el("p", { className: "hint" },
      "כל דיווח הוא מה שעובדת אחת כתבה, לפעמים על אתר אחר של החברה או על צוות מסוים. ",
      `${source()}. `,
      openLink("workplaces", "פתיחת הקובץ")));
  const badge = el("button", {
    type: "button",
    className: className.replace("sheet-details", "sheet-badge"),
    title,
    ariaExpanded: "false",
    onclick: () => {
      details.open = !details.open;
      if (details.open) details.scrollIntoView({ behavior: "smooth", block: "nearest" });
    },
  }, badgeText);
  details.addEventListener("toggle", () => badge.setAttribute("aria-expanded", String(details.open)));
  return { badge, details };
}

/** Two parts in one node each, for the two places panel.js puts them. */
const both = (parts, tag, className) => (parts.length > 1 ? el(tag, { className }, ...parts) : parts[0] ?? null);

/**
 * For a card: { badge, details }, both null when neither the company nor the staffing agency is in the sheet.
 * result: from evaluate() (lib/matcher.js): result.sheet = the employer's reports, result.agencySheet =
 * { name, rows } of the staffing agency that posted the job, or null (lib/sheet-match.js). An array works as result.sheet.
 */
export function sheetParts(result) {
  const rows = (Array.isArray(result) ? result : result?.sheet) ?? [];
  const agency = Array.isArray(result) ? null : result?.agencySheet;
  const parts = [];
  if (rows.length) {
    const found = tags(rows);
    parts.push(part(rows, {
      className: "sheet-details",
      summary: `מה כתבו העובדות ברשימת החרדיות (${reports(rows.length)})`,
      intro: agency ? "הדיווחים על החברה שבה המשרה. הדיווחים על חברת כוח האדם שפרסמה אותה מופיעים בנפרד." : "",
      badgeText: `✓ ברשימת החרדיות${found.length ? `: ${found.join(", ")}` : ""}`,
      title: "הצגת כל מה שכתוב בקובץ על החברה",
    }));
  }
  if (agency?.rows.length) {
    parts.push(part(agency.rows, {
      className: "sheet-details agency",
      summary: `מה כתבו העובדות על חברת כוח האדם ${agency.name} (${reports(agency.rows.length)})`,
      intro: `הדיווחים האלה הם על ${agency.name}, חברת כוח האדם שפרסמה את המשרה, ולא על המעסיק. ` +
        (rows.length ? "" : "המעסיק לא ידוע מהמודעה, או שהוא לא ברשימה. ") +
        "מי שמועסקת דרך חברת כוח אדם עובדת בדרך כלל אצל הלקוח, ושם המיקום, הישיבה והסינון יכולים להיות אחרים.",
      badgeText: `על חברת כוח האדם ${agency.name}: ${reports(agency.rows.length)}`,
      title: "הצגת מה שכתוב בקובץ על חברת כוח האדם (לא על המעסיק)",
    }));
  }
  if (result?.terms) parts.push(termsPart(result.terms));
  return { badge: both(parts.map(({ badge }) => badge), "span", "sheet-badges"), details: both(parts.map(({ details }) => details), "div", "sheet-parts") };
}

/** The employment terms at the staffing or IT-services company (lib/terms.js): each report with the sheet's questions. */
function termsPart({ name, rows, sites = [] }) {
  const details = el("details", { className: "sheet-details terms" },
    el("summary", {}, `תנאי ההעסקה ב${name}, מטבלת התנאים (${reports(rows.length)})`),
    ...rows.map((row, index) => el("article", { className: "sheet-report" },
      el("h3", { dir: "auto" }, [rows.length > 1 ? `דיווח ${index + 1}` : null, row.name].filter(Boolean).join(" · ")),
      el("dl", {}, ...row.fields.flatMap(([question, answer]) => [el("dt", {}, question), el("dd", { dir: "auto" }, ...linked(answer))])))),
    el("p", { className: "hint" },
      "כל דיווח הוא מה שעובד או עובדת אחת כתבו, ולפעמים זה תלוי בלקוח שאצלו עובדים. ",
      ...[openLink("terms", "פתיחת הטבלה"), ...sites.map(([label, url]) => el("a", { href: url, target: "_blank", rel: "noreferrer" }, label))]
        .filter(Boolean).flatMap((link, index) => (index ? [" · ", link] : [link]))));
  const badge = el("button", { type: "button", className: "sheet-badge terms", title: "הצגת מה שכתוב בטבלת התנאים על החברה", ariaExpanded: "false",
    onclick: () => { details.open = !details.open; if (details.open) details.scrollIntoView({ behavior: "smooth", block: "nearest" }); } },
  `תנאי העסקה ב${name}`);
  details.addEventListener("toggle", () => badge.setAttribute("aria-expanded", String(details.open)));
  return { badge, details };
}

// ---------- Settings: the links to the two sheets, and updating them ----------

const box = document.getElementById("sheet-copy");

const SHEETS = {
  workplaces: {
    label: "קישור לקובץ מקומות העבודה עם חרדיות",
    what: "רשימת מקומות העבודה עם חרדיות",
    count: () => sheetInUse().rows.length,
    time: () => sheetInUse().time,
    refresh: refreshSheet,
    isOld: sheetIsOld,
  },
  terms: {
    label: "קישור לטבלת תנאי ההעסקה בחברות כוח אדם",
    what: "טבלת תנאי ההעסקה",
    count: () => termsInUse().rows.length,
    time: () => termsInUse().time,
    refresh: refreshTerms,
    isOld: termsIsOld,
  },
};
const statusText = { workplaces: "", terms: "" };

function state(kind) {
  const sheet = SHEETS[kind];
  const count = sheet.count();
  if (!count) return sheetLinks()[kind] ? `${sheet.what}: עוד לא נקראה.` : `${sheet.what}: אין קישור, ולכן היא לא מוצגת בכרטיסים.`;
  const time = sheet.time();
  return `${sheet.what}: ${reports(count)}${time ? `, כפי שנקראה ב-${date(time)}` : ""}.${sheetLinks()[kind] ? " מתעדכנת לבד פעם בשבוע." : ""}`;
}

function sheetRow(kind) {
  const sheet = SHEETS[kind];
  const input = el("input", { type: "url", value: sheetLinks()[kind], placeholder: "https://docs.google.com/spreadsheets/d/...", dir: "ltr" });
  input.setAttribute("aria-label", sheet.label);
  const save = el("button", { type: "button", onclick: () => saveLink(kind, input.value) }, "שמירה");
  const refresh = sheetLinks()[kind] ? el("button", { type: "button", onclick: () => update(kind, false) }, "עדכון מהקובץ") : null;
  return el("div", { className: "sheet-link" },
    el("label", {}, sheet.label, input),
    el("div", { className: "row" }, save, refresh, openLink(kind, "פתיחה")),
    el("p", { className: "hint" }, state(kind)),
    el("p", { role: "status" }, statusText[kind]));
}

function renderBox() {
  if (!box) return;
  box.replaceChildren(
    el("p", { className: "hint" },
      "שתי טבלאות משותפות מוסיפות לכרטיסים מה שעובדות כתבו על החברה. הן לא חלק מהתוסף: מי שקיבלה את הקישורים מדביקה אותם כאן. ",
      "בלי קישור התוסף עובד כרגיל, רק בלי החלקים האלה."),
    sheetRow("workplaces"),
    sheetRow("terms"));
}

const busy = new Set();

const why = (error) => (error instanceof TypeError ? "אין חיבור, או ש-Google לא ענה" : error.message);

function done(kind, { rows, changed }, quiet) {
  statusText[kind] = quiet ? "" : !rows.length ? "הקישור הוסר." : changed ? `עודכן: ${reports(rows.length)}.` : "אין שינוי מאז הפעם הקודמת.";
  renderBox();
  // panel.js renders the cards again with the new rows.
  if (changed) window.dispatchEvent(new Event("sheet-changed"));
}

async function saveLink(kind, link) {
  if (busy.has(kind)) return;
  busy.add(kind);
  statusText[kind] = link.trim() ? "קורא את הקובץ..." : "";
  renderBox();
  try {
    done(kind, await saveSheetLink(kind, link), false);
  } catch (error) {
    statusText[kind] = error.notLink ? error.message : `לא הצלחתי לקרוא את הקובץ (${why(error)}).`;
    renderBox();
  } finally {
    busy.delete(kind);
  }
}

async function update(kind, quiet) {
  if (busy.has(kind)) return;
  busy.add(kind);
  if (!quiet) {
    statusText[kind] = "קורא את הקובץ...";
    renderBox();
  }
  try {
    done(kind, await SHEETS[kind].refresh(), quiet);
  } catch (error) {
    // A quiet weekly update that fails just waits for next time; the copy in use stays.
    statusText[kind] = quiet ? "" : `לא הצלחתי לקרוא את הקובץ (${why(error)}). ממשיכים עם העותק הקיים.`;
    renderBox();
  } finally {
    busy.delete(kind);
  }
}

renderBox();
for (const kind of Object.keys(SHEETS)) if (SHEETS[kind].isOld()) update(kind, true);
