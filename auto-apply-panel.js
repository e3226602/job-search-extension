// The settings of "הגשה אוטומטית ברקע" (lib/auto-apply.js) and what it did lately. Its own section in the
// settings, placed before "מה לחפש", so panel.html and panel.js stay as they are. Saved on each change.
import { AUTO_APPLY_KEY, AUTO_LATER_KEY, AUTO_LOG_KEY, POPUPS_KEY, SITES, getAutoApply, popupsOn } from "./lib/auto-apply.js";
import { openWaiting } from "./autofill-panel.js";
import { APPLIED_STATUSES, getApplicant, getResumes } from "./lib/store.js";

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== ""));
  return node;
}

const RESULT = { sent: "הוגש", held: "לא נשלח", failed: "האתר לא קיבל", unclear: "לא ברור אם נשלח", error: "לא נשלח", skipped: "כבר הגשת" };
const siteNames = SITES.filter(({ robot, account }) => !robot && !account).map(({ name }) => name).join(", ");

const box = el("input", { type: "checkbox", id: "auto-apply-on" });
// Every Chrome notification of the extension: new jobs on followed sites and applying in the background.
const popups = el("input", { type: "checkbox", id: "popups-on" });
const score = el("input", { type: "number", id: "auto-apply-score", min: 0, max: 100, step: 1, inputMode: "numeric" });
const perDay = el("input", { type: "number", id: "auto-apply-day", min: 1, max: 30, step: 1, inputMode: "numeric" });
const hint = el("p", { className: "hint" });
const warn = el("p", { className: "remind", hidden: true });
const log = el("div", { id: "auto-apply-log" });

const section = el("div", { id: "auto-apply" },
  el("h2", {}, "הגשה אוטומטית ברקע"),
  el("label", { className: "check" }, box, " להגיש לבד למשרות חדשות שמתאימות"),
  hint,
  warn,
  el("label", { htmlFor: score.id }, "אחוז התאמה מינימלי"),
  score,
  el("label", { htmlFor: perDay.id }, "עד כמה הגשות ביום"),
  perDay,
  el("label", { className: "check" }, popups, " להקפיץ הודעות"),
  el("p", { className: "hint" }, "הודעה של Chrome על משרה חדשה באתר שעוקבים אחריו ועל כל הגשה ברקע. בלי הסימון אין הודעות בכלל, ומה שלא הוגש לבד מחכה ברשימה שמתחת לשורת \"היום\"."),
  log,
);

function drawHint(state) {
  hint.textContent = `כל שעה, אחרי החיפוש: משרה שעלתה עכשיו, שבעיני מגייס היא "מתאימה, להגיש כמו שזה" ועם התאמה של ${state.minScore}% ומעלה, באתרים ${siteNames}. ` +
    "משרה שכדאי קודם להתאים אליה את קורות החיים לא נשלחת לבד. " +
    "התוסף פותח אותה בלשונית ברקע, ממלא את הפרטים ומצרף את קורות החיים המומלצים, ושולח רק אם לא נשאר שדה חובה ריק, " +
    "אין \"אני לא רובוט\", ולא הגשת כבר לאותה משרה (גם לא דרך חברה אחרת). " +
    "כשנשאר רק לסמן \"אני לא רובוט\", הטופס נשאר מלא בלשונית והמשרה מחכה ברשימה \"ממתינות לסימון שלך\". " +
    "תיבות סימון שהן חובה (מדיניות פרטיות, \"ידוע לי ש...\", דיוור, העברת פרטים) מסומנות לבד. " +
    `עד ${state.perDay} הגשות ביום. כל הגשה נוספת למעקב ונספרת בשורת "היום". משרות שכבר היו לפני ההפעלה לא נשלחות. ` +
    "משרה מתאימה שלא אפשר היה לשלוח נשארת ברשימה \"מחכות לך\" שמתחת לשורת \"היום\", עם הסיבה, עד שמסמנים אותה במעקב.";
}

async function drawWarning() {
  const [applicant, resumes] = await Promise.all([getApplicant(), getResumes()]);
  const missing = [!(applicant.name && applicant.email) && "שם ואימייל ב\"פרטים להגשה\"", !resumes.length && "קורות חיים"].filter(Boolean);
  warn.hidden = !box.checked || !missing.length;
  warn.textContent = missing.length ? `כדי שזה יעבוד חסרים: ${missing.join(" ו")}.` : "";
}

const time = (ms) => new Date(ms).toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" });

async function drawLog() {
  const { [AUTO_LOG_KEY]: entries = [] } = await chrome.storage.local.get(AUTO_LOG_KEY);
  const last = entries.slice(-8).reverse();
  if (!last.length) return log.replaceChildren();
  log.replaceChildren(
    el("h3", {}, "מה נעשה לאחרונה"),
    el("ul", { className: "plain" }, ...last.map((entry) => el("li", { dir: "auto" },
      el("b", {}, `${RESULT[entry.result] ?? entry.result}: `),
      `${entry.title}${entry.company ? ` (${entry.company})` : ""}, ${time(entry.time)}`,
      entry.detail ? el("span", { className: "hint" }, `. ${entry.detail}`) : ""))),
  );
}

// ---------- Jobs tried and not sent: under the "today" line, until she tracks or removes them ----------

const later = el("details", { id: "apply-later", className: "apply-later", hidden: true });
// Filled forms where only "אני לא רובוט" is left (29.12.2026): their own list, above the other one.
const robot = el("details", { id: "robot-later", className: "apply-later", hidden: true, open: true });
document.getElementById("today-box")?.after(robot, later);

/** Tried and not sent, not tracked in any way yet, and still open. The newest first. */
async function leftToSend() {
  const { [AUTO_LATER_KEY]: entries = [] } = await chrome.storage.local.get(AUTO_LATER_KEY);
  const keys = entries.flatMap(({ job }) => [`track:${job}`, `job:${job}`]);
  const stored = keys.length ? await chrome.storage.local.get(keys) : {};
  return entries.filter(({ job, unstored }) => !stored[`track:${job}`] && (stored[`job:${job}`] ? !stored[`job:${job}`].closed : unstored)).reverse();
}

async function drawLater() {
  const left = await leftToSend();
  drawRobot(left.filter((entry) => entry.robot));
  const waiting = left.filter((entry) => !entry.robot);
  later.hidden = !waiting.length;
  if (!waiting.length) return later.replaceChildren();
  const open = later.open;
  later.replaceChildren(
    el("summary", {}, waiting.length === 1 ? "משרה אחת שהתוסף לא הגיש לבד מחכה לך" : `${waiting.length} משרות שהתוסף לא הגיש לבד מחכות לך`),
    el("ul", { className: "plain" }, ...waiting.map((entry) => el("li", { dir: "auto" },
      el("div", {}, el("b", {}, entry.title), entry.company ? ` (${entry.company})` : ""),
      el("div", { className: "hint" }, `${RESULT[entry.result] ?? entry.result}, ${time(entry.time)}${entry.detail ? `: ${entry.detail}` : ""}`),
      el("div", { className: "later-actions" },
        el("button", { type: "button", onclick: () => chrome.tabs.create({ url: entry.url }) }, "פתיחת המשרה"),
        el("button", { type: "button", onclick: () => removeLater(entry.job) }, "הסרה מהרשימה")),
    ))),
  );
  later.open = open;
}

function drawRobot(waiting) {
  robot.hidden = !waiting.length;
  robot.replaceChildren(
    el("summary", {}, `ממתינות לסימון שלך: ${waiting.length}`),
    el("p", { className: "hint" }, "הטופס מוכן. נשאר לסמן \"אני לא רובוט\". כש\"שליחה אוטומטית\" דלוקה הטופס נשלח אחרי הסימון, ואז עוברים למשרה הבאה."),
    el("ul", { className: "plain" }, ...waiting.map((entry) => el("li", { dir: "auto" },
      el("div", {}, el("b", {}, entry.title), entry.company ? ` (${entry.company})` : ""),
      el("div", { className: "hint" }, time(entry.time)),
      el("div", { className: "later-actions" },
        el("button", { type: "button", className: "primary", onclick: () => goTo(entry) }, "לסימון ולשליחה"),
        el("button", { type: "button", onclick: () => removeLater(entry.job) }, "הסרה מהרשימה")),
    ))),
  );
}

// ---------- On to the next one, after a form of this list was sent (her request, 29.12.2026) ----------

const NEXT_SECONDS = 4;
const visited = new Set(); // opened since the panel was opened: one that couldn't be sent isn't opened again and again
const nextBox = el("div", { id: "robot-next", className: "notice", hidden: true });
robot.before(nextBox);
let stopNext = null;

function goTo(entry) {
  stopNext?.();
  visited.add(entry.job);
  return openWaiting(entry).catch((error) => console.error(error));
}

const activeTab = async () => (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;

/** Shows which job is next, and goes to it unless she stays or has moved to another tab. */
async function goToNext(fromTab) {
  const next = (await leftToSend()).find((entry) => entry.robot && !visited.has(entry.job));
  if (!next || (await activeTab()) !== fromTab) return;
  stopNext?.();
  const timer = setTimeout(async () => {
    stopNext?.();
    if ((await activeTab()) === fromTab) goTo(next);
  }, NEXT_SECONDS * 1000);
  stopNext = () => {
    clearTimeout(timer);
    nextBox.hidden = true;
    stopNext = null;
  };
  nextBox.replaceChildren(`עוד ${NEXT_SECONDS} שניות עוברים למשרה הבאה: `, el("bdi", {}, next.title), " ", el("button", { type: "button", onclick: () => stopNext?.() }, "להישאר כאן"));
  nextBox.hidden = false;
}

const isApplied = (track) => Boolean(track && APPLIED_STATUSES.includes(track.status));

/** A job of the robot list was just marked as applied, while its tab is the open one. */
async function afterApplied(changes) {
  const applied = Object.keys(changes).filter((key) => key.startsWith("track:") && isApplied(changes[key].newValue) && !isApplied(changes[key].oldValue)).map((key) => key.slice(6));
  if (!applied.length) return;
  const { [AUTO_LATER_KEY]: entries = [] } = await chrome.storage.local.get(AUTO_LATER_KEY);
  const tab = await activeTab();
  if (entries.some((entry) => entry.robot && applied.includes(entry.job) && entry.tabId === tab)) await goToNext(tab);
}

async function removeLater(job) {
  const { [AUTO_LATER_KEY]: entries = [] } = await chrome.storage.local.get(AUTO_LATER_KEY);
  await chrome.storage.local.set({ [AUTO_LATER_KEY]: entries.filter((entry) => entry.job !== job) });
}

async function draw() {
  const state = await getAutoApply();
  box.checked = state.on;
  popups.checked = await popupsOn();
  score.value = String(state.minScore);
  perDay.value = String(state.perDay);
  drawHint(state);
  await Promise.all([drawWarning(), drawLog(), drawLater()]);
}

async function save() {
  const old = await getAutoApply();
  const number = (input, fallback, low, high) => {
    const value = Math.round(Number(input.value));
    return input.value !== "" && Number.isFinite(value) ? Math.min(high, Math.max(low, value)) : fallback;
  };
  const state = {
    ...old,
    on: box.checked,
    // Only jobs found from the moment it is turned on.
    since: box.checked && !old.on ? Date.now() : old.since,
    minScore: number(score, old.minScore, 0, 100),
    perDay: number(perDay, old.perDay, 1, 30),
  };
  await chrome.storage.local.set({ [AUTO_APPLY_KEY]: state });
  drawHint(state);
  await drawWarning();
}

for (const input of [box, score, perDay]) input.addEventListener("change", save);
popups.addEventListener("change", () => chrome.storage.local.set({ [POPUPS_KEY]: popups.checked }));
chrome.storage.onChanged.addListener((changes) => {
  afterApplied(changes).catch((error) => console.error(error));
  if (changes[AUTO_LOG_KEY]) drawLog();
  if (changes[AUTO_LATER_KEY] || Object.keys(changes).some((key) => key.startsWith("track:"))) drawLater();
  if (changes[POPUPS_KEY]) popupsOn().then((on) => (popups.checked = on));
  if (changes.applicant || changes.resumes) drawWarning();
});

const before = [...document.querySelectorAll("#settings h2")].find((heading) => heading.textContent.trim() === "מה לחפש");
if (before) before.before(section);
else document.getElementById("settings")?.append(section);
draw();
