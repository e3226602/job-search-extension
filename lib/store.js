// Everything is kept in chrome.storage.local: on this computer only, not synced.
//   settings       only the fields that differ from DEFAULTS
//   resumes        [{ name, text, file: { name, type, base64, modified }, loadedAt }] (modified/loadedAt only from 15.12.2026)
//   companies      companies added by hand
//   scan           { running, done, total, finishedAt, failed: [names], filtered: [{ name, url }] (blocked by a content filter) }
//   offered        { <host>: time } sites where following was offered; time 0 = "not this site"
//   applicant      { name, phone, email, city, link } for filling in application forms
//   autoSend       true: after filling, send the form when nothing required is left
//   sendLog        [{ time, job, title, host, event, detail }] the last 50 auto-send steps (autofill-panel.js)
//   autoApply, autoApplyLog, autoApplyTried   "הגשה אוטומטית ברקע": her choices, its last 100 attempts, the job ids tried (lib/auto-apply.js)
//   bulkApply, bulkApplyStop   "שליחה לכל המתאימות": how its last run goes, and her "עצירה" (lib/auto-apply.js)
//   sheetCopy      { rows, time } the Haredi workplaces sheet as last read from Google (sheet-panel.js)
//   job:<id>       a posting; written by the scan
//   track:<id>     { status, time, note, agency, tender, ministry, appliedAt, job }; written by the panel.
//                  `job` is a copy of the posting's details (see jobCopy), so an application stays in
//                  the dashboard after its job:<id> is gone; `appliedAt` keeps the day of applying.
//                  `outsideScan`: the scan never saved the job (Drushim's history), so it isn't "taken down".
//                  `calls`: [{ at, who, what }] each time the company got back to her (calls-panel.js).
import { DEFAULTS } from "../defaults.js";
import { COMPANIES } from "./companies.js";
import { requirementsOf } from "./requirements.js";
import { removeIndeedFollow } from "./indeed-follow-cleanup.js";

const storage = chrome.storage.local;
const read = async (key, fallback) => (await storage.get(key))[key] ?? fallback;

export const getSettings = async () => ({ ...DEFAULTS, ...(await read("settings", {})) });

export async function saveSettings(settings) {
  const changed = Object.entries(settings).filter(([key, value]) => JSON.stringify(value) !== JSON.stringify(DEFAULTS[key]));
  await storage.set({ settings: Object.fromEntries(changed) });
}

export const getResumes = () => read("resumes", []);
export const saveResumes = (resumes) => storage.set({ resumes });

// removeIndeedFollow: once, a followed Indeed search page is removed (her request, 16.12.2026).
export const getAddedCompanies = async () => (await removeIndeedFollow(), read("companies", []));
export const saveAddedCompanies = (companies) => storage.set({ companies });
export async function getCompanies() {
  // A company added by hand that later joined the built-in list counts once, under the list's name.
  const builtIn = new Set(COMPANIES.map(({ key }) => key.toLowerCase()));
  return [...(await getAddedCompanies()).filter(({ key }) => !builtIn.has(key.toLowerCase())), ...COMPANIES];
}

export const getOffered = () => read("offered", {});
export const saveOffered = (offered) => storage.set({ offered });

export const getApplicant = () => read("applicant", {});
export const saveApplicant = (applicant) => storage.set({ applicant });

export const getAutoSend = () => read("autoSend", false);
export const saveAutoSend = (autoSend) => storage.set({ autoSend });

export const getSheetCopy = () => read("sheetCopy", null);
export const saveSheetCopy = (sheetCopy) => storage.set({ sheetCopy });

export const getScan = () => read("scan", null);
export const saveScan = (scan) => storage.set({ scan });

const withPrefix = (all, prefix) =>
  new Map(
    Object.entries(all)
      .filter(([key]) => key.startsWith(prefix))
      .map(([key, value]) => [key.slice(prefix.length), value]),
  );

export async function getJobsAndTracks() {
  const all = await storage.get(null);
  return { jobs: withPrefix(all, "job:"), tracks: withPrefix(all, "track:") };
}

export const saveJobs = (jobs) => storage.set(Object.fromEntries(jobs.map((job) => [`job:${job.id}`, job])));
export const removeJobs = (ids) => storage.remove(ids.map((id) => `job:${id}`));

/** Statuses that mean the user applied. */
export const APPLIED_STATUSES = ["applied", "interview", "offer", "rejected"];

/** The details of a posting the dashboard needs, without its long text. */
export const jobCopy = ({ id, title, company, postedBy, companyKey, url, applyUrl, location, postedAt, foundAt, closed, text, facts = {} }) => ({
  id, title, company, postedBy, companyKey, url, applyUrl, location, postedAt, foundAt, closed,
  // The posting's requirements (not its whole text), to read when the company calls, also after the job is gone.
  ...(text ? { requirements: requirementsOf(text) } : {}),
  facts: {
    board: facts.board ?? "", employer: facts.employer ?? "", recruiter: Boolean(facts.recruiter), cities: facts.cities ?? [],
    remote: Boolean(facts.remote), hybrid: Boolean(facts.hybrid), officeDays: facts.officeDays ?? null,
    gov: facts.gov ? { ministry: facts.gov.ministry ?? "", tender: facts.gov.tender ?? "", agency: facts.gov.agency ?? "", government: Boolean(facts.gov.government) } : null,
  },
});

/**
 * Every saved track carries a copy of its posting and the day the user applied, whoever saves it
 * (the panel, autofill or the dashboard), so an application never depends on job:<id> staying.
 */
export async function saveTrack(id, track) {
  const key = `track:${id}`;
  const { [key]: old, [`job:${id}`]: job } = await storage.get([key, `job:${id}`]);
  const full = { ...track };
  if (track.status !== "skipped") {
    if (job) full.job = jobCopy(job);
    else full.job ??= old?.job;
    if (full.job && !full.job.requirements && old?.job?.requirements) full.job.requirements = old.job.requirements;
    // The log of calls stays when another part of the extension saves the track without it.
    full.calls ??= old?.calls;
  }
  // A job the scan never saved (from Drushim's history or page): not "taken down" in the dashboard.
  if (old?.outsideScan && !job) full.outsideScan = true;
  const applied = (entry) => entry && APPLIED_STATUSES.includes(entry.status);
  full.appliedAt = track.appliedAt ?? old?.appliedAt ?? (applied(old) ? old.time : null) ?? (applied(track) ? track.time ?? Date.now() : null);
  if (!full.appliedAt) delete full.appliedAt;
  if (!full.job) delete full.job;
  if (!full.calls) delete full.calls;
  await storage.set({ [key]: full });
}
export const removeTrack = (id) => storage.remove(`track:${id}`);
