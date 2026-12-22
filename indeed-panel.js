// The panel's part in Indeed: while an Indeed page is the open tab, "הוספת כל המשרות שבדף" adds the
// jobs of its search results to the list, as the scan does for the other job boards, and then reads the
// full description of each from the same tab, slowly; the button turns into "עצירה" meanwhile.
// Kept out of panel.js, which other sessions edit in parallel; panel.js only listens to "jobs-changed".
import { FULL_MAX, INDEED_KEY, INDEED_ORIGINS, indeedJobs, isIndeed, mergeIndeed, readIndeedPage } from "./lib/indeed.js";
import { INDEED_STATUS_KEY, readFullInTab } from "./lib/indeed-scan.js";
import { FACTS_VERSION, evaluate, extractFacts, prepareProfile } from "./lib/matcher.js";
import { isInIsrael } from "./lib/places.js";
import { groupJobs } from "./lib/same-job.js";
import { getJobsAndTracks, getResumes, getSettings, removeJobs, saveJobs } from "./lib/store.js";

const $ = (id) => document.getElementById(id);
const MAYBE_RANGE = 20; // as in panel.js
const LABEL = "הוספת כל המשרות שבדף";
let reading = null; // { stop } while full descriptions are read

function say(message, isError = false) {
  const status = $("indeed-status");
  status.textContent = message;
  status.className = isError ? "error" : "hint";
  status.hidden = !message;
}

// ---------- The button, shown only while an Indeed page is the open tab ----------

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, lastFocusedWindow: true });
  return tab;
}

let lastUrl = "";
async function updateButton() {
  const tab = await activeTab();
  const url = tab?.url ?? "";
  // While descriptions are read the button stays, as the way to stop.
  $("indeed-add").hidden = !isIndeed(url) && !reading;
  if (url !== lastUrl && !reading) say("");
  lastUrl = url;
}

chrome.tabs.onActivated.addListener(updateButton);
chrome.tabs.onUpdated.addListener((tabId, change, tab) => (change.url || change.status === "complete") && tab.active && updateButton());
chrome.windows.onFocusChanged.addListener(updateButton);
updateButton();

// ---------- Adding the jobs ----------

/** Reads the open Indeed page. Without access yet, asks Chrome for Indeed only, once. */
async function readTab(tab) {
  const run = () => chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readIndeedPage });
  try {
    return (await run())[0].result;
  } catch {
    if (!(await chrome.permissions.request({ origins: INDEED_ORIGINS }))) return null;
    return (await run())[0].result;
  }
}

async function addJobs() {
  const tab = await activeTab();
  if (!tab || !isIndeed(tab.url ?? "")) return say("צריך לפתוח קודם דף תוצאות חיפוש ב-Indeed.", true);
  $("indeed-add").disabled = true;
  say("קורא את המשרות שבדף...");
  try {
    const page = await readTab(tab).catch(() => null);
    if (!page) return say("אין גישה לדף. צריך לאשר את הגישה ל-Indeed, או ללחוץ על סמל התוסף כשהדף פתוח, ולנסות שוב.", true);
    const found = indeedJobs(page, isInIsrael);
    if (!found.length) {
      return say(page.challenge
        ? "Indeed מבקש אימות בדף. אחרי האימות אפשר ללחוץ שוב."
        : "לא נמצאו משרות בדף. הכפתור עובד בדף תוצאות חיפוש של Indeed, או בדף של משרה אחת.", true);
    }
    const [{ jobs, tracks }, settings, resumes] = await Promise.all([getJobsAndTracks(), getSettings(), getResumes()]);
    const stored = new Map([...jobs].filter(([, job]) => job.companyKey === INDEED_KEY));
    const { save, remove, added } = mergeIndeed(found, stored, tracks, extractFacts);
    await saveJobs(save);
    if (remove.length) await removeJobs(remove);
    for (const job of save) jobs.set(job.id, job);
    for (const id of remove) jobs.delete(id);
    window.dispatchEvent(new Event("jobs-changed"));
    const short = found.map(({ id }) => jobs.get(id)).filter((job) => job?.summaryOnly && !job.closed);
    if (!short.length) return say(summary(found, added, jobs, tracks, settings, resumes));
    $("indeed-add").disabled = false;
    const outcome = await readFull(tab, short.slice(0, FULL_MAX), jobs, () => summary(found, added, jobs, tracks, settings, resumes));
    const left = found.filter(({ id }) => jobs.get(id)?.summaryOnly && !jobs.get(id).closed).length;
    say([summary(found, added, jobs, tracks, settings, resumes), ...fullLines(outcome, left)].join(" "), outcome.reason === "challenge" || outcome.reason === "error");
    window.dispatchEvent(new Event("jobs-changed"));
  } finally {
    $("indeed-add").disabled = false;
  }
}

// ---------- Full descriptions ----------

/**
 * Reads the full descriptions from the open Indeed tab (readFullInTab, shared with the daily scan), with
 * the button as "עצירה" meanwhile. Returns { full, gone, reason }.
 */
async function readFull(tab, short, jobs, base) {
  reading = { stop: false };
  $("indeed-add").textContent = "עצירה";
  const head = base();
  try {
    return await readFullInTab(tab.id, short, {
      stop: () => reading.stop,
      onProgress: (index, total) => say(`${head} מביא את התיאור המלא מ-Indeed: ${index + 1} מתוך ${total}. אפשר לעצור בכפתור.`),
      onSaved: (job) => jobs.set(job.id, job),
    });
  } finally {
    reading = null;
    $("indeed-add").textContent = LABEL;
    updateButton();
  }
}

function fullLines({ full, gone, reason }, left) {
  const lines = [];
  if (full) lines.push(full === 1 ? "הובא התיאור המלא של משרה אחת." : `הובא התיאור המלא של ${full} משרות.`);
  if (gone) lines.push(gone === 1 ? "משרה אחת כבר הוסרה מ-Indeed." : `${gone} משרות כבר הוסרו מ-Indeed.`);
  const rest = left === 1 ? "משרה אחת נשארה" : `${left} משרות נשארו`;
  if (reason === "challenge") lines.push(`Indeed ביקש אימות או חסם את הבקשות, ולכן עצרתי. ${rest} עם תקציר בלבד. אפשר לאשר את האימות בדף ולנסות שוב מאוחר יותר.`);
  else if (reason === "error") lines.push(`לא הצלחתי לקרוא את דף המשרה, ולכן עצרתי. ${rest} עם תקציר בלבד.`);
  else if (reason === "tab") lines.push(`הלשונית של Indeed נסגרה או עברה לאתר אחר, ולכן עצרתי. ${rest} עם תקציר בלבד.`);
  else if (reason === "stopped") lines.push(`עצרת. ${rest} עם תקציר בלבד. לחיצה נוספת בדף הזה ממשיכה.`);
  else if (left) lines.push(`${rest} עם תקציר בלבד. לחיצה נוספת ממשיכה.`);
  return lines;
}

/** "נוספו 12 משרות חדשות מ-Indeed. ...". */
function summary(found, added, jobs, tracks, settings, resumes) {
  const ids = new Set(found.map(({ id }) => id));
  const groups = groupJobs(jobs.values()).filter((group) => group.members.some(({ id }) => ids.has(id)));
  // The same job also on another site: the company's own, another board or an agency.
  const merged = groups.filter((group) => group.members.some((job) => job.facts.board !== "Indeed")).length;
  const again = found.length - added.length;
  const lines = [
    !again
      ? added.length === 1 ? "נוספה משרה חדשה אחת מ-Indeed." : `נוספו ${added.length} משרות חדשות מ-Indeed.`
      : `נקראו ${found.length === 1 ? "משרה אחת" : `${found.length} משרות`} מ-Indeed: ${added.length === 1 ? "אחת חדשה" : `${added.length} חדשות`}, ${again === 1 ? "אחת כבר הייתה" : `${again} כבר היו`} ברשימה.`,
  ];
  if (merged) lines.push(merged === 1 ? 'משרה אחת פורסמה גם באתר אחר, ולכן היא בכרטיס אחד עם "פורסמה גם ב".' : `${merged} משרות פורסמו גם באתר אחר, ולכן כל אחת מהן בכרטיס אחד עם "פורסמה גם ב".`);
  if (resumes.length) {
    const profile = prepareProfile(settings, resumes);
    let strong = 0;
    let maybe = 0;
    for (const group of groups) {
      if (group.primary.closed || group.members.some(({ id }) => tracks.has(id))) continue;
      const result = evaluate(group.primary, profile);
      if (result.hidden) continue;
      if (result.score >= settings.minScore) strong++;
      else if (result.score >= settings.minScore - MAYBE_RANGE) maybe++;
    }
    lines.push(`בחלונית: ${strong} בהתאמות, ${maybe} בשווה הצצה.`);
  }
  return lines.join(" ");
}

$("indeed-add").onclick = () => (reading ? (reading.stop = true) : addJobs());

// The scan doesn't read Indeed, so after an update of the matching rules its jobs get new facts here.
(async () => {
  const { jobs } = await getJobsAndTracks();
  const stale = [...jobs.values()].filter((job) => job.companyKey === INDEED_KEY && job.facts?.version !== FACTS_VERSION);
  if (!stale.length) return;
  await saveJobs(stale.map((job) => ({ ...job, facts: extractFacts(job) })));
  window.dispatchEvent(new Event("jobs-changed"));
})();

// ---------- Under the scan's line: the daily Indeed search when it didn't go well ----------

async function showDailyStatus() {
  const status = (await chrome.storage.local.get(INDEED_STATUS_KEY))[INDEED_STATUS_KEY];
  let line = document.getElementById("indeed-daily");
  if (!status || status.state === "ok") return line?.remove();
  if (!line) {
    line = document.createElement("p");
    line.id = "indeed-daily";
    line.className = "hint error";
    line.dir = "rtl";
    const scanLine = document.getElementById("scan-status");
    (scanLine?.closest(".row") ?? scanLine)?.after(line);
  }
  const when = new Date(status.time).toLocaleString("he-IL", { weekday: "long", hour: "2-digit", minute: "2-digit" });
  if (status.state === "permission") {
    const allow = document.createElement("button");
    allow.type = "button";
    allow.className = "quiet";
    allow.textContent = "אישור גישה ל-Indeed";
    allow.onclick = async () => {
      if (await chrome.permissions.request({ origins: INDEED_ORIGINS })) await chrome.storage.local.remove(INDEED_STATUS_KEY);
    };
    line.replaceChildren("כדי לחפש ב-Indeed פעם ביום, התוסף צריך גישה לאתר של Indeed (רק לקריאה). ", allow);
    return;
  }
  const done = status.found ? ` נקראו ${status.found} משרות${status.full ? `, ול-${status.full} מהן התיאור המלא` : ""}.` : "";
  line.textContent = status.state === "challenge"
    ? `בחיפוש היומי ב-Indeed (${when}) האתר ביקש אימות, ולכן עצרתי וסגרתי את הלשונית בלי לנסות שוב.${done} אנסה שוב מחר.`
    : `החיפוש היומי ב-Indeed (${when}) לא הצליח: הדף לא נטען או שהלשונית נסגרה.${done} אנסה שוב מחר.`;
}
chrome.storage.onChanged.addListener((change) => change[INDEED_STATUS_KEY] && showDailyStatus());
showDailyStatus();
