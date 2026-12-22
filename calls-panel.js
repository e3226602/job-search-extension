// "מעקב" when a company calls: search the applications by company, see the job's requirements,
// and log each time the company got back to her (who called, what was said). Kept apart from
// panel.js, which several sessions edit; panel.js calls trackMatches and callParts.
// The log is `track.calls` [{ at, who, what }], kept by saveTrack (lib/store.js).

import { namedCompany, sameCompany } from "./lib/boards.js";
import { requirementsOf } from "./lib/requirements.js";
import { requirementsInHebrew } from "./ai-panel.js";
import { saveTrack } from "./lib/store.js";

function el(tag, props = {}, ...children) {
  const { dataset, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  Object.assign(node.dataset, dataset);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false && child !== ""));
  return node;
}
const button = (label, onclick, className = "") => el("button", { type: "button", className, onclick }, label);

export const dateText = (time) => new Date(time).toLocaleDateString("he-IL", { day: "numeric", month: "numeric", year: "numeric" });
const isoDay = (time) => {
  const day = new Date(time);
  return `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
};

/** Every name an application goes by: the company, the employer behind a board, the staffing agency, the ministry. */
const namesOf = (job, track) =>
  [job.company, job.postedBy, job.facts?.employer, job.facts?.gov?.agency, job.facts?.gov?.ministry, track.agency, track.ministry].filter(Boolean);

/**
 * Whether an application fits what she typed: every word appears in it (title, names, note, tender, the
 * calls), or the whole text is the same company under another name ("מטריקס" / "Matrix", "אמדוקס" / "Amdocs").
 */
export function trackMatches({ job, track }, query) {
  const text = query.trim().toLowerCase();
  if (!text) return true;
  const names = namesOf(job, track);
  // A Hebrew or English name the extension knows, written as a posting would ("חברת אמדוקס" → Amdocs).
  const known = namedCompany(`חברת ${query.trim()}`);
  if (names.some((name) => sameCompany(text, name) || (known && sameCompany(known, name)))) return true;
  const all = [
    ...names, job.title, job.facts?.board, track.note, track.tender, job.facts?.gov?.tender,
    ...(track.calls ?? []).flatMap(({ who, what }) => [who, what]),
  ].join(" ").toLowerCase();
  return text.split(/\s+/).every((word) => all.includes(word));
}

/** The posting's requirements: from the job when it is still stored, else from the copy kept with the application. */
const requirementsFor = (job) => (job.text ? requirementsOf(job.text) : job.requirements ?? null);

function requirementsPart(job, open) {
  const req = requirementsFor(job);
  const found = req && (req.must.length || req.bonus.length);
  // The bullet stays on the right; only the text inside takes its own direction (English lines).
  const list = (lines, own) => el("ul", { className: "req-list" }, ...lines.map((line, index) =>
    el("li", {}, el("span", line !== own[index] ? { dir: "auto", title: `במודעה: ${own[index]}` } : { dir: "auto" }, line))));
  const lists = (shown) => [
    req.guessed ? el("p", { className: "hint" }, "במודעה אין כותרת של דרישות. אלה השורות שנשמעות כמו דרישות:") : null,
    req.must.length ? list(shown.must, req.must) : null,
    req.bonus.length ? el("p", { className: "hint" }, "יתרון:") : null,
    req.bonus.length ? list(shown.bonus, req.bonus) : null].filter(Boolean);
  const body = found ? el("div", {}, ...lists(req)) : null;
  // English lines in Hebrew (ai-panel.js, translated once per job and kept).
  if (found) requirementsInHebrew(job.id, req).then((shown) => shown !== req && body.replaceChildren(...lists(shown)));
  return el("details", { className: "track-reqs", open: Boolean(open && found) },
    el("summary", {}, found ? `דרישות המשרה (${req.must.length + req.bonus.length})` : "דרישות המשרה"),
    found
      ? body
      : el("p", { className: "hint" }, req
        ? "לא נמצאה במודעה רשימת דרישות. אפשר לפתוח את המשרה בקישור \"למשרה\"."
        : "הדרישות לא נשמרו להגשה הזו (היא נשמרה לפני שהתוסף התחיל לשמור אותן, והמשרה כבר לא שמורה). אפשר לנסות את הקישור \"למשרה\"."));
}

/** The calls logged so far, newest first, each with a delete button. */
function callsList(calls, update) {
  if (!calls.length) return null;
  const sorted = calls.map((call, index) => ({ call, index })).sort((a, b) => b.call.at - a.call.at);
  return el("div", { className: "calls" },
    el("p", { className: "calls-head" }, calls.length === 1 ? "חזרו אלייך:" : `חזרו אלייך ${calls.length} פעמים:`),
    el("ul", { className: "plain" }, ...sorted.map(({ call, index }) =>
      el("li", { className: "call", dir: "auto" },
        el("span", { className: "call-day" }, dateText(call.at)),
        call.who ? el("span", { className: "call-who" }, ` · ${call.who}`) : null,
        call.what ? el("span", { className: "call-what" }, call.what) : null,
        // Two clicks, so a stray one deletes nothing.
        button("מחיקה", (event) => {
          const target = event.currentTarget;
          if (target.dataset.sure) return update({ calls: calls.filter((_, other) => other !== index) });
          target.dataset.sure = "1";
          target.textContent = "למחוק? לחיצה נוספת";
        }, "quiet call-delete")))));
}

/** "חזרו אליי" and its short form: day (today unless changed), who called, what happened. */
function callForm(job, track, update) {
  const day = el("input", { type: "date", value: isoDay(Date.now()), ariaLabel: "תאריך" });
  const who = el("input", { placeholder: "מי התקשר/ה (שם, תפקיד, חברת השמה)", ariaLabel: "מי התקשר", dir: "auto" });
  const what = el("textarea", { rows: 3, placeholder: "מה היה בשיחה (למשל: שיחת סינון, נקבע ראיון ליום ג')", ariaLabel: "מה היה", dir: "auto" });
  const form = el("div", { className: "call-form", hidden: true },
    el("label", {}, "תאריך", day), who, what,
    el("div", { className: "row" },
      button("שמירה", async () => {
        const [year, month, date] = day.value.split("-").map(Number);
        const today = day.value === isoDay(Date.now());
        // A day other than today is kept at noon, so it never slips a day across time zones.
        const at = !day.value || today ? Date.now() : new Date(year, month - 1, date, 12).getTime();
        const changes = { calls: [...(track.calls ?? []), { at, who: who.value.trim(), what: what.value.trim() }] };
        // A company that calls back moves the application into the interview process, unless it is already further on.
        if (["saved", "applied"].includes(track.status)) Object.assign(changes, { status: "interview", time: Date.now() });
        await update(changes);
      }),
      button("ביטול", () => {
        form.hidden = true;
        open.hidden = false;
      }, "quiet")));
  const open = button("📞 חזרו אליי", () => {
    form.hidden = false;
    open.hidden = true;
    who.focus();
  }, "call-open");
  return [open, form];
}

/** What a tracked application shows for calls: its requirements, the calls so far, and "חזרו אליי". */
export function callParts(job, track, update, { searching = false } = {}) {
  return [requirementsPart(job, searching), callsList(track.calls ?? [], update), ...callForm(job, track, update)];
}

/**
 * Applications saved before requirements were kept get them now, while their posting is still stored.
 * Once per panel load; returns whether anything was saved.
 */
let filled = false;
export async function fillRequirements(jobs, tracks) {
  if (filled) return false;
  filled = true;
  const missing = [...tracks].filter(([id, track]) => track.status !== "skipped" && jobs.get(id)?.text && !track.job?.requirements);
  for (const [id, track] of missing) await saveTrack(id, track);
  return missing.length > 0;
}
