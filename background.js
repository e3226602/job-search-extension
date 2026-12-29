import { boardOf } from "./lib/boards.js";
import { companyFromLink } from "./lib/companies.js";
import { FACTS_VERSION, evaluate, extractFacts, prepareProfile } from "./lib/matcher.js";
import { groupJobs } from "./lib/same-job.js";
import { JOB_TITLE, findJobsIn } from "./lib/site-jobs.js";
import { BOARD_SOURCES, STALE_DAYS, leftOutOfBoard, readBoard } from "./lib/job-boards.js";
import { groupSources, readGroup } from "./lib/groups.js";
import { scanIndeed } from "./lib/indeed-scan.js";
import { scanDuallin } from "./lib/duallin-scan.js";
import { autoApply, bulkApply, openNotice, popupsOn } from "./lib/auto-apply.js";
import { readCompany, siteJobs } from "./lib/sources.js";
import { useStoredSheet } from "./lib/sheet-copy.js";
import {
  getAddedCompanies, getCompanies, getJobsAndTracks, getOffered, getResumes, getSettings,
  removeJobs, saveAddedCompanies, saveJobs, saveOffered, saveScan,
} from "./lib/store.js";

const SCAN_HOURS = 1; // every hour from 16.12.2026 (her request, with "הגשה אוטומטית ברקע"); it was 3
const PARALLEL = 5;
const OFFER_AGAIN_DAYS = 30;

// A click on the icon opens the panel and also grants access to the current
// tab, which "check the job on this page" needs.
chrome.action.onClicked.addListener((tab) => chrome.sidePanel.open({ windowId: tab.windowId }));

chrome.runtime.onInstalled.addListener(() => scan());
// An alarm from an older version keeps its own period: made again when it differs.
chrome.alarms.get("scan").then((alarm) => alarm?.periodInMinutes === SCAN_HOURS * 60 || chrome.alarms.create("scan", { periodInMinutes: SCAN_HOURS * 60 }));
chrome.alarms.onAlarm.addListener(() => scan());
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message.type === "scan") scan();
  if (message.type === "badge") updateBadge();
  // "שליחה לכל המתאימות" in the panel (bulk-apply-panel.js): the jobs she left ticked.
  if (message.type === "bulk-apply") bulkApply(message.ids).catch((error) => console.warn("bulk-apply", error)).finally(updateBadge);
  if (message.type === "follow") {
    follow(message.company, message.tabId).then(reply, (error) => reply({ error: error.message }));
    return true; // the reply comes later
  }
});

let scanning = false;

/**
 * Saved jobs whose facts an older version of the extension read (FACTS_VERSION) are read again from their saved text,
 * also ones whose site can't be read now. In small parts, so the worker isn't held; nothing to do on most scans.
 */
async function refreshFacts() {
  const { jobs } = await getJobsAndTracks();
  const stale = [...jobs.values()].filter((job) => job.facts?.version !== FACTS_VERSION);
  for (let i = 0; i < stale.length; i += 100) {
    await saveJobs(stale.slice(i, i + 100).map((job) => ({ ...job, facts: extractFacts(job) })));
  }
}

async function scan() {
  if (scanning) return;
  scanning = true;
  // Chrome stops an idle worker after 30 seconds; calling any API resets that clock.
  const keepAlive = setInterval(chrome.runtime.getPlatformInfo, 20_000);
  const failed = [];
  // Sources a content filter stopped (lib/filtered.js): { name, url }, shown apart from failures.
  const filtered = [];
  let done = 0;
  let total = 0;
  // Jobs new in this scan from sources that had jobs before: for "הגשה אוטומטית ברקע" (lib/auto-apply.js).
  const fresh = [];
  try {
    await refreshFacts().catch((error) => console.warn("facts", error));
    const settings = await getSettings();
    // The two shared sheets, as last read from the links in the settings (company names, terms, rank).
    await useStoredSheet().catch((error) => console.warn("sheets", error));
    const { companyPriority } = settings;
    // Job boards first: each holds many companies.
    const queue = [...BOARD_SOURCES, ...groupSources(settings.groups), ...(await getCompanies())].filter(({ key }) => companyPriority[key] !== "off");
    const followed = await followedKeys(settings);
    const { jobs, tracks } = await getJobsAndTracks();
    total = queue.length;
    await saveScan({ running: true, done, total, failed, filtered });

    const worker = async () => {
      for (let company; (company = queue.shift()); ) {
        try {
          const { fresh: added, hadJobs } = await updateCompany(company, jobs, tracks, null, settings);
          if (hadJobs && followed.has(company.key)) await notify(company, added);
          if (hadJobs) fresh.push(...added);
        } catch (error) {
          console.warn(company.name, error);
          if (error?.filtered) filtered.push({ name: company.name, url: error.url });
          else failed.push(company.name);
        }
        done++;
        await saveScan({ running: true, done, total, failed, filtered });
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    // Indeed once a day, in a tab of her own Chrome (lib/indeed-scan.js).
    await scanIndeed(settings).catch((error) => console.warn("Indeed", error));
    // duallin once a day, with her sign-in, in a tab of her own Chrome (lib/duallin-scan.js).
    await scanDuallin(settings).catch((error) => console.warn("duallin", error));
    // Applying in the background to new jobs that match, when she turned it on (lib/auto-apply.js).
    await autoApply(fresh, settings).catch((error) => console.warn("auto-apply", error));
  } finally {
    clearInterval(keepAlive);
    scanning = false;
    await saveScan({ running: false, done, total, failed, filtered, finishedAt: Date.now() });
    await updateBadge();
  }
}

/**
 * Stores a company's open jobs. `open` is given when the jobs were read from an open tab;
 * such a reading may show only part of the site, so jobs missing from it are not closed.
 * A job board's search shows only part of it (`company.partial`): there a job is closed only after
 * it has been missing for STALE_DAYS, or once its expiresAt has passed. Returns the jobs that are new.
 */
async function updateCompany(company, jobs, tracks, open = null, settings = null) {
  const stored = new Map([...jobs].filter(([, job]) => job.companyKey === company.key));
  const closeMissing = !open;
  open ??= company.group ? await readGroup(company, stored, settings ?? (await getSettings())) : company.board ? await readBoard(company, settings ?? (await getSettings())) : await readCompany(company, new Set(stored.keys()));
  // null: a site that builds its list with JavaScript, read only while it is open; or a board with nothing to search for.
  if (!open) return { fresh: [], hadJobs: stored.size > 0, readable: false };
  const openIds = new Set(open.map(({ id }) => id));
  const now = Date.now();
  const lastSeen = (job) => job.seenAt ?? job.foundAt ?? 0;

  const toSave = [];
  const fresh = [];
  for (const job of open) {
    const old = stored.get(job.id);
    if (!old) {
      const added = { ...job, foundAt: now, seenAt: now, facts: extractFacts(job) };
      toSave.push(added);
      fresh.push(added);
    } else if (old.closed || old.facts.version !== FACTS_VERSION || (company.partial && now - lastSeen(old) > 86_400_000))
      toSave.push({ ...old, closed: false, seenAt: now, facts: extractFacts(old) });
  }
  // A job that gives its end (expiresAt, as on We Work Remotely) stays until then.
  // A kind of job a board is no longer read for (VIP-only on גלאט) goes at once.
  const missing = (job) => !openIds.has(job.id) && (leftOutOfBoard(job) || (!(job.expiresAt > now) && (!company.partial || now - lastSeen(job) > STALE_DAYS * 86_400_000)));
  const gone = closeMissing ? [...stored.values()].filter(missing) : [];
  // A job that left the board is closed: keep it only if it is being tracked.
  const isTracked = ({ id }) => tracks.has(id) && tracks.get(id).status !== "skipped";
  toSave.push(...gone.filter((job) => isTracked(job) && !job.closed).map((job) => ({ ...job, closed: true })));

  await saveJobs(toSave);
  await removeJobs(gone.filter((job) => !isTracked(job)).map(({ id }) => id));
  for (const job of toSave) jobs.set(job.id, job);
  return { fresh, hadJobs: stored.size > 0, readable: true };
}

// ---------- Following sites ----------

/** Companies whose new jobs bring a notification: those added by the user, and the preset careers sites. */
async function followedKeys(settings) {
  const companies = [...(await getAddedCompanies()), ...(await getCompanies()).filter(({ system }) => system === "site")];
  return new Set([...companies.map(({ key }) => key), ...groupSources(settings.groups).map(({ key }) => key)]);
}

async function notify(company, fresh) {
  if (!fresh.length || !(await popupsOn())) return; // "להקפיץ הודעות" off in the settings
  const [settings, resumes] = await Promise.all([getSettings(), getResumes()]);
  // With a resume, only jobs the settings would show.
  const profile = resumes.length ? prepareProfile(settings, resumes) : null;
  const shown = profile ? fresh.filter((job) => !evaluate(job, profile).hidden) : fresh;
  if (!shown.length) return;
  const page = company.system === "site" ? company.id : shown[0].url;
  await chrome.notifications.create(`new|${page}`, {
    type: "basic",
    iconUrl: "icons/128.png",
    title: shown.length === 1 ? `משרה חדשה ב-${company.name}` : `${shown.length} משרות חדשות ב-${company.name}`,
    message: shown.slice(0, 3).map(({ title }) => title).join("\n"),
    contextMessage: "התאמה מלאה בחלונית התוסף",
  });
}

chrome.notifications.onClicked.addListener((id) => {
  openNotice(id).catch((error) => console.warn("notification", error));
  chrome.notifications.clear(id);
});

/** Reads the jobs shown in an open tab of a followed site. Returns how many were found, or null. */
async function readOpenTab(tabId, company) {
  let listed;
  try {
    [{ result: listed }] = await chrome.scripting.executeScript({ target: { tabId }, func: findJobsIn, args: [JOB_TITLE] });
  } catch {
    return null; // no access to this tab
  }
  if (!listed?.length) return 0;
  const { jobs, tracks } = await getJobsAndTracks();
  const known = new Set([...jobs.keys()]);
  const open = (await siteJobs(company.id, listed, known)).map((job) => ({ ...job, company: company.name, companyKey: company.key }));
  await updateCompany(company, jobs, tracks, open);
  await updateBadge();
  return open.length;
}

/** Called from follow.html after the user agreed. */
async function follow(company, tabId) {
  const added = await getAddedCompanies();
  if (!added.some(({ key }) => key === company.key)) await saveAddedCompanies([...added, company]);
  const { jobs, tracks } = await getJobsAndTracks();
  // How many jobs a background check finds, or null when the site can't be read that way.
  let inBackground = null;
  try {
    const { readable } = await updateCompany(company, jobs, tracks);
    if (readable) inBackground = [...jobs.values()].filter((job) => job.companyKey === company.key && !job.closed).length;
  } catch (error) {
    console.warn(company.name, error);
  }
  const inTab = company.system === "site" && tabId ? await readOpenTab(tabId, company) : null;
  await updateBadge();
  return { inBackground, inTab };
}

const JOBS_PATH = /(?:^|[/.\-_])(?:careers?|jobs?|positions|openings|vacanc(?:y|ies)|join-?us|work-with-us|drushim|דרושים|משרות|משרה|קריירה|לוח-משרות|הצטרפו)(?:$|[/.\-_?])/i;
// Sites that are not one company's careers site; job boards are in lib/boards.js.
const NOT_A_CAREERS_SITE = /(?:^|\.)(?:google\.[a-z.]+|facebook\.com|youtube\.com|wikipedia\.org|chatgpt\.com|claude\.ai)$/i;

function looksLikeCareersPage(url) {
  if (!/^https?:$/.test(url.protocol) || NOT_A_CAREERS_SITE.test(url.hostname) || boardOf(url.href)) return false;
  let path = url.pathname;
  try {
    path = decodeURIComponent(path);
  } catch {}
  return /^(?:careers?|jobs?)\./i.test(url.hostname) || JOBS_PATH.test(path);
}

// Sites write Hebrew addresses with upper or lower case escapes, so compare them decoded.
const decoded = (address) => {
  try {
    return decodeURI(address.split("#")[0]).toLowerCase();
  } catch {
    return address.toLowerCase();
  }
};
/** Whether an open page is the followed page or one below it. */
const samePage = (open, followed) => decoded(open).startsWith(decoded(followed));

/** On a careers page that isn't followed yet, offers once in a while to follow it. */
async function offerToFollow(tab) {
  const url = new URL(tab.url);
  const board = companyFromLink(url.href);
  if (!board && !looksLikeCareersPage(url)) return;
  const companies = await getCompanies();
  if (board && companies.some(({ key }) => key.toLowerCase() === board.key.toLowerCase())) return;
  // A site the extension already reads whole (a staffing company in lib/agency-list.js) needs no following.
  if (!board && companies.some(({ system, id }) => (system === "site" || system === "agency" || system === "own") && new URL(id).hostname === url.hostname)) return;

  const offered = await getOffered();
  const last = offered[url.hostname];
  if (last === 0 || (last && Date.now() - last < OFFER_AGAIN_DAYS * 86_400_000)) return;
  await saveOffered({ ...offered, [url.hostname]: Date.now() });

  const query = new URLSearchParams({ url: url.href, tab: String(tab.id), title: tab.title ?? "" });
  await chrome.windows.create({ url: `follow.html?${query}`, type: "popup", width: 440, height: 360, focused: true });
}

chrome.tabs.onUpdated.addListener(async (tabId, change, tab) => {
  if (change.status !== "complete" || !tab.url) return;
  try {
    const url = new URL(tab.url);
    const site = (await getCompanies()).find(({ system, id }) => system === "site" && samePage(url.href, id));
    if (site) {
      if (await chrome.permissions.contains({ origins: [`${url.origin}/*`] })) await readOpenTab(tabId, site);
    } else if (tab.active) await offerToFollow(tab);
  } catch (error) {
    console.warn(error);
  }
});

/** Shows on the icon how many matches are waiting for a decision: a job published in several places counts once. */
async function updateBadge() {
  const [settings, resumes, { jobs, tracks }] = await Promise.all([getSettings(), getResumes(), getJobsAndTracks()]);
  let count = 0;
  if (resumes.length) {
    const profile = prepareProfile(settings, resumes);
    for (const { primary: job, members } of groupJobs(jobs.values())) {
      if (job.closed || members.some(({ id }) => tracks.has(id))) continue;
      const { hidden, score } = evaluate(job, profile);
      if (!hidden && score >= settings.minScore) count++;
    }
  }
  await chrome.action.setBadgeBackgroundColor({ color: "#0f5f59" });
  await chrome.action.setBadgeText({ text: count ? String(count) : "" });
}
