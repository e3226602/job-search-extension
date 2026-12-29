// "מילוי הטופס" on an AllJobs job page, with the user signed in (her request, 16.12.2026). AllJobs's own
// "הגשת מועמדות" sends the account's default file by itself, so it is never pressed. Instead the pencil next
// to it opens the site's window, the file the card recommends is chosen there by name (the user uploads
// the extension's resumes to her AllJobs account under the same file names), and the box that passes her details to other
// employers stays unchecked (see lib/alljobs-apply.js). Here she presses "הגש מועמדות" herself
// (only "שליחה לכל המתאימות" presses it for her, applyOnAlljobs in lib/auto-apply.js); when the page
// shows that the CV went through, the job is tracked as applied.
import { alljobsFill, alljobsState } from "./lib/alljobs-apply.js";
import { APPLIED_STATUSES, getJobsAndTracks, jobCopy, saveTrack } from "./lib/store.js";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== "" && child !== false));
  return node;
}

export function isAlljobsPage(url) {
  try {
    return /(?:^|\.)alljobs\.co\.il$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** The AllJobs job number: the page's JobID=…, or else from a job id ("alljobs:123"). */
export function alljobsId(url, jobId = null) {
  try {
    const params = new URL(url).searchParams;
    const fromPage = params.get("JobID") ?? params.get("jobid");
    if (fromPage) return fromPage;
  } catch {}
  return /^alljobs:(\d+)$/.exec(jobId ?? "")?.[1] ?? null;
}

async function run(tabId, func, args = []) {
  try {
    const [{ result } = {}] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func, args });
    return result ?? null;
  } catch {
    return null;
  }
}

let watching = null;

/**
 * Fills the AllJobs window for the job of the page open in `tab`.
 *   found: { job, stored } the job of the page, as autofill-panel.js found it
 *   pick:  { resume, why } the resume the card recommends, or null
 *   jobId: the card's job id, when the tab was opened from a card
 */
export async function fillAlljobs(tab, { found, pick, jobId = null }) {
  watching?.stop();
  const say = (...text) => $("fill-report").replaceChildren(el("p", { className: "error" }, ...text));
  const id = alljobsId(tab.url, jobId ?? (found?.job?.id?.startsWith("alljobs:") ? found.job.id : null));
  if (!id) return say("צריך לפתוח את דף המשרה עצמה ב-AllJobs (עם JobID בכתובת), ואז ללחוץ שוב על \"מילוי הטופס\".");
  if (!pick) return say("בהגדרות של התוסף אין קורות חיים, ולכן אין קובץ לבחור. ב-AllJobs מגישים ביד.");
  const name = (pick.resume.file?.name ?? pick.resume.name ?? "").replace(/\.(pdf|docx?|rtf)$/i, "");
  $("fill-report").replaceChildren(el("p", { className: "hint" }, "פותח את חלון העריכה של AllJobs (העיפרון) ובוחר את קורות החיים…"));

  const result = await run(tab.id, alljobsFill, [id, name]);
  if (!result) return say("אין גישה לדף של AllJobs. צריך לרענן את הדף ולנסות שוב.");
  const messages = {
    applied: ["בדף כתוב שכבר הגשת מועמדות למשרה הזו.", "notice"],
    vip: ["המשרה הזו פתוחה רק למנויי VIP של AllJobs (בתשלום), ולכן אין מה למלא.", "notice"],
    "no-pencil": ["לא נמצא בדף העיפרון שליד \"הגשת מועמדות\". אולי צריך להתחבר ל-AllJobs, או שזו לא משרה שמגישים אליה דרך האתר. לא נלחץ שום כפתור.", "error"],
    "no-window": ["חלון ההגשה של AllJobs לא נפתח. אפשר ללחוץ בדף על העיפרון שליד \"הגשת מועמדות\", ואחר כך שוב על \"מילוי הטופס\".", "error"],
  };
  if (result.state === "no-pencil") {
    const { seen = {} } = result;
    const others = (seen.pencils ?? []).filter((number) => number && number !== seen.jobId);
    const text = seen.guest
      ? "בדף הזה AllJobs מציג את המשרה כמו לאורחים (בלי העיפרון). צריך להתחבר ל-AllJobs, לרענן את הדף וללחוץ שוב על \"מילוי הטופס\"."
      : others.length
        ? `חיפשתי את העיפרון של משרה ${seen.jobId}, ובדף יש עפרונות של משרות אחרות (${others.join(", ")}). כדאי לפתוח את דף המשרה עצמה ולנסות שוב. לא נלחץ שום כפתור.`
        : messages["no-pencil"][0];
    return $("fill-report").replaceChildren(el("p", { className: "error" }, text),
      el("p", { className: "hint", dir: "ltr" }, `job ${seen.jobId ?? "?"} · pencils: ${(seen.pencils ?? []).join(",") || "0"} · send buttons: ${seen.sendButtons ?? "?"} · ${seen.path ?? ""}`));
  }
  if (messages[result.state]) {
    const [text, className] = messages[result.state];
    return $("fill-report").replaceChildren(el("p", { className }, text));
  }

  const parts = [el("h3", {}, "קורות החיים להגשה")];
  if (result.state === "filled") {
    parts.push(el("p", { dir: "auto" }, `נבחר: ${result.chosen}${pick.why ? ` (${pick.why})` : ""}.`));
    if (result.before && result.before !== result.chosen) parts.push(el("p", { className: "hint", dir: "auto" }, `קודם היה בחור: ${result.before}.`));
  } else {
    parts.push(el("p", { className: "remind", dir: "auto" }, result.state === "no-file"
      ? `בחשבון ב-AllJobs אין קובץ בשם "${name}". בוחרים קובץ בחלון בעצמך, או מעלים אותו שם ב"הוספת קובץ חדש" בשם הזה.`
      : `ניסיתי לבחור "${name}", ובחלון מוצג "${result.chosen || "?"}". בודקים ובוחרים בחלון בעצמך.`));
    if (result.files?.length) parts.push(el("ul", {}, ...result.files.map((file) => el("li", { dir: "auto" }, file))));
  }
  parts.push(el("p", { className: "hint" }, result.untickedShare
    ? "התיבה \"אני מאשר/ת שתעבירו את פרטיי… למעסיקים או חברות השמה\" הייתה מסומנת, והתוסף הוריד את הסימון."
    : "התיבה \"אני מאשר/ת שתעבירו את פרטיי… למעסיקים או חברות השמה\" לא מסומנת, והתוסף לא מסמן אותה."));
  const notice = el("p", { className: "notice" },
    "הטופס לא נשלח. בודקים בחלון את הקובץ ואת הפרטים, ולוחצים בעצמך על \"הגש מועמדות\".",
    el("br"), "לא ללחוץ על \"הגשת מועמדות\" שבדף עצמו: הוא שולח את קובץ ברירת המחדל של החשבון.");
  if ($("auto-send")?.checked) notice.append(el("br"), "ב-AllJobs אין שליחה אוטומטית מהחלונית: את \"הגש מועמדות\" לוחצים בעצמך.");
  notice.append(el("br"), "אחרי ההגשה המשרה תיכנס למעקב לבד.");
  parts.push(notice);
  $("fill-report").replaceChildren(...parts);
  watch({ tab, id, found, notice });
}

/** For up to 15 minutes: when the page shows the CV went through, the job is tracked as applied. */
function watch(context) {
  let stopped = false;
  watching = { stop: () => (stopped = true) };
  (async () => {
    for (let round = 0; round < 450 && !stopped; round++) {
      await sleep(2000);
      if (stopped) return;
      const tab = await chrome.tabs.get(context.tab.id).catch(() => null);
      if (!tab || alljobsId(tab.url) !== alljobsId(context.tab.url)) return;
      const state = await run(context.tab.id, alljobsState, [context.id]);
      if (state?.sent) return record(context);
    }
  })();
}

async function record({ id: number, found, notice, tab }) {
  const id = `alljobs:${number}`;
  const say = (text) => notice?.isConnected && (notice.className = "notice sent", notice.replaceChildren(el("span", { dir: "auto" }, text)));
  const { jobs, tracks } = await getJobsAndTracks();
  const old = tracks.get(id);
  if (old && APPLIED_STATUSES.includes(old.status)) return say("המועמדות הוגשה. המשרה כבר הייתה במעקב כמשרה שהגשת אליה.");
  const job = jobs.get(id) ?? (found?.job?.id === id ? found.job : null);
  const title = job?.title ?? found?.job?.title ?? tab.title ?? "";
  await saveTrack(id, {
    status: "applied",
    time: Date.now(),
    note: "הוגש ב-AllJobs",
    // When the scan never saved this job, a copy from the page, so it shows in the dashboard.
    ...(job ? {} : { outsideScan: true, job: jobCopy({ id, title, company: found?.job?.company ?? "", companyKey: "board:alljobs", url: `https://www.alljobs.co.il/Search/UploadSingle.aspx?JobID=${number}`, facts: { board: "AllJobs", cities: [] } }) }),
  });
  chrome.runtime.sendMessage({ type: "badge" }).catch(() => {});
  window.dispatchEvent(new CustomEvent("tracks-changed"));
  say(`המועמדות הוגשה, והמשרה "${title}" נוספה למעקב כמשרה שהגשת אליה.`);
}
