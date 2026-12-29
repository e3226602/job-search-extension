// The panel's part in filling in application forms: the applicant's details in the settings,
// and the "מילוי הטופס" button with its report. The form is sent only with "שליחה אוטומטית"
// on, when nothing required is left, after a countdown the user can stop.
import { autofill, focusFrame, focusJob, openForm, pressSend, robotState, showRobotCheck } from "./lib/autofill.js";
import { AUTO_LATER_KEY, addLater, showTab, waitingTab } from "./lib/auto-apply.js";
import { appliedBefore, detailsOf, onlyRobotLeft, reasonsNotToSend, statesOf, watchSending } from "./lib/apply-shared.js";
import { fillAlljobs, isAlljobsPage } from "./alljobs-panel.js";
import { fillDrushim, isDrushimPage } from "./drushim-panel.js";
import { answerOpen } from "./form-ai.js";
import { watchSent } from "./sent-watch.js";
import { filteredAddress, jobFromPage } from "./lib/boards.js";
import { evaluate, extractFacts, prepareProfile } from "./lib/matcher.js";
import { readPage } from "./lib/page-reader.js";
import {
  getApplicant, getAutoSend, getJobsAndTracks, getResumes, getSettings, saveApplicant, saveAutoSend, saveJobs, saveTrack,
} from "./lib/store.js";
import { tidy } from "./lib/text.js";

const $ = (id) => document.getElementById(id);
const FIELDS = {
  name: "applicantName", nameEn: "applicantNameEn", phone: "applicantPhone", email: "applicantEmail", city: "applicantCity", link: "applicantLink",
  note: "applicantNote", noteEn: "applicantNoteEn",
};

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== ""));
  return node;
}

// ---------- Details in the settings ----------

async function showApplicant() {
  const applicant = await getApplicant();
  for (const [key, id] of Object.entries(FIELDS)) $(id).value = applicant[key] ?? "";
  $("applicantWorkIsrael").checked = applicant.workIsrael === true;
}

async function storeApplicant() {
  await saveApplicant({
    ...Object.fromEntries(Object.entries(FIELDS).map(([key, id]) => [key, $(id).value.trim()])),
    workIsrael: $("applicantWorkIsrael").checked,
  });
}

// ---------- Which resume to attach ----------

let lastOpened = null; // the "לעמוד ההגשה" link last clicked on a job card

async function renderResumeChoice() {
  const resumes = await getResumes();
  const choice = $("fill-resume");
  const kept = choice.value;
  choice.replaceChildren(
    el("option", { value: "auto" }, "קורות חיים: לפי המשרה"),
    ...resumes.map((resume, index) => el("option", { value: String(index) }, `קורות חיים: ${resume.name}`)),
  );
  choice.value = [...choice.options].some((option) => option.value === kept) ? kept : "auto";
  choice.hidden = resumes.length < 2;
}

const decoded = (url) => {
  try {
    return decodeURI(url).toLowerCase();
  } catch {
    return url.toLowerCase();
  }
};
/** Host and path, without "www.", a closing slash or a closing /apply. */
const pageOf = (url) => {
  try {
    const { hostname, pathname } = new URL(url);
    return decoded(hostname.replace(/^www\./, "") + pathname).replace(/\/(?:apply|application)?\/?$/, "");
  } catch {
    return "";
  }
};

/** The stored job whose page is open: by its id in the address (Greenhouse, Lever, Comeet), or by its address. */
function jobForPage(url, jobs) {
  const page = pageOf(url);
  const address = decoded(url);
  // By id first: on some sites every job has the same page and only "?position=<id>" differs (SolarEdge).
  for (const job of jobs.values()) {
    const [system, ...rest] = job.id.split(":");
    const sourceId = rest.join(":").toLowerCase();
    if (system !== "site" && system !== "page" && sourceId.length >= 6 && address.includes(sourceId)) return job;
  }
  // By address, with the query too when the stored one has one: on AllJobs every job is /Search/UploadSingle.aspx
  // and only "?JobID=" differs, so the path alone would find some other stored job.
  const sameQuery = (link) => {
    try {
      const open = new URL(url).searchParams;
      return [...new URL(link).searchParams].every(([key, value]) => open.get(key) === value);
    } catch {
      return false;
    }
  };
  for (const job of jobs.values()) {
    if ([job.url, job.applyUrl].some((link) => link && pageOf(link) && (page === pageOf(link) || page.startsWith(`${pageOf(link)}/`)) && sameQuery(link))) return job;
  }
  // The job last opened from a card, if the open tab is on the same site.
  if (lastOpened) {
    const job = [...jobs.values()].find(({ applyUrl, url: jobUrl }) => applyUrl === lastOpened || jobUrl === lastOpened);
    try {
      if (job && new URL(lastOpened).hostname === new URL(url).hostname) return job;
    } catch {}
  }
  return null;
}

/**
 * The job of the open page: a stored one (stored: true), or else one read from the page now,
 * as "בדיקת המשרה שבדף הפתוח" reads it. Null when the page can't be read.
 */
async function jobOfTab(tab, jobId = null) {
  const { jobs } = await getJobsAndTracks();
  const job = (jobId && jobs.get(jobId)) || jobForPage(tab.url, jobs);
  if (job) return { job, stored: true };
  try {
    const [{ result: page }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage });
    const read = jobFromPage({ ...page, text: tidy(page.text) });
    read.facts = extractFacts(read);
    return { job: read, stored: false };
  } catch {
    return { job: null, stored: false };
  }
}

/** The resume to attach and why: the one the card recommends, or else the one in the page's language. */
async function pickResume(found) {
  const resumes = await getResumes();
  if (!resumes.length) return null;
  const choice = $("fill-resume").value;
  if (choice !== "auto" && resumes[Number(choice)]) return { resume: resumes[Number(choice)], why: "נבחרו ביד" };
  if (resumes.length === 1) return { resume: resumes[0], why: "" };
  const profile = prepareProfile(await getSettings(), resumes);
  // No job on the page: the version marked "ברירת מחדל" in the settings, else the first.
  if (!found.job) return profile.defaultResume >= 0 ? { resume: resumes[profile.defaultResume], why: "גרסת ברירת המחדל" } : { resume: resumes[0], why: "" };
  const why = found.stored ? `כמו שמומלץ בכרטיס של ${found.job.title}` : "לפי השפה והדרישות שבדף";
  const { resume } = evaluate(found.job, profile);
  return { resume: resumes[resume?.index ?? 0] ?? resumes[0], why };
}

// ---------- Filling ----------

/** How much each frame of the tab looks like an application form. Null without access to the tab. */
async function scanFrames(tabId, details) {
  try {
    return await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: autofill, args: [details, null, false] });
  } catch {
    return null;
  }
}

function showMessage(text, action = null) {
  $("autofill").hidden = false;
  $("fill-report").replaceChildren(el("p", { className: "error" }, text, action));
}

let shownTab = null; // the active tab, known ahead so that access can be asked for right on the click
let allowed = [];

const originOf = (url) => {
  try {
    return /^https?:$/.test(new URL(url).protocol) ? new URL(url).origin : null;
  } catch {
    return null;
  }
};
/** Whether a permission pattern such as "https://*.example.com/*" covers an origin. */
function covers(pattern, origin) {
  if (pattern === "<all_urls>") return true;
  const [scheme, host] = pattern.split(/:\/\/|\//);
  const { protocol, hostname: originHost } = new URL(origin);
  if (scheme !== "*" && `${scheme}:` !== protocol) return false;
  if (host === "*") return true;
  return host.startsWith("*.") ? originHost === host.slice(2) || originHost.endsWith(host.slice(1)) : originHost === host;
}

/** Asks for access to the open tab's site, when it wasn't given yet. Must be called right on a click. */
export function askAccess() {
  const origin = originOf(shownTab?.url);
  // Not for the content filter's own page, shown in place of a blocked site.
  if (!origin || filteredAddress(shownTab.url) || allowed.some((pattern) => covers(pattern, origin))) return null;
  return chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false);
}

/**
 * Fills the form of the open page. `opened`: the tab opened from a job card's main button, with the
 * job's id and, on a page listing many jobs, its title (see openFromCard); with `checked`, the open page
 * of "בדיקת המשרה שבדף הפתוח", which stays on the job's card and is never sent. Returns true when the page
 * was dealt with (filled, or a message that trying again won't change), false when worth another try.
 */
async function fill(opened = null) {
  pendingSend?.stop("מילוי הטופס שוב");
  for (const watch of tickWatches.values()) if (watch.tabId === (opened?.tab ?? shownTab)?.id) watch.stopped = true;
  // Chrome lets an extension ask for access only right after a click, before anything is awaited.
  // A site allowed once (here or through "מעקב") is not asked about again. A card's button asked already.
  const asking = opened ? null : askAccess();
  const autoSend = $("auto-send").checked && !opened?.checked;
  filledNow = null;
  $("autofill").hidden = false;
  $("fill-report").replaceChildren(el("p", { className: "hint" }, opened && !opened.checked ? "פותח את המשרה וממלא את הטופס…" : "ממלא את הטופס…"));
  if (!opened?.checked) $("autofill").scrollIntoView({ block: "nearest" });

  const [tab] = opened ? [opened.tab] : await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !/^https?:/.test(tab.url)) return showMessage("צריך לפתוח קודם את דף ההגשה של המשרה.");
  shownTab = tab;
  // AllJobs: its "הגשת מועמדות" sends the default CV by itself, so the pencil's window is filled instead (alljobs-panel.js).
  if (isAlljobsPage(tab.url)) {
    const found = await jobOfTab(tab, opened?.jobId);
    reportPage = pageKey(tab);
    await fillAlljobs(tab, { found, pick: await pickResume(found), jobId: opened?.jobId });
    return true;
  }
  // דרושים: the site's own window, from the user's account (drushim-panel.js).
  if (isDrushimPage(tab.url)) {
    if (asking) await asking;
    const found = await jobOfTab(tab, opened?.jobId);
    reportPage = pageKey(tab);
    await fillDrushim(tab, { details: detailsOf(await getApplicant(), ""), found, pick: await pickResume(found) });
    return true;
  }
  const applicant = await getApplicant();
  if (!applicant.name && !applicant.email) {
    const go = el("button", { type: "button", className: "quiet", onclick: () => document.querySelector("[data-view=settings]").click() }, "להגדרות");
    showMessage("קודם צריך למלא את הפרטים להגשה בהגדרות. ", go);
    return true;
  }
  const details = detailsOf(applicant, (await getSettings()).years);

  if (asking) await asking;
  // On a page that lists many jobs: open this job there, so only its form is opened and filled.
  if (opened?.find) await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: focusJob, args: [opened.find] }).catch(() => {});
  let frames = await scanFrames(tab.id, details);
  if (!frames) {
    showMessage("אין גישה לדף הזה. צריך לאשר לתוסף גישה לאתר, או ללחוץ על סמל התוסף כשהטופס פתוח, וללחוץ \"מילוי הטופס\".");
    return true;
  }
  const formFrame = (found) => found.filter(({ result }) => result?.score > 0).sort((a, b) => b.result.score - a.result.score)[0];
  let best = formFrame(frames);
  // A page just opened may still be building its form.
  for (let wait = 0; opened && !opened.checked && !best && wait < 5; wait++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    best = formFrame((frames = (await scanFrames(tab.id, details)) ?? []));
  }
  // גלאט ג'ובס: the button "שליחת קורות חיים" sends the resume at once, so it is never pressed.
  if (!best && /(?:^|\.)glatjobs\.co\.il$/.test(new URL(tab.url).hostname)) {
    showMessage("בגלאט ג'ובס הלחיצה על \"שליחת קורות חיים\" שולחת מיד את הקובץ מהחשבון שלך באתר, ולכן התוסף לא לוחץ שם. כשמתאים לך, לחצי בעצמך.");
    return true;
  }
  // The form may wait behind a button such as "Apply for this job"; it can open in a new frame. Also when the
  // form found has no place for a resume: it may be the site's contact form, with the application behind a
  // button (Log-On: "שלח/י קו"ח"). The form opened is taken only when it scores higher. Never on Glat Jobs.
  if (!best || (!best.result.files && !/(?:^|\.)glatjobs\.co\.il$/.test(new URL(tab.url).hostname))) {
    const opened = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: openForm }).catch(() => []);
    for (let wait = 0; wait < 6 && opened.some(({ result }) => result); wait++) {
      await new Promise((resolve) => setTimeout(resolve, 700));
      const next = formFrame((await scanFrames(tab.id, details)) ?? []);
      if (next && (!best || next.result.score > best.result.score)) {
        best = next;
        break;
      }
    }
  }
  if (!best) {
    showMessage("לא נמצא בדף טופס הגשה. אם הטופס נפתח בלחיצה (למשל על Apply או \"הגשת מועמדות\"), צריך לפתוח אותו וללחוץ \"מילוי הטופס\".");
    return false;
  }

  const found = await jobOfTab(tab, opened?.jobId);
  const pick = await pickResume(found);
  const file = pick?.resume.file ?? null;
  if (best.frameId !== 0) await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [0] }, func: focusFrame, args: [best.result.url] }).catch(() => {});
  let report;
  try {
    [{ result: report }] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [best.frameId] }, func: autofill, args: [{ ...details, consent: autoSend }, file, true] });
  } catch (error) {
    // The tab was closed while its form was being filled: nothing is wrong, and there is nothing to try again.
    if (!(await chrome.tabs.get(tab.id).catch(() => null))) {
      showMessage("הלשונית נסגרה באמצע המילוי, ולכן הטופס לא מולא ולא נשלח.");
      return true;
    }
    console.error(error);
    showMessage("המילוי נכשל. אפשר לרענן את הדף ולנסות שוב.");
    return false;
  }
  if (!report) {
    showMessage("הטופס השתנה בזמן המילוי. אפשר לנסות שוב.");
    return false;
  }
  if (pick && !file) report.attachNote = "לקורות החיים האלה לא נשמר הקובץ המקורי. כדי לצרף אותו אוטומטית צריך לטעון אותו שוב בהגדרות";
  let notice = renderReport(report, pick, autoSend);
  // The questions left empty: by rules from the settings, then by Chrome's local AI (form-ai.js). Before sending.
  if (report.open?.length) {
    const status = (text, stop) => notice.replaceChildren(text, " ", el("button", { type: "button", className: "quiet", onclick: stop }, "עצירה"));
    if (await answerOpen({ tab, frameId: best.frameId, report, pick, details, status }) || report.aiNote) notice = renderReport(report, pick, autoSend);
  }
  const state = autoSend ? await sendIfReady({ tab, frameId: best.frameId, report, found, pick, notice }) : "";
  if (state === undefined || state === "") await waitForRobotCheck({ tab, frameId: best.frameId, report, found, pick, notice, list: !opened?.checked, details });
  // Not sent by the extension, or not clear: follows the page, for when she sends it herself (sent-watch.js).
  if (state !== "sent") {
    watchSent({ tabId: tab.id, found, details, askNow: ASK_NOW[state] ?? "" }).catch((error) => console.error(error));
  }
  return true;
}

// Why to ask "שלחת?" after the extension pressed the button and couldn't tell what happened.
const ASK_NOW = {
  gone: "התוסף לחץ על השליחה, והטופס כבר לא בדף, אבל לא הופיעה הודעה שהמועמדות התקבלה.",
  unknown: "התוסף לחץ על השליחה, אבל הטופס עדיין בדף ולא הופיעה הודעת תודה.",
};

// ---------- "אני לא רובוט": hers to tick ----------

const TICK_LIMIT_MS = 60 * 60_000;
const tickWatches = new Map(); // tab id -> { tabId, pressed, stopped }: forms that wait for her tick

const tickText = () => [el("b", {}, "הטופס מוכן. "), $("auto-send").checked
  ? `נשאר רק לסמן "אני לא רובוט" (מסומן בדף במסגרת כתומה). אחרי הסימון הטופס יישלח לבד, עם ספירה של ${SEND_DELAY} שניות שאפשר לעצור.`
  : "נשאר רק לסמן \"אני לא רובוט\" (מסומן בדף במסגרת כתומה) ולשלוח."];

/**
 * Waits for her to tick the robot check, and with "שליחה אוטומטית" on sends the form then, after the usual countdown
 * (her request, 29.12.2026). Only while its tab is the open one. Ends for good when she stops the countdown or
 * presses send herself, so that a form is never sent twice.
 */
async function sendAfterTick({ tab, frameId, found, details }) {
  if (tickWatches.has(tab.id)) tickWatches.get(tab.id).stopped = true;
  const watch = { tabId: tab.id, pressed: false, stopped: false };
  tickWatches.set(tab.id, watch);
  let notice = null;
  // The report is cleared when she moves to another tab: written again when she is back.
  const show = (now, ...content) => {
    if (!notice?.isConnected) {
      notice = $("fill-report").querySelector(".notice") ?? el("p");
      if (!notice.isConnected) $("fill-report").replaceChildren(notice);
      shownTab = now;
      reportPage = pageKey(now);
      $("autofill").hidden = false;
    }
    notice.className = "notice";
    notice.replaceChildren(...content);
  };
  const read = async () => (await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frameId] }, func: robotState }).catch(() => []))[0]?.result;
  const end = Date.now() + TICK_LIMIT_MS;
  let gone = 0;
  try {
    while (Date.now() < end && !watch.stopped) {
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const now = await chrome.tabs.get(tab.id).catch(() => null);
      if (!now) return;
      const [active] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (active?.id !== tab.id || sending || pendingSend) continue;
      const state = await read();
      gone = state?.there ? 0 : gone + 1;
      if (gone >= 3) return;
      if (!state?.there || watch.stopped) continue;
      if (watch.pressed && state.ticked) return; // she is sending it herself
      watch.pressed = false;
      if (!state.ticked || !$("auto-send").checked) {
        show(now, ...tickText());
        continue;
      }
      const before = await appliedBefore(found.job);
      if (before) return show(now, `הטופס לא נשלח אוטומטית: ${before}.`);
      const states = await statesOf(tab.id);
      if (states.find((frame) => frame.frameId === frameId)?.result?.invalid) {
        show(now, "הריבוע סומן, אבל האתר מסמן בטופס שדות שלא מולאו כראוי. אחרי שמתקנים הטופס יישלח לבד.");
        continue;
      }
      show(now, "");
      const label = states.find((frame) => frame.frameId === frameId)?.result?.sendLabel || "שליחה";
      await logSend(found.job, now, "countdown", "after her tick");
      if (!(await countdown(notice, label, "הריבוע סומן."))) {
        await logSend(found.job, now, "stopped", stopWhy);
        if (watch.stopped || watch.pressed) return;
        if (/^מעבר ללשונית/.test(stopWhy)) continue; // back on this tab, it counts again
        return show(now, "השליחה בוטלה. הטופס מולא ולא נשלח.");
      }
      const last = await read();
      if (watch.stopped || watch.pressed) return;
      if (!last?.there || !last.ticked) {
        show(now, "הסימון פג תוקף לפני השליחה. צריך לסמן שוב.");
        continue;
      }
      const outcome = await pressAndWatch({ tab: now, frameId, found, notice, states });
      if (ASK_NOW[outcome]) watchSent({ tabId: tab.id, found, details, askNow: ASK_NOW[outcome] }).catch((error) => console.error(error));
      return;
    }
  } finally {
    if (tickWatches.get(tab.id) === watch) tickWatches.delete(tab.id);
  }
}

// She pressed the form's send button herself (listenForSend in sent-watch.js): the extension doesn't press it too.
chrome.runtime.onMessage.addListener((message, sender) => {
  const watch = message.type === "form-pressed" && tickWatches.get(sender.tab?.id);
  if (!watch) return;
  watch.pressed = true;
  pendingSend?.stop("נשלח ביד");
});

/** Only the robot check is left: brings her to it, and keeps the job in "ממתינות לסימון שלך" (auto-apply-panel.js). */
async function waitForRobotCheck({ tab, frameId, report, found, pick, notice, list, details }) {
  if (!onlyRobotLeft(report, pick) || (await appliedBefore(found.job))) return;
  const formState = (await statesOf(tab.id)).find((frame) => frame.frameId === frameId)?.result;
  if (formState?.invalid) return;
  await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frameId] }, func: showRobotCheck }).catch(() => {});
  notice.className = "notice";
  notice.replaceChildren(...tickText());
  if (list) sendAfterTick({ tab, frameId, found, details }).catch((error) => console.error(error));
  if (!list || !found.job) return;
  const { url = tab.url } = (await chrome.tabs.get(tab.id).catch(() => null)) ?? {};
  await addLater(found.job, "held", "בטופס יש בדיקת \"אני לא רובוט\"", { robot: true, tabId: tab.id, frameId, host: new URL(url).hostname, unstored: !found.stored });
}

/** From the list: goes to the tab where the filled form waits, or opens the job and fills it again. */
export async function openWaiting(entry) {
  const tab = await waitingTab(entry);
  if (!tab) {
    const added = await chrome.tabs.create({ url: entry.url, active: true });
    opened.set(added.id, { jobId: entry.job, find: "", runs: 0, busy: false });
    return;
  }
  await showTab(tab);
  await followWaiting(entry.job, tab.id);
}

/** Filled in the background, so nothing follows it yet: once she sends it, the job is tracked (sent-watch.js). */
async function followWaiting(jobId, tabId) {
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tickWatches.has(tabId)) return; // filled from the panel, and followed since
  const found = await jobOfTab(tab, jobId);
  if (!found.job) return;
  const details = detailsOf(await getApplicant(), (await getSettings()).years);
  watchSent({ tabId, found, details }).catch((error) => console.error(error));
  const { [AUTO_LATER_KEY]: later = [] } = await chrome.storage.local.get(AUTO_LATER_KEY);
  const entry = later.find((one) => one.job === jobId && one.tabId === tabId);
  if (entry?.robot) sendAfterTick({ tab, frameId: entry.frameId ?? 0, found, details }).catch((error) => console.error(error));
}

// The same form, opened by a click on its notification (openNotice in lib/auto-apply.js).
chrome.runtime.onMessage.addListener((message) => {
  if (message.type === "waiting-opened") followWaiting(message.job, message.tabId).catch((error) => console.error(error));
});

// ---------- Sending, with "שליחה אוטומטית" on ----------

const SEND_DELAY = 10; // seconds to look the form over, and to stop the sending
let pendingSend = null; // the countdown on screen, to stop it when the page changes
let stopWhy = ""; // why the last countdown stopped, for sendLog
let sending = false; // while the form is sent its page may change, and the report stays

/** Counts down on screen. Resolves to true when the time is up, false when stopped. */
function countdown(notice, label, why = "לא נשאר שדה חובה ריק.") {
  pendingSend?.stop("ספירה חדשה");
  return new Promise((resolve) => {
    let left = SEND_DELAY;
    const text = el("span");
    const draw = () => (text.textContent = `${why} הטופס יישלח בעוד ${left} שניות (בכפתור "${label}"). `);
    const finish = (go, reason = "") => {
      clearInterval(timer);
      stopWhy = reason;
      pendingSend = null;
      resolve(go);
    };
    const timer = setInterval(() => (--left > 0 ? draw() : finish(true)), 1000);
    pendingSend = { stop: (why) => finish(false, why) };
    draw();
    notice.className = "notice countdown";
    notice.replaceChildren(text, el("button", { type: "button", className: "dont-send", onclick: () => pendingSend?.stop("לחיצה על אל תשלח") }, "אל תשלח"));
    notice.scrollIntoView({ block: "center" }); // the report above it may be long, and there are only seconds to press
  });
}

/**
 * A local diary of every auto-send attempt (`sendLog`, the last 50), so that what happened can be read
 * later from a copy of the storage instead of asking: held back and why, stopped, pressed, the outcome.
 */
async function logSend(job, tab, event, detail = "") {
  let host = "";
  try { host = new URL(tab?.url ?? "").host; } catch {}
  const { sendLog = [] } = await chrome.storage.local.get("sendLog");
  sendLog.push({ time: Date.now(), job: job?.id ?? "", title: job?.title ?? "", host, event, detail: String(detail).slice(0, 500) });
  await chrome.storage.local.set({ sendLog: sendLog.slice(-50) });
}

/** Returns what happened: "sent", "failed", "gone" or "unknown" after pressing, else undefined (nothing was pressed). */
async function sendIfReady({ tab, frameId, report, found, pick, notice }) {
  const reasons = reasonsNotToSend(report, pick);
  const before = await appliedBefore(found.job);
  if (before) reasons.unshift(before);
  // Jobify360: its "הגשת קורות חיים" button only opens a file picker, and the CV goes on through
  // "המשך" to signing up on the site, so nothing there is pressed for her.
  if (/(?:^|\.)jobify360\.co\.il$/.test(new URL(tab.url).hostname)) reasons.unshift("ב-Jobify360 ההגשה עוברת דרך חלון \"המשך\" והרשמה לאתר, ולכן התוסף לא לוחץ שם");
  const states = await statesOf(tab.id);
  const formState = states.find((frame) => frame.frameId === frameId)?.result;
  if (formState?.invalid && !reasons.length) reasons.push("האתר מסמן בטופס שדות שלא מולאו כראוי");
  if (reasons.length) {
    await logSend(found.job, tab, "held", reasons.join("; "));
    notice.className = "notice";
    return void notice.replaceChildren(
      el("b", {}, "הטופס לא נשלח אוטומטית: "),
      el("span", { dir: "auto" }, `${reasons.join("; ")}.`),
      el("br"), "אחרי שמשלימים אפשר לשלוח בעצמך.");
  }
  await logSend(found.job, tab, "countdown", report.send);
  if (!(await countdown(notice, report.send))) {
    await logSend(found.job, tab, "stopped", stopWhy);
    notice.className = "notice";
    return void notice.replaceChildren("השליחה בוטלה. הטופס מולא ולא נשלח.");
  }
  return pressAndWatch({ tab, frameId, found, notice, states });
}

/** Presses "send", watches what the site shows and reports it. Returns the outcome's state, or undefined when nothing was pressed. */
async function pressAndWatch({ tab, frameId, found, notice, states }) {
  sending = true;
  try {
    notice.className = "notice";
    notice.replaceChildren("שולח…");
    const [{ result: pressed } = {}] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frameId] }, func: pressSend }).catch(() => []);
    await logSend(found.job, tab, pressed ? "pressed" : "no-button");
    if (!pressed) return void notice.replaceChildren("כפתור השליחה כבר לא נמצא בדף, והטופס לא נשלח. אפשר למלא שוב.");
    const outcome = await watchSending(tab.id, frameId, states);
    await logSend(found.job, tab, outcome.state, outcome.errors?.join("; ") ?? "");
    await showOutcome(outcome, notice, found);
    return outcome.state;
  } finally {
    sending = false;
    const [now] = await chrome.tabs.query({ active: true, currentWindow: true });
    // The report stays with the page the form led to (a thank-you page).
    if (now?.id === tab.id) reportPage = pageKey(now);
  }
}

async function showOutcome({ state, errors = [] }, notice, { job, stored }) {
  const errorList = errors.length ? el("ul", {}, ...errors.map((line) => el("li", { dir: "auto" }, line))) : "";
  if (state === "failed") {
    notice.className = "error";
    return notice.replaceChildren("האתר לא קיבל את הטופס. הוא לא נשלח. כדאי לתקן לפי ההודעות בדף ולשלוח בעצמך.", errorList);
  }
  if (state !== "sent") {
    notice.className = "notice";
    return notice.replaceChildren(state === "gone"
      ? "הכפתור נלחץ והטופס כבר לא בדף, אבל לא הופיעה הודעה שהמועמדות התקבלה. כדאי לבדוק בדף, ואם נשלח, ללחוץ \"הגשתי\" בכרטיס המשרה."
      : "הכפתור נלחץ, אבל לא ברור אם הטופס נשלח: הטופס עדיין בדף ולא הופיעה הודעת תודה. כדאי לבדוק בדף.", errorList);
  }
  notice.className = "notice sent";
  if (!job) return notice.replaceChildren("הטופס נשלח. התוסף לא הצליח לקרוא את דף המשרה, ולכן היא לא נוספה למעקב.");
  if (!stored) await saveJobs([job]);
  const gov = job.facts?.gov ?? {};
  await saveTrack(job.id, { status: "applied", time: Date.now(), note: "נשלח אוטומטית מהתוסף", agency: gov.agency ?? "", tender: gov.tender ?? "", ministry: gov.ministry ?? "" });
  chrome.runtime.sendMessage({ type: "badge" }).catch(() => {});
  window.dispatchEvent(new CustomEvent("tracks-changed"));
  notice.replaceChildren(el("span", { dir: "auto" }, `הטופס נשלח, והמשרה "${job.title}" נוספה למעקב כמשרה שהגשת אליה.`));
}

function renderReport(report, pick, autoSend) {
  filledNow = { report, pick };
  reportPage = pageKey(shownTab);
  const short = (text) => (text.length > 110 ? `${text.slice(0, 105)}…` : text);
  const list = (title, items) => (items.length ? [el("h3", {}, title), el("ul", {}, ...items.map((item) => el("li", { dir: "auto" }, short(item))))] : []);
  const attached = report.attached
    ? `צורף: ${pick.resume.name}${pick.why ? ` (${pick.why})` : ""}`
    : pick ? `לא צורף קובץ${report.attachNote ? `: ${report.attachNote}` : ""}` : "לא צורף קובץ: אין קורות חיים בהגדרות";
  const notice = el("p", { className: "notice" }, autoSend ? "בודק אם אפשר לשלוח…" : "הטופס לא נשלח. כדאי לעבור עליו ולשלוח בעצמך. אם יופיע באתר אישור, המשרה תסומן \"הוגשה\" לבד, כל עוד החלונית פתוחה.");
  $("fill-report").replaceChildren(
    report.language ? el("p", { className: report.nameFallback ? "remind" : "hint" }, `הטופס ${report.language === "en" ? "באנגלית" : "בעברית"}, ולכן הפרטים מולאו ${report.language === "en" ? "באנגלית" : "בעברית"}.`,
      report.nameFallback ? ` אין בהגדרות שם מלא ${report.language === "en" ? "באנגלית" : "בעברית"}, ולכן נכנס השם ${report.language === "en" ? "בעברית" : "באנגלית"}.` : "") : "",
    ...list("מה מולא", report.filled.map(({ label, value }) => `${label || "שדה"}: ${value}`)),
    el("p", { className: report.attached ? "" : "remind", dir: "auto" }, attached),
    ...list("כבר היה מלא, ולא שונה", report.kept.map(({ label }) => label || "שדה")),
    ...list("כדאי לבדוק", report.toCheck.map(({ label, value, note }) => `${label}: ${value}. ${note}`)),
    ...list("נשאר להשלים", report.empty.map(({ label, required, choice }) => `${label}${required ? " (חובה)" : ""}${choice ? " (סימון)" : ""}`)),
    report.empty.length ? el("p", { className: "hint" }, "השדות האלה מסומנים בדף במסגרת כתומה.") : "",
    report.aiNote ? el("p", { className: "hint" }, report.aiNote) : "",
    notice,
  );
  return notice;
}

function showAutoSend() {
  $("fill-hint").textContent = $("auto-send").checked
    ? `ממלא את הפרטים שבהגדרות ומצרף קורות חיים. אם לא נשאר שדה חובה ריק, הטופס נשלח אחרי ${SEND_DELAY} שניות, ואפשר לבטל עד אז.`
    : "ממלא את הפרטים שבהגדרות ומצרף קורות חיים בטופס ההגשה שבדף הפתוח. הטופס לא נשלח.";
}

// ---------- When a form page is open ----------

const FORM_PAGE = /greenhouse\.io|jobs\.lever\.co|smartrecruiters\.com|comeet\.com?\/jobs|[?&]gh_jid=|\/apply\b|careers?|jobs?\b|משרה|משרות|דרושים|קורות/i;

let filledNow = null; // the report on screen: { report, pick }
let reportPage = null; // the tab and page the report on screen was made for
const pageKey = (tab) => (tab ? `${tab.id} ${pageOf(tab.url ?? "")}` : "");

async function updateBar() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  shownTab = tab;
  allowed = (await chrome.permissions.getAll()).origins ?? [];
  let looksLikeForm = false;
  try {
    looksLikeForm = Boolean(tab?.url && /^https?:/.test(tab.url) && !filteredAddress(tab.url) && FORM_PAGE.test(decoded(tab.url)));
  } catch {}
  // A report belongs to the page it was made on; a form that changes its address while filled in stays the same page.
  if (pageKey(tab) !== reportPage && !sending) {
    // Only the host: a filter's block page carries her filter id in its address.
    let host = "";
    try { host = new URL(tab?.url ?? "").host; } catch {}
    pendingSend?.stop(tab?.id === Number(reportPage?.split(" ")[0]) ? `הדף בלשונית השתנה (${host})` : `מעבר ללשונית אחרת (${host})`);
    reportPage = null;
    $("fill-report").replaceChildren();
  }
  $("autofill").hidden = !looksLikeForm && !reportPage;
}

// ---------- Opening a job from its card, and filling its form at once ----------

// Tabs opened from a card's main button that wait for their page: tab id -> { jobId, find, runs, busy }.
const opened = new Map();
// Pages that are no form: a web search, a post in a Google group.
const NOT_A_FORM = /(?:^|\.)google\.[a-z.]+$/;

/**
 * The card's main button: opens the job in a new tab, and once its page is loaded fills in the
 * form and attaches the resume (fillOpened). Nothing is sent unless "שליחה אוטומטית" is on.
 */
function openFromCard(event) {
  const link = event.target.closest?.("#card a.button.primary");
  if (!link) return;
  lastOpened = link.href;
  if (event.ctrlKey || event.metaKey || event.shiftKey) return; // opened by the browser, in the background
  event.preventDefault();
  let host = "";
  try {
    host = new URL(link.href).hostname;
  } catch {}
  const wanted = !NOT_A_FORM.test(host) && !/(?:^|\.)alljobs\.co\.il$/.test(host);
  // Access to the site, asked for right on the click (Chrome allows asking only then).
  const origin = originOf(link.href);
  const asking = wanted && origin && !allowed.some((pattern) => covers(pattern, origin))
    ? chrome.permissions.request({ origins: [`${origin}/*`] }).catch(() => false)
    : Promise.resolve(true);
  asking.then(async (granted) => {
    if (granted && origin) allowed = [...new Set([...allowed, `${origin}/*`])];
    const tab = await chrome.tabs.create({ url: link.href, active: true });
    if (wanted || /(?:^|\.)alljobs\.co\.il$/.test(host)) opened.set(tab.id, { jobId: link.dataset.jobId ?? null, find: link.dataset.find ?? "", runs: 0, busy: false });
  });
}

/** Fills the form of a tab opened from a card, when its page has loaded. Tried again after the page moves on (Lever's "Apply"). */
async function fillOpened(tab) {
  const wait = opened.get(tab.id);
  if (!wait || wait.busy || !/^https?:/.test(tab.url ?? "")) return;
  if (wait.checked && !sameJobPage(wait.from, tab.url)) return opened.delete(tab.id); // she went on to another page
  wait.busy = true;
  wait.runs++;
  try {
    if (!wait.checked || wait.runs > 1) await new Promise((resolve) => setTimeout(resolve, 1200)); // a checked page is already loaded
    const done = await fill({ tab: (await chrome.tabs.get(tab.id).catch(() => null)) ?? tab, jobId: wait.jobId, find: wait.find, checked: wait.checked });
    wait.told?.(fillSummary());
    if (done || wait.runs >= 3) opened.delete(tab.id);
  } catch (error) {
    console.error(error);
    opened.delete(tab.id);
    wait.told?.("מילוי הטופס נכשל. אפשר לרענן את הדף ולנסות שוב.");
  } finally {
    wait.busy = false;
  }
}

/** Whether an address is still the job that was checked: the same page or its /apply, with the same query. */
function sameJobPage(from, url) {
  if (!from || pageOf(from) !== pageOf(url)) return false;
  const now = new URL(url).searchParams;
  return [...new URL(from).searchParams].every(([key, value]) => now.get(key) === value);
}

/** The report in one line, for the card of a checked page. */
function fillSummary() {
  if (!filledNow) return $("fill-report").querySelector(".error, .notice")?.textContent ?? "";
  const { report, pick } = filledNow;
  const left = report.empty.length;
  return [
    report.filled.length ? `בטופס שבדף מולאו ${report.filled.length} שדות.` : "בטופס שבדף לא היה מה למלא.",
    report.attached ? `צורף: ${pick.resume.name}.` : "לא צורף קובץ קורות חיים.",
    left ? `נשארו ${left} שדות להשלמה, והם מסומנים בדף בכתום.` : "",
    "הטופס לא נשלח.",
  ].filter(Boolean).join(" ");
}

/**
 * Fills the form of a page checked by "בדיקת המשרה שבדף הפתוח" (panel.js), without sending. `told` gets the
 * summary, and again when she opens the job's own /apply page in that tab (Lever's "Apply").
 */
export function fillChecked(tab, jobId, told) {
  opened.set(tab.id, { jobId, find: "", runs: 0, busy: false, checked: true, from: tab.url, told });
  return fillOpened(tab);
}

// ---------- Wiring ----------

for (const id of [...Object.values(FIELDS), "applicantWorkIsrael"]) $(id).addEventListener("change", storeApplicant);
$("settings").addEventListener("submit", storeApplicant);
$("fill-form").onclick = () => fill();
$("fill-form-bottom").onclick = () => fill();
$("auto-send").onchange = async () => {
  if (!$("auto-send").checked) pendingSend?.stop("השליחה האוטומטית כובתה");
  await saveAutoSend($("auto-send").checked);
  showAutoSend();
};
document.addEventListener("click", openFromCard, true);
chrome.tabs.onUpdated.addListener((tabId, change, tab) => change.status === "complete" && tab.active && fillOpened(tab));
chrome.tabs.onActivated.addListener(async ({ tabId }) => {
  if (!opened.has(tabId)) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (tab?.status === "complete") fillOpened(tab);
});
chrome.tabs.onRemoved.addListener((tabId) => opened.delete(tabId));
chrome.tabs.onActivated.addListener(updateBar);
chrome.tabs.onUpdated.addListener((_id, change, tab) => tab.active && change.url !== undefined && updateBar());
chrome.storage.onChanged.addListener(({ resumes }) => resumes && renderResumeChoice());

showApplicant();
getAutoSend().then((on) => {
  $("auto-send").checked = on;
  showAutoSend();
});
renderResumeChoice();
updateBar();
