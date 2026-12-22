// The dashboard of applications: every track:<id> the user applied to (or saved), in one table,
// with filters, sorting and export to CSV and to a standalone HTML file. It only reads; status and
// notes are changed in the panel's "מעקב" view, and the page follows every change in storage.
// A job whose job:<id> is gone is shown from the copy that saveTrack keeps in its track.
import { boardOf } from "./lib/boards.js";
import { fitResults, resultsText } from "./lib/fit-results.js";
import { placeLabel, prepareProfile } from "./lib/matcher.js";
import { kindOf } from "./lib/same-job.js";
import { sheetRows } from "./lib/sheet.js";
import { FIELD_LABELS } from "./lib/sheet-csv.js";
import { useStoredSheet } from "./lib/sheet-copy.js";
import { APPLIED_STATUSES, getJobsAndTracks, getResumes, getSettings, saveTrack } from "./lib/store.js";
import { appliedCounts, weekCounts } from "./lib/today.js";
import { weekChart } from "./week-chart.js";

const $ = (id) => document.getElementById(id);

// The same names as in panel.js.
const STATUSES = {
  applied: "הוגשה",
  interview: "בתהליך ראיונות",
  offer: "התקבלה הצעה",
  rejected: "נדחתה",
  saved: "נשמרה",
};

const COLUMNS = [
  { key: "date", label: "תאריך" },
  { key: "title", label: "משרה" },
  { key: "company", label: "חברה" },
  { key: "via", label: "מעסיק או חברת כוח אדם" },
  { key: "source", label: "מקור" },
  { key: "place", label: "מיקום" },
  { key: "status", label: "סטטוס" },
  { key: "note", label: "הערה" },
  { key: "link", label: "קישור" },
  { key: "tender", label: "מכרז", optional: true },
  { key: "ministry", label: "משרד", optional: true },
  { key: "calls", label: "חזרו אליי", optional: true },
  { key: "sheet", label: "ברשימת החרדיות" },
];

let rows = [];
let sort = { key: "date", descending: true };

function el(tag, props = {}, ...children) {
  const { dataset, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  Object.assign(node.dataset, dataset);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== ""));
  return node;
}

const dayText = (time) => (time ? new Date(time).toLocaleDateString("he-IL") : "");
/** yyyy-mm-dd in local time, for CSV and for the date inputs. */
const isoDay = (time) => {
  if (!time) return "";
  const date = new Date(time);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
};

// ---------- Rows ----------

/** One application as the table shows it. */
function rowOf(id, track, live) {
  const job = live ?? track.job;
  if (!job) {
    // An old track whose posting was deleted before copies were kept: only what the track itself knows.
    const url = id.startsWith("page:") ? id.slice(5) : "";
    return finish(id, track, { title: "פרטי המשרה לא נשמרו", company: "", via: "", source: "", place: "", url, closed: true, gov: {}, sheetName: "", unknown: true });
  }
  const facts = job.facts ?? {};
  const gov = facts.gov ?? {};
  const kind = facts.cities ? kindOf({ ...job, facts }) : 0;
  const agency = track.agency || gov.agency || job.postedBy || (kind === 1 ? job.company : "");
  // On a staffing agency's own site the company field is the agency, not the employer.
  const employer = facts.employer || (kind === 1 ? "" : job.company) || "";
  return finish(id, track, {
    title: job.title || "(בלי כותרת)",
    company: employer,
    via: agency ? `חברת כוח אדם: ${agency}` : "המעסיק",
    source: facts.board ? `אתר דרושים: ${facts.board}` : kind === 1 ? "אתר חברת כוח אדם" : "אתר החברה",
    place: facts.cities ? placeLabel({ location: job.location, facts }) : job.location || "",
    url: job.applyUrl || job.url || "",
    // A job the scan never saved (`outsideScan`, e.g. imported from Drushim's history) isn't gone for not being stored.
    closed: Boolean(job.closed) || (!live && !track.outsideScan),
    gov,
    sheetName: employer,
  });
}

function callsOf(calls) {
  if (!calls.length) return { calls: "", callsAt: "", callsText: "" };
  const newest = [...calls].sort((a, b) => b.at - a.at);
  return {
    calls: `${dayText(newest[0].at)}${calls.length > 1 ? ` (${calls.length} פעמים)` : ""}`,
    callsAt: newest[0].at,
    callsText: newest.map(({ at, who, what }) => [dayText(at), who, what].filter(Boolean).join(" · ")).join("\n"),
  };
}

function finish(id, track, row) {
  const sheet = sheetRows(row.sheetName);
  const tags = [
    sheet.some((entry) => entry.veryHybrid) && "היברידי מאוד",
    sheet.some((entry) => entry.separate) && "ישיבה נפרדת",
    sheet.some((entry) => entry.filtered) && "סינון",
  ].filter(Boolean);
  const blocked = boardOf(row.url)?.blocked;
  const ministry = track.ministry || row.gov.ministry || "";
  return {
    id,
    ...row,
    // A government job is at its ministry when no company is named.
    company: row.company || ministry || (row.unknown ? "" : "לא צוין במודעה"),
    url: blocked ? "" : row.url,
    statusKey: track.status,
    status: STATUSES[track.status] ?? track.status,
    time: track.appliedAt ?? track.time,
    updated: track.time,
    date: dayText(track.appliedAt ?? track.time),
    note: track.note ?? "",
    // The calls logged in the panel (calls-panel.js): the last day and how many, every call in its tooltip.
    ...callsOf(track.calls ?? []),
    tender: track.tender || row.gov.tender || "",
    ministry,
    link: blocked ? "חסום בנטפרי" : row.url ? "למשרה" : "",
    inSheet: sheet.length > 0,
    sheet: sheet.length ? `כן${tags.length ? `: ${tags.join(", ")}` : ""}` : "",
    sheetDetails: sheet
      // Every field of the report (one row of the sheet), one per line: place, days, how many Haredi women, salary...
      .map((entry) => FIELD_LABELS.filter(([key]) => entry[key]).map(([key, label]) => `${label}: ${entry[key]}`).join("\n"))
      .filter(Boolean),
  };
}

let backfilled = false;

async function load() {
  // The newest copy of the Haredi workplaces sheet, when the panel has read one from Google.
  const [{ jobs, tracks }, , settings, resumes] = await Promise.all([getJobsAndTracks(), useStoredSheet(), getSettings(), getResumes()]);
  rows = [...tracks]
    .filter(([, track]) => track.status in STATUSES)
    .map(([id, track]) => rowOf(id, track, jobs.get(id)));
  // Tracks saved before copies were kept get their copy and their day of applying now, while the posting is still here.
  if (!backfilled) {
    backfilled = true;
    const old = [...tracks].filter(([id, track]) =>
      track.status in STATUSES && ((!track.job && jobs.has(id)) || (!track.appliedAt && APPLIED_STATUSES.includes(track.status))));
    for (const [id, track] of old) await saveTrack(id, track);
  }
  fillChoices();
  render();
  showFitResults(jobs, tracks, settings, resumes);
}

/** How many she sent in each band of fit to the requirements and how many answered: a check that a higher fit does
 * better, never a change to the fit (lib/fit-results.js). Shown only once a band has enough applications. */
function showFitResults(jobs, tracks, settings, resumes) {
  const box = $("fit-results");
  const applications = [...tracks].filter(([, track]) => APPLIED_STATUSES.includes(track.status)).map(([id, track]) => ({ track, live: jobs.get(id) }));
  const results = resumes.length ? fitResults(applications, prepareProfile(settings, resumes)) : { bands: [] };
  box.hidden = results.bands.length === 0;
  if (box.hidden) return;
  box.title = "בדיקה בלבד: האם במשרות עם התאמה גבוהה יותר חוזרים אלייך יותר. היא לא משנה את אחוז ההתאמה. ההתאמה מחושבת מול קורות החיים של היום. נספרות רק תשובות שסימנת ב׳חזרו אליי׳, ראיון או הצעה, ושתיקה לא נחשבת דחייה.";
  box.replaceChildren(el("b", {}, "לפי אחוז ההתאמה: "), resultsText(results));
}

// ---------- Filters ----------

function fillChoices() {
  const keep = (select, options) => {
    const value = select.value;
    select.replaceChildren(...options.map(([optionValue, label]) => el("option", { value: optionValue }, label)));
    select.value = options.some(([optionValue]) => optionValue === value) ? value : options[0][0];
  };
  const count = (statuses) => rows.filter((row) => statuses.includes(row.statusKey)).length;
  keep($("status"), [
    ["applied-all", `כל ההגשות (${count(APPLIED_STATUSES)})`],
    ["all", `הכול, כולל שמורות (${rows.length})`],
    ...Object.entries(STATUSES).map(([key, label]) => [key, `${label} (${count([key])})`]),
  ]);
  const distinct = (key) => [...new Set(rows.map((row) => row[key]).filter(Boolean))].sort((a, b) => a.localeCompare(b, "he"));
  keep($("company"), [["", "כל החברות"], ...distinct("company").map((name) => [name, name])]);
  keep($("source"), [["", "כל המקורות"], ...distinct("source").map((name) => [name, name])]);
}

function filtered() {
  const status = $("status").value;
  const statuses = status === "applied-all" ? APPLIED_STATUSES : status === "all" ? Object.keys(STATUSES) : [status];
  const company = $("company").value;
  const source = $("source").value;
  const day = (value, end) => {
    if (!value) return null;
    const [year, month, date] = value.split("-").map(Number);
    return new Date(year, month - 1, date + (end ? 1 : 0)).getTime();
  };
  const from = day($("from").value, false);
  const to = day($("to").value, true);
  const words = $("search").value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const searched = ["title", "company", "via", "source", "place", "status", "note", "tender", "ministry", "sheet", "calls", "callsText"];
  return rows.filter((row) => {
    if (!statuses.includes(row.statusKey)) return false;
    if (company && row.company !== company) return false;
    if (source && row.source !== source) return false;
    if (from && row.time < from) return false;
    if (to && row.time >= to) return false;
    if ($("sheet-only").checked && !row.inSheet) return false;
    const text = searched.map((key) => row[key]).join(" ").toLowerCase();
    return words.every((word) => text.includes(word));
  });
}

// ---------- Sorting ----------

const STATUS_ORDER = Object.keys(STATUSES);

function sorted(list) {
  const { key, descending } = sort;
  const value = (row) => (key === "date" ? row.time : key === "calls" ? row.callsAt : key === "status" ? STATUS_ORDER.indexOf(row.statusKey) : row[key] ?? "");
  return [...list].sort((a, b) => {
    const [x, y] = [value(a), value(b)];
    // Empty cells go last whichever way the column is sorted.
    if (x === "" || y === "") return x === y ? 0 : x === "" ? 1 : -1;
    const order = typeof x === "number" ? x - y : x.localeCompare(y, "he");
    return (descending ? -order : order) || b.time - a.time;
  });
}

// ---------- Table ----------

/** Tender and ministry show only when some application has them. */
const columns = () => COLUMNS.filter(({ key, optional }) => !optional || rows.some((row) => row[key]));

function cell(row, key) {
  switch (key) {
    case "date":
      return el("td", { className: "date", title: row.updated !== row.time ? `עודכן ${dayText(row.updated)}` : "" }, row.date);
    case "title":
      return el("td", { className: "title", dir: "auto" }, row.title, row.closed ? el("span", { className: "small" }, "ירדה מהאתר") : null);
    case "status":
      return el("td", {}, el("span", { className: "status", dataset: { status: row.statusKey } }, row.status));
    case "calls":
      return el("td", { className: "note", dir: "auto", title: row.callsText }, row.calls);
    case "note":
      return el("td", { className: "note", dir: "auto" }, row.note);
    case "link":
      return el("td", {}, row.url ? el("a", { href: row.url, target: "_blank", rel: "noreferrer" }, row.link) : row.link);
    case "sheet":
      return el("td", { className: row.inSheet ? "sheet" : "", title: row.sheetDetails.join("\n\n") }, row.sheet);
    default:
      return el("td", { dir: "auto" }, row[key]);
  }
}

function render() {
  const shownColumns = columns();
  $("head").replaceChildren(
    ...shownColumns.map(({ key, label }) => {
      const th = el("th", { scope: "col" },
        el("button", { type: "button", onclick: () => {
          sort = { key, descending: sort.key === key ? !sort.descending : key === "date" };
          render();
        } }, label));
      if (sort.key === key) th.setAttribute("aria-sort", sort.descending ? "descending" : "ascending");
      return th;
    }),
  );
  const list = sorted(filtered());
  $("rows").replaceChildren(...list.map((row) => el("tr", {}, ...shownColumns.map(({ key }) => cell(row, key)))));

  const applied = rows.filter((row) => APPLIED_STATUSES.includes(row.statusKey));
  const counts = Object.entries(STATUSES)
    .map(([key, label]) => [label, rows.filter((row) => row.statusKey === key).length])
    .filter(([, count]) => count);
  // Today and this week count every application, whatever the filters show.
  const appliedTimes = applied.map((row) => ({ status: row.statusKey, appliedAt: row.time }));
  $("week").replaceChildren(weekChart(weekCounts(appliedTimes)));
  $("summary").replaceChildren(
    el("span", {}, el("b", {}, String(applied.length)), " הגשות"),
    el("span", {}, "היום: ", el("b", {}, String(appliedCounts(appliedTimes).today))),
    ...counts.map(([label, count]) => el("span", {}, `${label}: `, el("b", {}, String(count)))),
  );
  $("shown").textContent = rows.length ? `מוצגות ${list.length} מתוך ${rows.length}.` : "";
  $("empty").hidden = list.length > 0;
  $("empty").textContent = rows.length
    ? "אין הגשות שמתאימות לסינון."
    : "עדיין אין הגשות. משרה נכנסת לכאן אחרי \"הגשתי\" או \"שמירה\" בחלונית, או אחרי שליחה אוטומטית.";
  $("table").hidden = list.length === 0;
}

// ---------- Export ----------

function download(name, type, text) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  el("a", { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The value of a cell in a file: the link itself rather than "למשרה", the date as yyyy-mm-dd. */
const fileValue = (row, key) => (key === "date" ? isoDay(row.time) : key === "calls" ? row.callsText.replace(/\n/g, " | ") : key === "link" ? row.url : key === "sheet" ? [row.sheet, ...row.sheetDetails].filter(Boolean).join(" | ").replace(/\n/g, " · ") : row[key] ?? "");

function exportCsv() {
  const shownColumns = columns();
  // A cell starting with = + - @ would be a formula in Excel.
  const quote = (value) => `"${String(value).replace(/^[=+\-@]/, "'$&").replaceAll('"', '""')}"`;
  const lines = [
    shownColumns.map(({ label }) => quote(label)).join(","),
    ...sorted(filtered()).map((row) => shownColumns.map(({ key }) => quote(fileValue(row, key))).join(",")),
  ];
  // The BOM tells Excel that the file is UTF-8, so Hebrew reads right.
  download(`הגשות-${isoDay(Date.now())}.csv`, "text/csv;charset=utf-8", `﻿${lines.join("\r\n")}\r\n`);
}

const escape = (text) => String(text).replace(/[&<>"]/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[char]);

// Search and sorting inside the exported file, which has no extension around it.
const EXPORT_SCRIPT = `
const rows = [...document.querySelectorAll("tbody tr")];
const shown = document.getElementById("shown");
const show = () => {
  const words = document.getElementById("search").value.trim().toLowerCase().split(/\\s+/).filter(Boolean);
  let count = 0;
  for (const row of rows) {
    row.hidden = !words.every((word) => row.textContent.toLowerCase().includes(word));
    if (!row.hidden) count++;
  }
  shown.textContent = "מוצגות " + count + " מתוך " + rows.length + ".";
};
document.getElementById("search").oninput = show;
document.querySelectorAll("th button").forEach((button, index) => {
  button.onclick = () => {
    const th = button.parentElement;
    const descending = th.getAttribute("aria-sort") !== "descending";
    document.querySelectorAll("th").forEach((other) => other.removeAttribute("aria-sort"));
    th.setAttribute("aria-sort", descending ? "descending" : "ascending");
    const value = (row) => row.children[index].dataset.sort ?? row.children[index].textContent.trim();
    rows.sort((a, b) => {
      const [x, y] = [value(a), value(b)];
      if (!x || !y) return x === y ? 0 : x ? -1 : 1;
      const order = x.localeCompare(y, "he", { numeric: true });
      return descending ? -order : order;
    });
    document.querySelector("tbody").append(...rows);
  };
});
show();
`;

async function exportHtml() {
  const css = await (await fetch("dashboard.css")).text();
  const shownColumns = columns();
  const list = sorted(filtered());
  const td = (row, key) => {
    const value = escape(row[key] ?? "");
    switch (key) {
      case "date":
        return `<td class="date" data-sort="${isoDay(row.time)}">${value}</td>`;
      case "title":
        return `<td class="title" dir="auto">${value}${row.closed ? '<span class="small">ירדה מהאתר</span>' : ""}</td>`;
      case "status":
        return `<td data-sort="${STATUS_ORDER.indexOf(row.statusKey)}"><span class="status" data-status="${escape(row.statusKey)}">${value}</span></td>`;
      case "link":
        return `<td>${row.url ? `<a href="${escape(row.url)}" target="_blank" rel="noreferrer">${value}</a>` : value}</td>`;
      case "sheet":
        return `<td class="${row.inSheet ? "sheet" : ""}" title="${escape(row.sheetDetails.join("\n\n"))}">${value}</td>`;
      default:
        return `<td dir="auto"${key === "note" ? ' class="note"' : ""}>${value}</td>`;
    }
  };
  const head = shownColumns
    .map(({ key, label }) => `<th scope="col"${key === sort.key ? ` aria-sort="${sort.descending ? "descending" : "ascending"}"` : ""}><button type="button">${escape(label)}</button></th>`)
    .join("");
  const body = list.map((row) => `<tr>${shownColumns.map(({ key }) => td(row, key)).join("")}</tr>`).join("\n");
  const filters = [
    $("status").selectedOptions[0]?.textContent.replace(/\s*\(\d+\)$/, ""),
    $("company").value,
    $("source").value,
    $("from").value && `מ-${dayText(new Date($("from").value + "T00:00").getTime())}`,
    $("to").value && `עד ${dayText(new Date($("to").value + "T00:00").getTime())}`,
    $("sheet-only").checked && "רק חברות מרשימת החרדיות",
    $("search").value.trim() && `חיפוש: ${$("search").value.trim()}`,
  ].filter(Boolean);
  const page = `<!doctype html>
<html lang="he" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<title>ההגשות שלי, ${escape(dayText(Date.now()))}</title>
<style>
${css}
.filters input { min-width: 260px; }
</style>
</head>
<body>
<header>
<div>
<h1>ההגשות שלי</h1>
<p class="summary">${escape(`${list.length} שורות · יוצא מהתוסף "המשרות שלי" ב-${dayText(Date.now())}${filters.length ? ` · ${filters.join(" · ")}` : ""}`)}</p>
</div>
</header>
<main>
<div class="filters"><label class="grow">חיפוש <input id="search" type="search" dir="auto"></label></div>
<p id="shown" class="hint"></p>
<div class="table-box">
<table>
<thead><tr>${head}</tr></thead>
<tbody>
${body}
</tbody>
</table>
</div>
</main>
<script>${EXPORT_SCRIPT.replaceAll("</", "<\\/")}</script>
</body>
</html>
`;
  download(`הגשות-${isoDay(Date.now())}.html`, "text/html;charset=utf-8", page);
}

// ---------- Wiring ----------

for (const id of ["status", "company", "source", "from", "to", "sheet-only"]) $(id).onchange = render;
$("search").oninput = render;
$("filters").onsubmit = (event) => event.preventDefault();
$("filters").onreset = () => setTimeout(render); // after the form has cleared its fields
$("export-csv").onclick = exportCsv;
$("export-html").onclick = exportHtml;

// The panel saves tracks and the scan saves jobs: show their changes, once for a burst of them.
let reloading = null;
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local" || !Object.keys(changes).some((key) => key === "sheetCopy" || key.startsWith("track:") || key.startsWith("job:"))) return;
  clearTimeout(reloading);
  reloading = setTimeout(load, 300);
});

load();
