// duallin once a day in the background (her decision, 15.12.2026), like Indeed (lib/indeed-scan.js): a tab
// of her Chrome opens duallin's jobs page without coming to the front, the list is read with her own
// sign-in (lib/duallin.js), new jobs are read in full, and the tab is closed whatever happens.
// When she is signed out, the panel says so (duallin-panel.js); nothing is retried until the next day.
import { boardOf } from "./boards.js";
import {
  DUALLIN_API, DUALLIN_JOBS_PAGE, DUALLIN_KEY, DUALLIN_ORIGINS, MAX_FULL, MAX_PAGES, PAGE_SIZE, PAUSE_MS,
  duallinJob, isDuallin, mergeDuallin, readDuallinJobs, readDuallinList,
} from "./duallin.js";
import { FACTS_VERSION, extractFacts } from "./matcher.js";
import { getJobsAndTracks, removeJobs, saveJobs } from "./store.js";

// In the settings' list of sources, so that "לא לחפש" turns it off.
export const DUALLIN_SOURCE = { key: DUALLIN_KEY, name: "duallin (פעם ביום, בלשונית שנפתחת ונסגרת)" };
export const DUALLIN_EVERY_MS = 23 * 3_600_000;
export const DUALLIN_READ_KEY = "boardRead:board:duallin";
// { state: "ok" | "login" | "filtered" | "error" | "permission", time, pages, found, added, full, complete }
export const DUALLIN_STATUS_KEY = "duallinStatus";
const LOAD_TIMEOUT_MS = 45_000;
// Jobs older than this aren't read at all (the cards show two weeks; a little more for a changed setting).
const OLDEST_DAYS = 30;

/** Resolves true when the tab has finished loading, false when it was closed or took too long. */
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

/**
 * The daily duallin reading, called by the background scan. Does nothing when duallin is turned off in
 * the settings or was read in the last DUALLIN_EVERY_MS (also after a failure). Returns the stored status.
 */
export async function scanDuallin(settings, { force = false } = {}) {
  if (settings.companyPriority?.[DUALLIN_KEY] === "off") return null;
  const store = chrome.storage.local;
  const now = Date.now();
  const last = (await store.get(DUALLIN_READ_KEY))[DUALLIN_READ_KEY];
  if (!force && last && now - last < DUALLIN_EVERY_MS) return null;
  const status = { state: "ok", time: now, pages: 0, found: 0, added: 0, full: 0, complete: false };
  const finish = async () => {
    await store.set({ [DUALLIN_STATUS_KEY]: status });
    return status;
  };
  if (!(await chrome.permissions.contains({ origins: DUALLIN_ORIGINS }))) return finish(Object.assign(status, { state: "permission" }));
  // Once a day even when it fails.
  await store.set({ [DUALLIN_READ_KEY]: now });

  let tab = null;
  try {
    tab = await chrome.tabs.create({ url: "about:blank", active: false });
    const load = loaded(tab.id);
    await chrome.tabs.update(tab.id, { url: DUALLIN_JOBS_PAGE });
    if (!(await load)) throw new Error("the duallin page didn't load");
    const current = await chrome.tabs.get(tab.id);
    // Moved to another site: a content filter's block page, or Google's sign-in.
    if (!isDuallin(current.url ?? "")) {
      status.state = /netfree|etrog/i.test(current.url ?? "") ? "filtered" : "login";
      return await finish();
    }
    const oldest = now - OLDEST_DAYS * 86_400_000;
    const [{ result: list }] = await chrome.scripting.executeScript({
      target: { tabId: tab.id }, func: readDuallinList, args: [DUALLIN_API, PAGE_SIZE, MAX_PAGES, oldest, PAUSE_MS],
    });
    Object.assign(status, { state: list?.state ?? "error", pages: list?.pages ?? 0, complete: Boolean(list?.complete) });
    const items = (list?.jobs ?? []).filter((raw) => raw && (raw.job_id ?? raw.id) != null);
    if (!items.length) return await finish();

    const { jobs, tracks } = await getJobsAndTracks();
    const stored = new Map([...jobs].filter(([, job]) => job.companyKey === DUALLIN_KEY));
    // Read in full: new jobs, and stored ones still without their description, newest first, not too old.
    const time = (raw) => Date.parse(raw.created_at ?? raw.time_posted ?? "") || now;
    const wanted = items
      .filter((raw) => {
        const old = stored.get(`duallin:${raw.job_id ?? raw.id}`);
        return (!old || old.summaryOnly) && time(raw) >= oldest;
      })
      .sort((a, b) => time(b) - time(a))
      .slice(0, MAX_FULL)
      .map((raw) => String(raw.job_id ?? raw.id));
    let details = {};
    if (wanted.length && status.state === "ok") {
      const [{ result }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readDuallinJobs, args: [DUALLIN_API, wanted, PAUSE_MS] });
      details = result?.jobs ?? {};
      if (result?.state && result.state !== "ok") status.state = result.state;
    }
    const isBoard = (url) => boardOf(url);
    const found = [];
    for (const raw of items) {
      const full = details[String(raw.job_id ?? raw.id)];
      if (full?.gone) continue;
      if (full) status.full++;
      const job = duallinJob(raw, full, isBoard);
      if (job) found.push(job);
    }
    // Every job seen gets its facts again (so they follow new matching rules; the scan never reads duallin).
    const { save, remove, added } = mergeDuallin(found, stored, tracks, extractFacts, { complete: status.complete && status.state === "ok", now });
    await saveJobs(save.map((job) => (job.facts?.version === FACTS_VERSION ? job : { ...job, facts: extractFacts(job) })));
    if (remove.length) await removeJobs(remove);
    Object.assign(status, { found: found.length, added: added.length });
  } catch (error) {
    console.warn("duallin", error);
    status.state = "error";
  } finally {
    if (tab) await chrome.tabs.remove(tab.id).catch(() => {});
  }
  return finish();
}
