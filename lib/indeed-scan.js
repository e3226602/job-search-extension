// Indeed once a day in the background (her decision, 15.12.2026). Indeed answers any reading that isn't her
// own browser with a check, so the scan opens Indeed's search in a tab of her Chrome (not active), reads it
// with readIndeedPage like the button "הוספת כל המשרות שבדף", and closes the tab. She knows a tab opens and
// closes once a day. Only the list: full descriptions are read only by the button (readFullInTab), see below.
// Her rules: GET only, nothing bypassed. A check page ("Security Check", captcha, 403) stops everything,
// the tab is closed and the panel says so; no retry until the next day. The tab is closed whatever happens.
import { FULL_MAX, FULL_PAUSE_MS, INDEED_KEY, INDEED_ORIGINS, fetchIndeedJob, indeedJobs, isIndeed, mergeIndeed, readIndeedPage } from "./indeed.js";
import { resumeTerms, searchTerms } from "./job-boards.js";
import { extractFacts } from "./matcher.js";
import { isInIsrael } from "./places.js";
import { getJobsAndTracks, getResumes, removeJobs, saveJobs } from "./store.js";

// In the settings' list of sources, so that "לא לחפש" turns it off.
export const INDEED_SOURCE = { key: INDEED_KEY, name: "Indeed (פעם ביום, בלשונית שנפתחת ונסגרת)" };
// Once a day: an hour less, so that the 3-hour scan reads it every 24 hours and not every 27.
export const INDEED_EVERY_MS = 23 * 3_600_000;
export const INDEED_READ_KEY = "boardRead:board:indeed";
// { state: "ok" | "challenge" | "error" | "permission", time, searches, found, added, full, left }
export const INDEED_STATUS_KEY = "indeedStatus";
const MAX_SEARCHES = 3;
const SEARCH_PAUSE_MS = [3000, 6000];
const LOAD_TIMEOUT_MS = 45_000;

const between = ([low, high]) => low + Math.random() * (high - low);

/** Waits for `ms`, in steps, ending early when `stop()` says so. */
async function wait(ms, stop) {
  for (const end = Date.now() + ms; Date.now() < end && !stop(); ) await new Promise((resolve) => setTimeout(resolve, Math.min(200, end - Date.now())));
}

/** The search words: the roles in the settings, or else the resumes' headlines (as Drushim). */
export function indeedTerms(settings, resumes) {
  const terms = searchTerms(settings);
  return (terms.length ? terms : resumeTerms(resumes)).slice(0, MAX_SEARCHES);
}

/** A search on Israel's Indeed, newest first. */
export const indeedSearchUrl = (term) => `https://il.indeed.com/jobs?${new URLSearchParams({ q: term, sort: "date" })}`;

/**
 * Reads the full description of each job from the Indeed tab, one job page at a time with a random pause
 * (FULL_PAUSE_MS) between them. Stops at a check from Indeed, an error, when the tab was closed or left
 * Indeed, or when `stop()` says so. Each changed job is saved and given to `onSaved`.
 * Returns { full, gone, reason }: reason is "", "challenge", "error", "tab" or "stopped".
 * Used by the daily scan and by the panel's button.
 */
export async function readFullInTab(tabId, short, { stop = () => false, onProgress = () => {}, onSaved = () => {} } = {}) {
  const outcome = { full: 0, gone: 0, reason: "" };
  for (const [index, job] of short.entries()) {
    if (stop()) return Object.assign(outcome, { reason: "stopped" });
    onProgress(index, short.length);
    const current = await chrome.tabs.get(tabId).catch(() => null);
    if (!current || !isIndeed(current.url ?? "")) return Object.assign(outcome, { reason: "tab" });
    let result;
    try {
      [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: fetchIndeedJob, args: [job.id.slice("indeed:".length)] });
    } catch {
      return Object.assign(outcome, { reason: "error" });
    }
    if (!result || result.error) return Object.assign(outcome, { reason: "error" });
    if (result.challenge) return Object.assign(outcome, { reason: "challenge" });
    // Read again: the job may have changed while this was waiting.
    const key = `job:${job.id}`;
    const old = (await chrome.storage.local.get(key))[key] ?? job;
    let next = null;
    // A page that answers 404 or 410 was taken down, whatever text it still shows.
    const removed = result.status === 404 || result.status === 410;
    if (!removed && result.text && result.text.length > (old.text ?? "").length) {
      next = { ...old, text: result.text, summaryOnly: false };
      next.facts = extractFacts(next);
      outcome.full++;
    } else if (result.expired) {
      next = { ...old, closed: true, goneAt: Date.now() };
      outcome.gone++;
    }
    if (next) {
      await saveJobs([next]);
      onSaved(next);
    }
    if (index < short.length - 1) await wait(between(FULL_PAUSE_MS), stop);
  }
  return outcome;
}

/** Resolves true when the tab has finished loading, false when it was closed or took too long. */
function loaded(tabId) {
  return new Promise((resolve) => {
    const done = (value) => {
      clearTimeout(timer);
      chrome.tabs.onUpdated.removeListener(update);
      chrome.tabs.onRemoved.removeListener(close);
      resolve(value);
    };
    // The blank page the tab opened with may finish loading only now: that one isn't Indeed's.
    const update = (id, change, tab) => id === tabId && change.status === "complete" && !/^about:/.test(tab?.url ?? "") && done(true);
    const close = (id) => id === tabId && done(false);
    const timer = setTimeout(() => done(false), LOAD_TIMEOUT_MS);
    chrome.tabs.onUpdated.addListener(update);
    chrome.tabs.onRemoved.addListener(close);
  });
}

/**
 * The daily Indeed search, called by the background scan. Does nothing when Indeed is turned off in the
 * settings, was read in the last INDEED_EVERY_MS (also after a failure), or there is nothing to search for.
 * Returns the status it stored, or null when it did nothing.
 */
export async function scanIndeed(settings, { force = false } = {}) {
  if (settings.companyPriority?.[INDEED_KEY] === "off") return null;
  const store = chrome.storage.local;
  const now = Date.now();
  const last = (await store.get(INDEED_READ_KEY))[INDEED_READ_KEY];
  if (!force && last && now - last < INDEED_EVERY_MS) return null;
  const terms = indeedTerms(settings, await getResumes());
  if (!terms.length) return null;
  const status = { state: "ok", time: now, searches: 0, found: 0, added: 0, full: 0, left: 0 };
  const finish = async () => {
    await store.set({ [INDEED_STATUS_KEY]: status });
    return status;
  };
  // Without access to Indeed (the manifest grants it; an older install may lack it) the panel asks for it.
  if (!(await chrome.permissions.contains({ origins: INDEED_ORIGINS }))) return finish(Object.assign(status, { state: "permission" }));
  // Once a day even when it fails: no second try until tomorrow.
  await store.set({ [INDEED_READ_KEY]: now });

  let tab = null;
  const found = new Map();
  try {
    tab = await chrome.tabs.create({ url: "about:blank", active: false });
    for (const [index, term] of terms.entries()) {
      if (index) await wait(between(SEARCH_PAUSE_MS), () => false);
      const load = loaded(tab.id);
      await chrome.tabs.update(tab.id, { url: indeedSearchUrl(term) });
      if (!(await load)) throw new Error("the Indeed page didn't load");
      const current = await chrome.tabs.get(tab.id);
      // Moved to another site: a content filter's block page, or a sign-in.
      if (!isIndeed(current.url ?? "")) throw new Error(`left Indeed: ${new URL(current.url).hostname}`);
      const [{ result: page }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readIndeedPage });
      status.searches++;
      const jobs = page ? indeedJobs(page, isInIsrael) : [];
      // A check instead of results (Security Check, captcha, 403): stop everything.
      if (!jobs.length && (page?.challenge || /security check|just a moment/i.test(current.title ?? ""))) {
        status.state = "challenge";
        break;
      }
      for (const job of jobs) found.set(job.id, job);
    }

    if (found.size) {
      const { jobs, tracks } = await getJobsAndTracks();
      const stored = new Map([...jobs].filter(([, job]) => job.companyKey === INDEED_KEY));
      const { save, remove, added } = mergeIndeed([...found.values()], stored, tracks, extractFacts);
      await saveJobs(save);
      if (remove.length) await removeJobs(remove);
      Object.assign(status, { found: found.size, added: added.length });
      // The list only (her decision, 15.12.2026, after Indeed asked for a check on the first job page of the
      // first daily scan): no full descriptions in the background. She sees them when she opens the job.
      status.left = save.filter((job) => job.summaryOnly && !job.closed).length;
    }
  } catch (error) {
    console.warn("Indeed", error);
    status.state = "error";
  } finally {
    if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
  }
  return finish();
}
