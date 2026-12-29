// What sending a form needs, both in the panel (autofill-panel.js, "שליחה אוטומטית") and in the
// background (lib/auto-apply.js, "הגשה אוטומטית ברקע"): the details that go into the form, the checks
// before sending, and watching the page after the send button was pressed. No DOM of the panel here.
import { sendState } from "./autofill.js";
import { englishName } from "./places.js";
import { groupJobs } from "./same-job.js";
import { getJobsAndTracks } from "./store.js";

/** A full name split into first and last. */
const nameParts = (name = "") => {
  const [firstName = "", ...rest] = name.split(/\s+/).filter(Boolean);
  return { fullName: name.trim(), firstName, lastName: rest.join(" ") };
};

/**
 * What goes into the form, from the details in the settings. The name in each language (her request 27.12.2026: a form
 * in English gets the English name, a Hebrew form the Hebrew one): `nameHe`/`nameEn` by the letters each name is
 * written in, whichever settings field it was typed in; empty parts when that language has no name.
 */
export function detailsOf(applicant, years) {
  const { firstName, lastName } = nameParts(applicant.name ?? "");
  const names = [applicant.name, applicant.nameEn].map((name) => (name ?? "").trim()).filter(Boolean);
  let link = applicant.link ?? "";
  if (link && !/^https?:\/\//i.test(link)) link = `https://${link}`;
  return {
    fullName: applicant.name ?? "",
    firstName,
    lastName,
    email: applicant.email ?? "",
    phone: applicant.phone ?? "",
    city: applicant.city ?? "",
    cityEn: applicant.city ? englishName(applicant.city) : "",
    link,
    years: years === undefined || years === null || years === "" ? "" : String(years),
    note: applicant.note ?? "",
    noteEn: applicant.noteEn ?? "",
    nameHe: nameParts(names.find((name) => /[א-ת]/.test(name)) ?? ""),
    nameEn: nameParts(names.find((name) => !/[א-ת]/.test(name)) ?? ""),
    workIsrael: applicant.workIsrael === true,
  };
}

/** Why sending would be a second application to this job, or "". The same checks as the job card. */
export async function appliedBefore(job) {
  if (!job) return "";
  const { jobs, tracks } = await getJobsAndTracks();
  jobs.set(job.id, job);
  return appliedAmong(job, jobs, tracks, groupsById(groupJobs(jobs.values())));
}

export const groupsById = (groups) => new Map(groups.flatMap((group) => group.members.map((member) => [member.id, group])));

/** The same, for jobs already read and grouped (`groupOf`: groupsById). */
export function appliedAmong(job, jobs, tracks, groupOf) {
  const applied = (id) => {
    const track = tracks.get(id);
    return track && track.status !== "skipped" && track.status !== "saved";
  };
  if (applied(job.id)) return "המשרה הזו כבר מסומנת במעקב כמשרה שהגשת אליה";
  const group = groupOf.get(job.id);
  if (!group) return "";
  const earlier = group.members.find(({ id }) => applied(id));
  if (earlier) return `כבר הגשת לאותה משרה, ב${earlier.company ? `-${earlier.company}` : "מקום אחר"}`;
  const tenderOf = (id) => tracks.get(id)?.tender || jobs.get(id)?.facts?.gov?.tender || "";
  const tender = group.members.map(({ id }) => tenderOf(id)).find(Boolean);
  if (tender && [...tracks.keys()].some((id) => applied(id) && tenderOf(id) === tender)) return `כבר הגשת למכרז ${tender}`;
  if (group.likely.some((other) => groupOf.get(other.id)?.members.some(({ id }) => applied(id)))) return "בסבירות גבוהה כבר הגשת לאותה משרה";
  return "";
}

/** What still stands in the way of sending without the user. */
export function reasonsNotToSend(report, pick) {
  const required = report.empty.filter(({ required }) => required).map(({ label }) => label);
  const fileThere = report.attached || /כבר היה מצורף/.test(report.attachNote);
  return [
    required.length && `נשארו שדות חובה ריקים: ${required.join(", ")}`,
    report.toCheck.some(({ ai }) => !ai) && `צריך לבחור מהרשימה ב: ${report.toCheck.filter(({ ai }) => !ai).map(({ label }) => label).join(", ")}`,
    // The local AI's answers (form-ai.js): she looks at them before anything is sent.
    report.toCheck.some(({ ai }) => ai) && `ה-AI ענה על שאלות, וכדאי לבדוק את התשובות לפני השליחה: ${report.toCheck.filter(({ ai }) => ai).map(({ label }) => label).join(", ")}`,
    !fileThere && (pick ? "לא צורף קובץ קורות חיים" : "אין קורות חיים בהגדרות"),
    report.captcha && "בטופס יש בדיקת \"אני לא רובוט\"",
    !report.send && (report.steps ? "הטופס ממשיך בשלב נוסף (\"הבא\")" : "לא נמצא בטופס כפתור שליחה"),
  ].filter(Boolean);
}

/** Whether the form is ready and only "אני לא רובוט" is left, which she ticks herself. */
export const onlyRobotLeft = (report, pick) => report.captcha && reasonsNotToSend(report, pick).length === 1;

/** What every frame of the tab shows around sending (see sendState). */
export const statesOf = (tabId) => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: sendState }).catch(() => []);

/**
 * Watches the tab after pressing "send": "sent" when a frame newly thanks for applying, "failed"
 * when the form is still there with errors, else "gone" (the form left, no thanks seen) or "unknown".
 */
export async function watchSending(tabId, frameId, before) {
  const baseOf = (frame) => before.find((old) => old.frameId === frame.frameId && old.result?.url === frame.result?.url)?.result;
  let last = null;
  for (let second = 1; second <= 15; second++) {
    await new Promise((resolve) => setTimeout(resolve, 1000));
    const after = (await statesOf(tabId)).filter(({ result }) => result);
    if (after.some((frame) => frame.result.thanks > (baseOf(frame)?.thanks ?? 0))) return { state: "sent" };
    const form = after.find((frame) => frame.frameId === frameId);
    const base = form && baseOf(form);
    const errors = form ? form.result.errors.filter((line) => !base?.errors.includes(line)) : [];
    last = { form: form?.result, errors };
    // Messages that stay for a few seconds while the send button is still there: the site refused.
    if (second >= 3 && form?.result.sendThere && (errors.length || form.result.invalid > (base?.invalid ?? 0))) return { state: "failed", errors };
  }
  return { state: last?.form?.sendThere ? "unknown" : "gone", errors: last?.errors ?? [] };
}
