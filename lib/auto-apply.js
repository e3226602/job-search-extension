// "הגשה אוטומטית ברקע" (her decision, 16.12.2026): after each scan, a job that has just appeared and matches
// well is applied to without her opening it. The form is opened in a tab of her Chrome (not active), filled
// with the details and the recommended resume as "מילוי הטופס" does, and sent only when nothing stands in the
// way: the same checks as the panel's "שליחה אוטומטית" (lib/apply-shared.js), plus these limits:
//   - off until she turns it on; only jobs the scan found after that (state.since), never older ones;
//   - only a job new in this scan, from a source that had jobs before (a source just added brings its whole
//     list at once, and none of it is new); a posting date, when the site gives one, of the last POSTED_DAYS;
//   - a fit of at least state.minScore with the answer "מתאימה" (lib/recruiter.js), not hidden by the settings; no job she tracks or skipped, and
//     none she applied to in another place (appliedBefore);
//   - only on the sites in SITES, where filling and sending were checked; a job from elsewhere is applied
//     to through the same job on one of them (same-job.js), or not at all;
//   - at most state.perDay sent a day, each job tried once (held or not), one at a time.
// "שליחה לכל המתאימות" (bulkApply, her request, 29.12.2026; bulk-apply-panel.js): the same for the jobs already
// saved, on her click and only those she left ticked in the list; no daily limit, and any posting date.
// Each attempt is kept in AUTO_LOG_KEY and brings a notification. A sent form puts the job in tracking.
// A tab is closed when done, except when it is unclear whether the form was sent, or when only "אני לא רובוט"
// is left (at most ROBOT_TABS such tabs): then it stays for her, filled.
import { autofill, focusFrame, openForm, pressSend, showRobotCheck } from "./autofill.js";
import { appliedAmong, appliedBefore, detailsOf, groupsById, onlyRobotLeft, reasonsNotToSend, statesOf, watchSending } from "./apply-shared.js";
import { alljobsFill, alljobsState, alljobsSubmit } from "./alljobs-apply.js";
import { evaluate, prepareProfile } from "./matcher.js";
import { groupJobs } from "./same-job.js";
import { getApplicant, getJobsAndTracks, getResumes, getSettings, saveTrack } from "./store.js";

// { on, since, minScore, perDay }: her choices, from the settings (auto-apply-panel.js).
export const AUTO_APPLY_KEY = "autoApply";
export const AUTO_APPLY_DEFAULTS = { on: false, since: 0, minScore: 75, perDay: 5 };
// [{ time, job, title, company, host, score, result, detail }]: the last 100 attempts.
// result: sent | held | failed | unclear | error | skipped (applied to in another place)
export const AUTO_LOG_KEY = "autoApplyLog";
// `bulk`: sent by her click on "שליחה לכל המתאימות", not counted in the background's daily limit.
// Job ids tried once already, sent or not: never tried again.
const TRIED_KEY = "autoApplyTried";
// [{ time, job, title, company, url, result, detail }]: jobs tried and not sent, kept for her to apply to
// herself (her request, 16.12.2026). The panel shows those not tracked yet; "הסרה" deletes one.
// With `robot` (29.12.2026): the form is filled and only "אני לא רובוט" is left; `tabId` is the tab it waits in, if any.
export const AUTO_LATER_KEY = "autoApplyLater";
// false: no Chrome notifications at all, new jobs or applying (her request, 16.12.2026). Missing = on.
export const POPUPS_KEY = "popups";
export const popupsOn = async () => (await chrome.storage.local.get(POPUPS_KEY))[POPUPS_KEY] !== false;

// { running, at, done, total, sent, robot, other, title, stopped }: the last "שליחה לכל המתאימות".
export const BULK_KEY = "bulkApply";
// true: she pressed "עצירה"; the job being sent is finished, and no other is started.
export const BULK_STOP_KEY = "bulkApplyStop";

/** The sites where a form is filled and sent in the background.
 * `robot`: always asks "אני לא רובוט"; `account`: sent through her account on the site. Both only on her click. */
export const SITES = [
  { name: "אלעד מערכות", host: /^careers\.eladsoft\.com$/ },
  { name: "Comeet", host: /^www\.comeet\.com?$/ },
  { name: "נס טכנולוגיות", host: /^www\.ness-tech\.co\.il$/ },
  // One form for all its jobs: "שם או מספר תפקיד" gets the job's title (jobName in lib/autofill.js).
  { name: "HMS", host: /^hms\.co\.il$/ },
  // The form waits behind "שלח/י קו"ח"; its newsletter and WhatsApp boxes are unticked (lib/autofill.js).
  { name: "לוג-און", host: /^b\.log-on\.com$/ },
  { name: "מטריקס", host: /^www\.matrix\.co\.il$/, robot: true },
  { name: "AllJobs", host: /^www\.alljobs\.co\.il$/, account: true },
];
// "איך הגעת אלינו?" (her answer, 16.12.2026). Every job here was found on the company's own site.
const HEARD = "אתר החברה";
const POSTED_DAYS = 2; // a site's date is often a day only, without the hour
const LOAD_TIMEOUT_MS = 45_000;
const ROBOT_TABS = 5; // filled forms left open at once; the rest are filled again when she opens them
const MAX_TROUBLE = 3; // in a bulk run, a site that refused this many forms in a row (or left it unclear) is left
const MAX_TRIES_PER_SCAN = 10; // held ones included, so that one scan doesn't open many tabs

const store = chrome.storage.local;
const hostOf = (url) => {
  try {
    return new URL(url).hostname;
  } catch {
    return "";
  }
};
const siteOf = (url) => SITES.find(({ host }) => host.test(hostOf(url))) ?? null;
const quietSite = (url) => {
  const site = siteOf(url);
  return site && !site.robot && !site.account ? site : null;
};
const pageOf = (job) => job.applyUrl || job.url || "";
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const startOfToday = () => new Date(new Date().setHours(0, 0, 0, 0)).getTime();

export async function getAutoApply() {
  return { ...AUTO_APPLY_DEFAULTS, ...((await store.get(AUTO_APPLY_KEY))[AUTO_APPLY_KEY] ?? {}) };
}

async function addLog(entry) {
  const { [AUTO_LOG_KEY]: log = [] } = await store.get(AUTO_LOG_KEY);
  log.push({ time: Date.now(), ...entry, detail: String(entry.detail ?? "").slice(0, 500) });
  await store.set({ [AUTO_LOG_KEY]: log.slice(-100) });
}

/** The tab where a job's filled form still waits, or null: closed, unloaded by Chrome, or moved to another site. */
export async function waitingTab(entry) {
  const tab = entry.tabId ? await chrome.tabs.get(entry.tabId).catch(() => null) : null;
  return tab && !tab.discarded && hostOf(tab.url ?? "") === entry.host ? tab : null;
}

async function robotTabs() {
  const { [AUTO_LATER_KEY]: later = [] } = await store.get(AUTO_LATER_KEY);
  return (await Promise.all(later.filter(({ robot }) => robot).map(waitingTab))).filter(Boolean).length;
}

/** `extra`: { robot, tabId, frameId, host, unstored } for a form where only "אני לא רובוט" is left. */
export async function addLater(job, result, detail, extra = {}) {
  const { [AUTO_LATER_KEY]: later = [] } = await store.get(AUTO_LATER_KEY);
  const entry = { time: Date.now(), job: job.id, title: job.title, company: job.company ?? "", url: pageOf(job), result, detail: String(detail ?? "").slice(0, 500), ...extra };
  await store.set({ [AUTO_LATER_KEY]: [...later.filter((old) => old.job !== job.id), entry].slice(-200) });
}

/** How many forms were sent by the hourly check since midnight. */
export async function sentToday() {
  const { [AUTO_LOG_KEY]: log = [] } = await store.get(AUTO_LOG_KEY);
  const midnight = startOfToday();
  return log.filter(({ time, result, bulk }) => result === "sent" && !bulk && time >= midnight).length;
}

/**
 * The jobs of this scan to apply to, best first, each with the job to apply through: itself when it is on
 * one of SITES, else the same job on one of them. `fresh`: the jobs the scan has just found.
 */
export function chooseJobs(fresh, { jobs, tracks }, profile, state, tried, now = Date.now()) {
  const groups = groupJobs([...jobs.values()].filter((job) => !job.closed));
  const groupOf = new Map(groups.flatMap((group) => group.members.map((member) => [member.id, group])));
  const chosen = [];
  const taken = new Set();
  for (const job of fresh) {
    if (job.closed || !(job.foundAt >= state.since) || tried.has(job.id)) continue;
    if (job.postedAt && now - job.postedAt > POSTED_DAYS * 86_400_000) continue;
    const { hidden, score, screen } = evaluate(job, profile);
    // Only "מתאימה, להגיש כמו שזה" (lib/recruiter.js): a job that needs the resume rewritten first is hers to apply to.
    if (hidden || score < state.minScore || (screen && screen.verdict !== "yes")) continue;
    const members = groupOf.get(job.id)?.members ?? [job];
    if (members.some(({ id }) => tracks.has(id))) continue;
    const target = quietSite(pageOf(job)) ? job : members.find((member) => !member.closed && quietSite(pageOf(member)));
    if (!target || taken.has(target.id) || tried.has(target.id)) continue;
    taken.add(target.id);
    chosen.push({ job: target, found: job, score });
  }
  return chosen.sort((a, b) => b.score - a.score);
}

/**
 * Every saved job that matches as in chooseJobs and wasn't tried, tracked or applied to, once for each group of the
 * same job, best first. `send`: [{ job, found, score, robot }] on SITES; `byHand`: [{ job, score }] on other sites.
 */
export function chooseAll({ jobs, tracks }, profile, state, tried) {
  // With the closed ones: an application to a job since taken down counts too, as in appliedBefore.
  const groups = groupJobs(jobs.values());
  const groupOf = groupsById(groups);
  const send = [];
  const byHand = [];
  for (const group of groups) {
    if (group.members.some(({ id }) => tracks.has(id) || tried.has(id))) continue;
    const members = group.members.filter((job) => !job.closed);
    const good = members
      .map((job) => ({ job, ...evaluate(job, profile) }))
      .filter(({ hidden, score, screen }) => !hidden && score >= state.minScore && (!screen || screen.verdict === "yes"))
      .sort((a, b) => b.score - a.score);
    if (!good.length) continue;
    const { job: found, score } = good[0];
    const open = [...good.map(({ job }) => job), ...members];
    const target = open.find((job) => quietSite(pageOf(job))) ?? open.find((job) => siteOf(pageOf(job))?.account) ?? open.find((job) => siteOf(pageOf(job)));
    if (appliedAmong(target ?? found, jobs, tracks, groupOf)) continue;
    if (target) send.push({ job: target, found, score, robot: Boolean(siteOf(pageOf(target)).robot) });
    else byHand.push({ job: found, score });
  }
  const best = (a, b) => b.score - a.score;
  return { send: send.sort(best), byHand: byHand.sort(best) };
}

/** What "שליחה לכל המתאימות" would do now: chooseAll on the saved jobs, or { missing } when details are missing. */
export async function bulkPlan() {
  const [settings, resumes, applicant, data, state, { [TRIED_KEY]: tried = [] }] =
    await Promise.all([getSettings(), getResumes(), getApplicant(), getJobsAndTracks(), getAutoApply(), store.get(TRIED_KEY)]);
  if (!resumes.length || !(applicant.name && applicant.email)) return { missing: true, send: [], byHand: [] };
  return { ...chooseAll(data, prepareProfile(settings, resumes), state, new Set(tried)), minScore: state.minScore };
}

/** Resolves true when the tab has loaded a page (not its blank start), false after LOAD_TIMEOUT_MS or when closed. */
function loaded(tabId) {
  return new Promise((resolve) => {
    const done = (value) => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(update);
      chrome.tabs.onRemoved.removeListener(close);
      resolve(value);
    };
    const update = (id, change, tab) => id === tabId && change.status === "complete" && !/^about:/.test(tab?.url ?? "") && done(true);
    const close = (id) => id === tabId && done(false);
    const timer = setTimeout(() => done(false), LOAD_TIMEOUT_MS);
    chrome.tabs.onUpdated.addListener(update);
    chrome.tabs.onRemoved.addListener(close);
  });
}

const scanFrames = (tabId, details) => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: autofill, args: [details, null, false] }).catch(() => []);
const formFrame = (frames) => frames.filter(({ result }) => result?.score > 0).sort((a, b) => b.result.score - a.result.score)[0];

const ALLJOBS_WAIT_S = 45; // the site itself waits about 8 seconds, with "בטל", before it sends

/**
 * Applies on AllJobs with her account there: the pencil's window, the recommended file chosen by its name, and
 * "הגש מועמדות". The page's own "הגשת מועמדות" is never pressed: it sends the account's default file.
 * `stopSite`: she isn't signed in, or the site checks the browser, so its other jobs are left untried.
 */
async function applyOnAlljobs(tabId, job, resume) {
  const run = async (func, args = []) => (await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func, args }).catch(() => []))[0]?.result ?? null;
  const number = new URL(pageOf(job)).searchParams.get("JobID");
  if (!number) return { result: "error", detail: "אין מספר משרה בכתובת" };
  const file = (resume.file?.name ?? resume.name).replace(/\.(pdf|docx?|rtf)$/i, "");
  const filled = await run(alljobsFill, [number, file]);
  if (!filled) return { result: "error", detail: "אין גישה לדף של AllJobs" };
  if (filled.state === "applied") return { result: "skipped", detail: "ב-AllJobs כתוב שכבר הגשת למשרה הזו" };
  if (filled.state === "no-pencil" && (filled.seen?.guest || !filled.seen?.path?.includes(number))) return { result: "error", detail: "צריך להתחבר ל-AllJobs בדפדפן, ואז ללחוץ שוב על השליחה", stopSite: true };
  if (filled.state !== "filled") {
    const detail = {
      vip: "המשרה פתוחה רק למנויי VIP של AllJobs",
      "no-file": `בחשבון ב-AllJobs אין קובץ בשם "${file}"`,
      "not-chosen": `לא הצלחתי לבחור ב-AllJobs את הקובץ "${file}"`,
    }[filled.state] ?? "חלון ההגשה של AllJobs לא נפתח";
    return { result: "held", detail };
  }
  if (!(await run(alljobsSubmit))) return { result: "held", detail: "כפתור \"הגש מועמדות\" לא נמצא בחלון של AllJobs" };
  for (let second = 0; second < ALLJOBS_WAIT_S; second++) {
    await sleep(1000);
    if ((await run(alljobsState, [number]))?.sent) return { result: "sent", detail: `נשלח הקובץ ${filled.chosen}` };
  }
  return { result: "unclear", detail: "נלחץ \"הגש מועמדות\", אבל AllJobs לא הראה שקורות החיים הועברו", keepTab: true };
}

/**
 * Fills the form of one job in a background tab and sends it when nothing stands in the way.
 * Returns { result, detail, keepTab }. With `send` false the form is only filled.
 */
async function applyInTab(tabId, job, details, resume, send = true) {
  const load = loaded(tabId);
  await chrome.tabs.update(tabId, { url: pageOf(job) });
  if (!(await load)) return { result: "error", detail: "הדף לא נטען" };
  const current = await chrome.tabs.get(tabId).catch(() => null);
  // Moved to another site: a content filter's block page, a sign-in.
  const account = siteOf(pageOf(job))?.account;
  if (!siteOf(current?.url ?? "")) return { result: "error", detail: `הדף עבר לאתר אחר (${hostOf(current?.url ?? "")})`, stopSite: account };
  await sleep(1500);
  if (account) return send ? applyOnAlljobs(tabId, job, resume) : { result: "held", detail: "" };

  let best = formFrame(await scanFrames(tabId, details));
  for (let wait = 0; !best && wait < 5; wait++) {
    await sleep(1000);
    best = formFrame(await scanFrames(tabId, details));
  }
  // The form may wait behind a button ("Apply for this job"), or the one found may be a contact form.
  if (!best || !best.result.files) {
    const opened = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: openForm }).catch(() => []);
    for (let wait = 0; wait < 6 && opened.some(({ result }) => result); wait++) {
      await sleep(700);
      const next = formFrame(await scanFrames(tabId, details));
      if (next && (!best || next.result.score > best.result.score)) {
        best = next;
        break;
      }
    }
  }
  if (!best) return { result: "held", detail: "לא נמצא בדף טופס הגשה" };
  if (best.frameId !== 0) await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func: focusFrame, args: [best.result.url] }).catch(() => {});

  let report;
  try {
    [{ result: report }] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [best.frameId] }, func: autofill, args: [{ ...details, consent: true, jobName: job.title, heard: HEARD }, resume.file ?? null, true] });
  } catch (error) {
    return { result: "error", detail: `המילוי נכשל: ${error.message}` };
  }
  if (!report) return { result: "error", detail: "הטופס השתנה בזמן המילוי" };
  const reasons = reasonsNotToSend(report, { resume });
  if (!resume.file) reasons.unshift("לקורות החיים האלה לא נשמר הקובץ המקורי");
  const states = await statesOf(tabId);
  const onlyRobot = onlyRobotLeft(report, { resume }) && reasons.length === 1;
  if (states.find((frame) => frame.frameId === best.frameId)?.result?.invalid && (!reasons.length || onlyRobot)) reasons.push("האתר מסמן בטופס שדות שלא מולאו כראוי");
  if (onlyRobot && reasons.length === 1) {
    await chrome.scripting.executeScript({ target: { tabId, frameIds: [best.frameId] }, func: showRobotCheck }).catch(() => {});
    const keepTab = (await robotTabs()) < ROBOT_TABS;
    // Chrome unloading the tab to save memory would empty the form.
    if (keepTab) await chrome.tabs.update(tabId, { autoDiscardable: false }).catch(() => {});
    const { url = "" } = (await chrome.tabs.get(tabId).catch(() => null)) ?? {};
    return { result: "held", detail: reasons[0], keepTab, robot: { robot: true, tabId: keepTab ? tabId : null, frameId: best.frameId, host: hostOf(url) } };
  }
  if (reasons.length || !send) return { result: "held", detail: reasons.join("; ") };

  const [{ result: pressed } = {}] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [best.frameId] }, func: pressSend }).catch(() => []);
  if (!pressed) return { result: "held", detail: "כפתור השליחה כבר לא נמצא בדף" };
  const outcome = await watchSending(tabId, best.frameId, states);
  if (outcome.state === "sent") return { result: "sent", detail: report.agreed?.length ? `סומנו תיבות חובה: ${report.agreed.join("; ")}` : "" };
  if (outcome.state === "failed") return { result: "failed", detail: outcome.errors.join("; "), keepTab: true };
  return {
    result: "unclear",
    detail: outcome.state === "gone" ? "הכפתור נלחץ והטופס כבר לא בדף, אבל לא הופיעה הודעה שהמועמדות התקבלה" : "הכפתור נלחץ, אבל הטופס עדיין בדף ולא הופיעה הודעת תודה",
    keepTab: true,
  };
}

const NOTE = "נשלח אוטומטית ברקע";

async function notify(job, result, detail, tabId) {
  if (!(await popupsOn())) return;
  const where = job.company ? ` (${job.company})` : "";
  const text = {
    sent: ["הוגשו קורות חיים", `${job.title}${where}. המשרה נוספה למעקב.`],
    robot: ["נשאר רק לסמן \"אני לא רובוט\"", `${job.title}${where}: הטופס מוכן. לחיצה כאן פותחת אותו.`],
    held: ["משרה מתאימה חדשה, לא הוגשה לבד", `${job.title}${where}: ${detail}`],
    failed: ["האתר לא קיבל את הטופס", `${job.title}${where}: ${detail || "כדאי לבדוק בלשונית שנשארה פתוחה"}`],
    unclear: ["לא ברור אם ההגשה נשלחה", `${job.title}${where}. הלשונית נשארה פתוחה, כדאי לבדוק בה.`],
    error: ["משרה מתאימה חדשה, לא הוגשה לבד", `${job.title}${where}: ${detail}`],
  }[result];
  // What a click opens (openNotice): the filled form, the tab left open, or the job's page.
  const id = result === "robot" ? `robot|${job.id}` : tabId ? `tab|${tabId}|${pageOf(job)}` : `new|${pageOf(job)}`;
  await chrome.notifications.create(id, { type: "basic", iconUrl: "icons/128.png", title: text[0], message: text[1].slice(0, 300), contextMessage: "הגשה אוטומטית ברקע" }).catch(() => {});
}

/** Brings a tab to the front, with its window (also when that is minimized or behind other programs). */
export async function showTab(tab) {
  await chrome.tabs.update(tab.id, { active: true });
  await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
}

async function openPage(url) {
  // tabs.create fails when Chrome runs with no window open.
  const tab = await chrome.tabs.create({ url, active: true }).catch(async () => (await chrome.windows.create({ url, focused: true })).tabs[0]);
  await showTab(tab);
  return tab;
}

/** A click on a notification. A waiting form that is gone (tab closed, Chrome restarted) is filled again, never sent. */
export async function openNotice(id) {
  const [kind, ...rest] = id.split("|");
  if (kind === "new") return void (await openPage(rest.join("|")));
  if (kind === "tab") {
    const tab = await chrome.tabs.get(Number(rest[0])).catch(() => null);
    return void (await (tab ? showTab(tab) : openPage(rest.slice(1).join("|"))));
  }
  if (kind !== "robot") return;
  const jobId = rest.join("|");
  const { [AUTO_LATER_KEY]: later = [] } = await store.get(AUTO_LATER_KEY);
  const entry = later.find(({ job }) => job === jobId);
  const { jobs, tracks } = await getJobsAndTracks();
  const job = jobs.get(jobId);
  const url = entry?.url || (job && pageOf(job));
  if (!url) return;
  let tab = entry && (await waitingTab(entry));
  if (tab) await showTab(tab);
  else {
    tab = await openPage(url);
    if (!job || !entry || tracks.has(jobId)) return;
    const [resumes, applicant, settings] = await Promise.all([getResumes(), getApplicant(), getSettings()]);
    if (!resumes.length) return;
    const resume = resumes[evaluate(job, prepareProfile(settings, resumes)).resume?.index ?? 0] ?? resumes[0];
    const outcome = await applyInTab(tab.id, job, detailsOf(applicant, settings.years), resume, false);
    if (!outcome.robot) return;
    await chrome.tabs.update(tab.id, { autoDiscardable: false }).catch(() => {});
    await addLater(job, "held", outcome.detail, { ...outcome.robot, tabId: tab.id });
  }
  // An open panel follows the tab, to track the job once she sends the form.
  chrome.runtime.sendMessage({ type: "waiting-opened", job: jobId, tabId: tab.id }).catch(() => {});
}

// One run at a time: the hourly check waits for "שליחה לכל המתאימות" and the other way round.
let last = Promise.resolve();
const inTurn = (run) => (last = last.then(run, run));

/**
 * Applies to the chosen jobs one after another. `mayGoOn(sent)` is asked before each. With `bulk` there is no
 * notification for each job, and `onStep(outcomes, job)` is called before each one and at the end.
 */
async function applyToAll(chosen, { settings, profile, resumes, applicant, tried, mayGoOn, bulk = false, onStep = null }) {
  const details = detailsOf(applicant, settings.years);
  const outcomes = [];
  const trouble = {}; // host: forms in a row it refused, or that ended unclear
  let tab = null;
  let sent = 0;
  try {
    for (const { job, found, score } of chosen) {
      if (!(await mayGoOn(sent))) break;
      await onStep?.(outcomes, job);
      const host = hostOf(pageOf(job));
      // Something is wrong with this site today: its other jobs stay untried.
      if (bulk && trouble[host] >= MAX_TROUBLE) {
        outcomes.push("left");
        continue;
      }
      if (Object.keys(await store.get([`track:${job.id}`, `track:${found.id}`])).length) {
        outcomes.push("skipped");
        continue;
      }
      tried.add(job.id).add(found.id);
      await store.set({ [TRIED_KEY]: [...tried].slice(-2000) });
      const resume = resumes[evaluate(job, profile).resume?.index ?? 0] ?? resumes[0];
      const entry = { job: job.id, title: job.title, company: job.company ?? "", host, score, resume: resume.name, ...(bulk ? { bulk } : {}) };
      // Applied to already in another place (the same checks as the job card): no tab, no notification.
      const before = await appliedBefore(job);
      if (before) {
        await addLog({ ...entry, result: "skipped", detail: before });
        outcomes.push("skipped");
        continue;
      }
      let outcome;
      try {
        tab ??= await chrome.tabs.create({ url: "about:blank", active: false });
        outcome = await applyInTab(tab.id, job, details, resume);
      } catch (error) {
        console.warn("auto-apply", job.id, error);
        outcome = { result: "error", detail: error.message };
      }
      const result = outcome.robot ? "robot" : outcome.result;
      outcomes.push(result);
      trouble[host] = outcome.stopSite ? MAX_TROUBLE : /^(?:failed|unclear)$/.test(result) ? (trouble[host] ?? 0) + 1 : 0;
      // Nothing was filled there: the job may be tried again, after she signs in.
      if (outcome.stopSite) {
        tried.delete(job.id);
        tried.delete(found.id);
        await store.set({ [TRIED_KEY]: [...tried].slice(-2000) });
      }
      await addLog({ ...entry, result: outcome.result, detail: outcome.detail });
      if (outcome.result === "sent") {
        sent++;
        const gov = job.facts?.gov ?? {};
        await saveTrack(job.id, { status: "applied", time: Date.now(), note: NOTE, agency: gov.agency ?? "", tender: gov.tender ?? "", ministry: gov.ministry ?? "" });
      } else if (outcome.result !== "skipped") await addLater(job, outcome.result, outcome.detail, outcome.robot);
      if (!bulk) await notify(job, result, outcome.detail, outcome.keepTab ? tab?.id : null);
      // A tab where it is unclear what happened stays for her; the next job gets a new one.
      if (outcome.keepTab) tab = null;
      else if (tab) await chrome.tabs.update(tab.id, { url: "about:blank" }).catch(() => (tab = null));
    }
  } finally {
    if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
  }
  await onStep?.(outcomes, null);
  return sent;
}

/**
 * Called by the scan with the jobs it has just found (from sources that had jobs before).
 * Returns how many forms were sent.
 */
export async function autoApply(fresh, settings) {
  if (!fresh.length || !(await getAutoApply()).on) return 0;
  return inTurn(async () => {
    const state = await getAutoApply();
    const [resumes, applicant, data] = await Promise.all([getResumes(), getApplicant(), getJobsAndTracks()]);
    if (!resumes.length || !(applicant.name && applicant.email)) return 0;
    const profile = prepareProfile(settings, resumes);
    const { [TRIED_KEY]: triedList = [] } = await store.get(TRIED_KEY);
    const tried = new Set(triedList);
    const chosen = chooseJobs(fresh, data, profile, state, tried).slice(0, MAX_TRIES_PER_SCAN);
    if (!chosen.length) return 0;
    const left = state.perDay - (await sentToday());
    // Asked again for each job: she may have turned it off in the meantime.
    const mayGoOn = async (sent) => sent < left && (await getAutoApply()).on;
    return applyToAll(chosen, { settings, profile, resumes, applicant, tried, mayGoOn });
  });
}

let bulkRunning = false;

/** "שליחה לכל המתאימות": applies to the jobs she left ticked (`ids`), as far as they still match. */
export async function bulkApply(ids) {
  if (bulkRunning || !ids?.length) return;
  bulkRunning = true;
  // Chrome stops an idle worker after 30 seconds; calling any API resets that clock.
  const keepAlive = setInterval(chrome.runtime.getPlatformInfo, 20_000);
  let progress = { running: true, done: 0, total: ids.length, sent: 0, robot: 0, other: 0, title: "" };
  const save = (change) => store.set({ [BULK_KEY]: (progress = { ...progress, ...change, at: Date.now() }) });
  try {
    await store.set({ [BULK_STOP_KEY]: false });
    await save({});
    await inTurn(async () => {
      const [settings, resumes, applicant, data, state, { [TRIED_KEY]: triedList = [] }] =
        await Promise.all([getSettings(), getResumes(), getApplicant(), getJobsAndTracks(), getAutoApply(), store.get(TRIED_KEY)]);
      if (!resumes.length || !(applicant.name && applicant.email)) return;
      const profile = prepareProfile(settings, resumes);
      const tried = new Set(triedList);
      const wanted = new Set(ids);
      const chosen = chooseAll(data, profile, state, tried).send.filter(({ job }) => wanted.has(job.id));
      await save({ total: chosen.length });
      const mayGoOn = async () => (await store.get(BULK_STOP_KEY))[BULK_STOP_KEY] !== true;
      const onStep = (outcomes, job) => {
        const count = (result) => outcomes.filter((outcome) => outcome === result).length;
        return save({ done: outcomes.length, sent: count("sent"), robot: count("robot"), other: outcomes.length - count("sent") - count("robot"), title: job?.title ?? "" });
      };
      await applyToAll(chosen, { settings, profile, resumes, applicant, tried, mayGoOn, bulk: true, onStep });
    });
  } finally {
    clearInterval(keepAlive);
    bulkRunning = false;
    await save({ running: false, title: "", stopped: progress.done < progress.total });
  }
}
