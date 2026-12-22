// "מילוי הטופס" on a job page of דרושים (drushim.co.il): the site's own application window, which
// needs the user's account (see lib/drushim-apply.js). The panel shows the resumes in the account
// and when they were added, offers to upload the extension's newest file (Hebrew or English, by the
// job's language), fills "כמה מילים למעסיק", lists the "ידוע לי ש..." sentences for the user to
// check herself, and keeps "שליחה למשרות נוספות" unchecked. It never presses "הגשת מועמדות":
// when the user sends and Drushim shows its success window, the job is tracked as applied.
import { drushimFill, drushimOpen, drushimState, drushimUpload } from "./lib/drushim-apply.js";
import { APPLIED_STATUSES, getJobsAndTracks, jobCopy, saveTrack } from "./lib/store.js";
import { languageOf } from "./lib/text.js";

const $ = (id) => document.getElementById(id);
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== "" && child !== false));
  return node;
}

export function isDrushimPage(url) {
  try {
    return /(?:^|\.)drushim\.co\.il$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

/** Runs one of the page functions in the tab's top frame. Null without access. */
async function run(tabId, func, args = []) {
  try {
    const [{ result } = {}] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [0] }, func, args });
    return result ?? null;
  } catch {
    return null;
  }
}

/** "נוסף בתאריך 15/12/2026 10:30" (as Drushim writes it) as a time, or null. */
export function drushimDate(text) {
  const match = (text ?? "").match(/(\d{1,2})\/(\d{1,2})\/(\d{2,4})(?:\D+(\d{1,2}):(\d{2}))?/);
  if (match) {
    const [, day, month, year, hour = 0, minute = 0] = match;
    const full = Number(year) < 100 ? 2000 + Number(year) : Number(year);
    const date = new Date(full, Number(month) - 1, Number(day), Number(hour), Number(minute));
    return Number.isNaN(date.getTime()) ? null : date.getTime();
  }
  const iso = Date.parse(text ?? "");
  return Number.isNaN(iso) ? null : iso;
}

const dayText = (time) => new Date(time).toLocaleDateString("he-IL");
const stem = (name) => (name ?? "").replace(/\.\w{2,5}$/, "").replace(/\s+/g, " ").trim().toLowerCase();

let watching = null; // the watch for Drushim's success window after the user sends

/**
 * Fills the application window of the Drushim job page open in `tab`.
 *   details: what goes into forms (detailsOf in autofill-panel.js); only `note` is used here
 *   found:   { job, stored } the job of the page, as autofill-panel.js found it
 *   pick:    { resume, why } the resume the card recommends (by the job's language), or null
 */
export async function fillDrushim(tab, { details, found, pick }) {
  watching?.stop();
  const say = (text, className = "error") => $("fill-report").replaceChildren(el("p", { className }, text));
  let state = await run(tab.id, drushimState);
  if (!state) return say("אין גישה לדף של דרושים. צריך לאשר לתוסף גישה לאתר ולנסות שוב.");
  if (!state.open && !state.login && !state.success) {
    const pressed = await run(tab.id, drushimOpen);
    if (pressed?.startsWith("external:")) {
      return say(`את המשרה הזו מגישים באתר החברה. לוחצים בדף על "${pressed.slice(9)}", ובאתר שנפתח לוחצים שוב על "מילוי הטופס".`, "notice");
    }
    if (!pressed) return say("לא נמצא בדף כפתור \"הגשה\" של דרושים. צריך לפתוח את דף המשרה עצמה (drushim.co.il/job/…) ולנסות שוב.");
    for (let wait = 0; wait < 25 && !(state?.open || state?.login); wait++) {
      await sleep(400);
      state = await run(tab.id, drushimState);
    }
  }
  if (state?.success) return say("בדף מוצגת הודעה שהמועמדות הוגשה. אין מה למלא.", "notice");
  if (state?.login) {
    return say("דרושים מבקש להתחבר לחשבון. מתחברים בחלון שנפתח בדף (התוסף לא שומר סיסמה ולא פותח חשבון), ואחר כך לוחצים שוב על \"מילוי הטופס\".", "notice");
  }
  if (!state?.open) return say("חלון ההגשה של דרושים לא נפתח. אפשר ללחוץ בדף על \"הגשה\", ואחר כך שוב על \"מילוי הטופס\".");

  // The resumes arrive a moment after the window opens.
  for (let wait = 0; wait < 12 && (state.loading || state.cvsBusy || (!state.cvs.length && !state.noCvApply)); wait++) {
    await sleep(250);
    state = (await run(tab.id, drushimState)) ?? state;
  }
  const filled = (await run(tab.id, drushimFill, [details.note ?? ""])) ?? { letter: "missing", consent: "missing" };
  state = (await run(tab.id, drushimState)) ?? state;
  const context = { tab, found, pick, filled, code: state.code };
  render(state, context);
  watch(context);
}

const LETTER = {
  filled: "מולא מההגדרות (\"כמה מילים למעסיק\").",
  kept: "כבר היה כתוב שם משהו, ולא שונה.",
  none: "לא מולא: אין בהגדרות \"כמה מילים למעסיק\".",
  missing: "לא נמצא בחלון שדה \"כמה מילים למעסיק\".",
};

function render(state, context, uploadNote = null) {
  const { filled } = context;
  const parts = [el("h3", {}, "קורות החיים בחשבון בדרושים")];
  if (state.noCvApply) parts.push(el("p", { className: "hint" }, "במשרה הזו אפשר להגיש בלי קורות חיים, ולכן דרושים לא מציג קבצים."));
  else if (!state.cvs.length) parts.push(el("p", { className: "remind" }, "אין קורות חיים בחשבון."));
  else {
    parts.push(el("ul", {}, ...state.cvs.map((cv) => el("li", { dir: "auto" }, cv.title, cv.added ? ` · ${cv.added}` : "", cv.selected ? el("b", {}, " · נבחר להגשה") : ""))));
    if (!state.cvs.some((cv) => cv.selected)) parts.push(el("p", { className: "remind" }, "עוד לא נבחר קובץ להגשה. בוחרים בחלון של דרושים, או מעלים את הקובץ שבתוסף."));
  }
  parts.push(...resumePart(state, context));
  if (uploadNote) parts.push(el("p", { className: uploadNote.ok ? "" : "remind", dir: "auto" }, uploadNote.text));

  parts.push(el("h3", {}, "כמה מילים למעסיק"), el("p", {}, LETTER[filled.letter] ?? LETTER.missing));

  if (state.questions.length) {
    parts.push(
      el("h3", {}, "דרישות חובה: לסמן בעצמך"),
      el("ul", {}, ...state.questions.map((question) => el("li", { dir: "auto" }, `${question.checked ? "✓" : "☐"} ${question.text}`))),
      el("p", { className: "hint" }, "התוסף לא מסמן אותן: כל משפט כזה הוא הצהרה שלך למעסיק. כל עוד אחד מהם לא מסומן, דרושים לא מאפשר להגיש."),
    );
  }
  if (state.consent) {
    parts.push(el("p", { className: "hint" }, filled.consent === "unchecked"
      ? "התיבה \"שליחת קורות חיים ... למשרות מתאימות נוספות\" הייתה מסומנת, והתוסף הוריד את הסימון."
      : state.consent.checked
        ? "שימי לב: התיבה \"שליחת קורות חיים ... למשרות מתאימות נוספות\" מסומנת."
        : "התיבה \"שליחת קורות חיים ... למשרות מתאימות נוספות\" לא מסומנת, והתוסף לא מסמן אותה."));
  }

  const notice = el("p", { className: state.error ? "error" : "notice" });
  if (state.error) notice.append(el("span", { dir: "auto" }, `דרושים: ${state.error}`));
  else {
    const missing = [
      state.questions.some((question) => !question.checked) && "מסמנים את דרישות החובה",
      !state.noCvApply && !state.cvs.some((cv) => cv.selected) && "בוחרים קורות חיים",
    ].filter(Boolean);
    const button = state.submit?.text || "הגשת מועמדות";
    notice.append(missing.length
      ? `הטופס לא נשלח. הכפתור "${button}" יהיה פעיל אחרי ש${missing.join(" ו")}, ואז לוחצים עליו בעצמך.`
      : `הטופס לא נשלח. כשהכול נראה נכון, לוחצים בדף על "${button}".`);
    if ($("auto-send")?.checked) notice.append(el("br"), "בדרושים אין שליחה אוטומטית: את קורות החיים ואת דרישות החובה בוחרים בעצמך.");
    notice.append(el("br"), "אחרי ההגשה המשרה תיכנס למעקב לבד.");
  }
  parts.push(notice);
  context.notice = notice;
  $("fill-report").replaceChildren(...parts);
}

/** The extension's own resume for this job, and the button that uploads it to the account. */
function resumePart(state, context) {
  if (state.noCvApply) return [];
  const { pick } = context;
  if (!pick) return [el("p", { className: "hint" }, "בהגדרות של התוסף אין קורות חיים, ולכן אין קובץ להעלות מכאן.")];
  const { resume, why } = pick;
  const fileName = resume.file?.name ?? resume.name;
  const language = languageOf(resume.text ?? "") === "he" ? "בעברית" : "באנגלית";
  const fileTime = resume.file?.modified ?? resume.loadedAt ?? null;
  const parts = [
    el("h3", {}, "הקובץ העדכני מהתוסף"),
    el("p", { dir: "auto" }, `${fileName} (${language}${why ? `, ${why}` : ""})${fileTime ? `, עודכן ב-${dayText(fileTime)}` : ""}`),
  ];
  const same = state.cvs.find((cv) => stem(cv.title) === stem(fileName));
  const times = state.cvs.map((cv) => drushimDate(cv.added)).filter(Boolean);
  if (same) {
    const sameTime = drushimDate(same.added);
    parts.push(el("p", { className: "hint", dir: "auto" }, `בחשבון כבר יש קובץ באותו שם${same.added ? ` (${same.added})` : ""}.${fileTime && sameTime && fileTime > sameTime ? " הקובץ שבתוסף חדש ממנו." : ""}`));
  } else if (fileTime && times.length && times.every((time) => time < fileTime)) {
    parts.push(el("p", { className: "remind" }, "כל קורות החיים שבחשבון ישנים מהקובץ שבתוסף."));
  }
  if (!resume.file) parts.push(el("p", { className: "hint" }, "לקובץ הזה לא נשמר המקור. כדי להעלות אותו צריך לטעון אותו שוב בהגדרות."));
  else if (state.cvLimit) parts.push(el("p", { className: "remind", dir: "auto" }, `${state.cvLimit} כדי להעלות את הקובץ, מוחקים קודם קובץ ישן בחלון של דרושים.`));
  else if (state.canUpload) {
    const button = el("button", { type: "button", className: "quiet" }, "להעלות לחשבון בדרושים ולבחור בו");
    button.onclick = () => upload(context, button);
    parts.push(el("p", {}, button), el("p", { className: "hint" }, "ההעלאה שומרת את הקובץ בחשבון שלך בדרושים (עד 4 קבצים), ודרושים בוחר בו להגשה הזו. שום דבר לא נשלח למעסיק."));
  }
  return parts;
}

async function upload(context, button) {
  const { tab, pick } = context;
  button.disabled = true;
  button.textContent = "מעלה…";
  const before = await run(tab.id, drushimState);
  if (!before?.open) return render(before ?? { cvs: [], questions: [] }, context, { text: "חלון ההגשה כבר לא פתוח. אפשר ללחוץ שוב על \"מילוי הטופס\"." });
  if (!(await run(tab.id, drushimUpload, [pick.resume.file]))) return render(before, context, { text: "לא נמצא בחלון מקום להעלות קובץ." });
  const wanted = stem(pick.resume.file.name);
  const chosen = (state) => state.cvs.find((cv) => cv.selected);
  let state = before;
  let done = false;
  for (let wait = 0; wait < 60 && !done; wait++) {
    await sleep(500);
    state = (await run(tab.id, drushimState)) ?? state;
    done = !state.open || Boolean(state.uploadError) || state.cvs.length > before.cvs.length ||
      (stem(chosen(state)?.title) === wanted && chosen(state) !== chosen(before) && stem(chosen(before)?.title) !== wanted);
  }
  const note = state.uploadError
    ? { text: `דרושים לא קיבל את הקובץ: ${state.uploadError}` }
    : stem(chosen(state)?.title) === wanted && done
      ? { ok: true, text: `הקובץ הועלה לחשבון ונבחר להגשה: ${chosen(state).title}.` }
      : { text: "לא ברור אם הקובץ הועלה. כדאי לבדוק ברשימה שבחלון של דרושים." };
  render(state, context, note);
}

/**
 * After filling, watches the page for up to 15 minutes: when the user sends and Drushim shows its
 * success window (or says she applied already), the job is tracked as applied.
 */
function watch(context) {
  let stopped = false;
  watching = { stop: () => (stopped = true) };
  (async () => {
    for (let round = 0; round < 450 && !stopped; round++) {
      await sleep(2000);
      if (stopped) return;
      const state = await run(context.tab.id, drushimState);
      if (!state || state.code !== context.code) return;
      const already = /כבר הגשת/.test(state.error ?? "");
      if (state.success || already) {
        await record(state, context, already);
        return;
      }
    }
  })();
}

async function record(state, { found, notice }, already) {
  const id = `drushim:${state.code}`;
  const { jobs, tracks } = await getJobsAndTracks();
  const old = tracks.get(id);
  const say = (text) => notice?.isConnected && (notice.className = "notice sent", notice.replaceChildren(el("span", { dir: "auto" }, text)));
  if (old && APPLIED_STATUSES.includes(old.status)) return say("המועמדות הוגשה. המשרה כבר הייתה במעקב כמשרה שהגשת אליה.");
  const job = jobs.get(id) ?? (found?.job?.id === id ? found.job : null);
  const gov = job?.facts?.gov ?? {};
  await saveTrack(id, {
    status: "applied",
    time: Date.now(),
    note: already ? "דרושים: כבר הגשת מועמדות למשרה הזו" : "הוגש בדרושים",
    agency: gov.agency ?? "", tender: gov.tender ?? "", ministry: gov.ministry ?? "",
    // When the scan never saved this job, a copy from the page, so it shows in the dashboard.
    ...(job ? {} : { outsideScan: true, job: jobCopy({ id, title: state.title || state.jobTitle, company: state.company, companyKey: "board:drushim", url: state.url.split("?")[0], facts: { board: "דרושים", cities: [] } }) }),
  });
  chrome.runtime.sendMessage({ type: "badge" }).catch(() => {});
  window.dispatchEvent(new CustomEvent("tracks-changed"));
  say(`המועמדות הוגשה, והמשרה "${state.title || state.jobTitle}" נוספה למעקב כמשרה שהגשת אליה.`);
}
