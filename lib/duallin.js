// duallin (www.duallin.com), the invitation-only network of Orthodox women in tech, as a source of jobs.
// Her decision (15.12.2026): she is a member and signed in there, and the jobs are read once a day in a
// tab of her own Chrome that opens in the background and closes, as with Indeed (lib/indeed-scan.js).
// The site shows its jobs only to a signed-in member: its API (a Supabase function) wants the sign-in's
// token, which the site keeps in its own localStorage, not in a cookie. So the scan opens duallin's jobs
// page (the site renews the token as it loads) and runs readDuallinList / readDuallinJobs inside that tab.
// Only GET requests, the same ones the site's own jobs page makes: no applying, no saving, no "like".
// Reading a job's details may count as a view of it on the company's page, so only new jobs are read in full.
import { boardCompany, whenFrom } from "./job-boards.js";
import { applyEmails } from "./groups.js";
import { splitLocation } from "./indeed.js";
import { htmlToText, tidy } from "./text.js";

export const DUALLIN_KEY = "board:duallin";
export const DUALLIN_HOST = "www.duallin.com";
export const DUALLIN_ORIGINS = ["https://www.duallin.com/*"];
// The site's API, from its own code (functions/v1/api, 15.12.2026).
export const DUALLIN_API = "https://csfyofqntrfxsystdzca.supabase.co/functions/v1/api";
export const DUALLIN_JOBS_PAGE = "https://www.duallin.com/jobs";
// As the site's own list: 25 jobs a page.
export const PAGE_SIZE = 25;
export const MAX_PAGES = 20;
// New jobs read in full in one day (each is one GET of the job, like opening it on the site).
export const MAX_FULL = 30;
export const PAUSE_MS = [1200, 2600];

export const isDuallin = (url) => {
  try {
    return /(?:^|\.)duallin\.com$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

/** The job's page on duallin, as the site's own list opens it. */
export const duallinJobUrl = (id) => `${DUALLIN_JOBS_PAGE}?job=${encodeURIComponent(id)}`;

// ---------- Inside the duallin tab (through chrome.scripting: each function must stay self-contained) ----------

/**
 * Reads the list of jobs, newest first as the site gives it, page after page, until the list ends, MAX
 * pages were read, or a whole page is older than `oldest` (a time). Waits for the site to renew the sign-in.
 * Returns { state: "ok" | "login" | "filtered" | "error", jobs: [raw], complete, pages, status }.
 */
export async function readDuallinList(api, pageSize, maxPages, oldest, pause) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // supabase-js keeps the session under "sb-<project>-auth-token", as JSON (or "base64-" + JSON).
  const session = () => {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!/^sb-.*-auth-token$/.test(key ?? "")) continue;
      let value = localStorage.getItem(key) ?? "";
      try {
        if (value.startsWith("base64-")) value = atob(value.slice(7));
        const data = JSON.parse(value);
        const found = data?.access_token ? data : data?.currentSession ?? data?.session ?? null;
        if (found?.access_token) return found;
      } catch {}
    }
    return null;
  };
  // The site renews a token that ran out as it loads: wait up to 20 seconds for a fresh one.
  let token = "";
  for (const end = Date.now() + 20_000; Date.now() < end; await sleep(500)) {
    const found = session();
    if (found && (!found.expires_at || found.expires_at * 1000 > Date.now() + 30_000)) {
      token = found.access_token;
      break;
    }
    if (/^\/(?:login|invite|auth)/.test(location.pathname) && !found) break;
  }
  if (!token) return { state: "login", jobs: [], complete: false, pages: 0, status: 0 };

  const jobs = [];
  let complete = false;
  let pages = 0;
  for (let page = 1; page <= maxPages; page++) {
    if (page > 1) await sleep(pause[0] + Math.random() * (pause[1] - pause[0]));
    let response;
    let body;
    try {
      const query = new URLSearchParams({ page: String(page), limit: String(pageSize) });
      response = await fetch(`${api}/jobs?${query}`, { method: "GET", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
      body = await response.json().catch(() => null);
    } catch {
      return { state: "error", jobs, complete: false, pages, status: 0 };
    }
    // NetFree answers an address it hasn't classified yet with 418.
    if (response.status === 418) return { state: "filtered", jobs, complete: false, pages, status: 418 };
    if (response.status === 401 || response.status === 403) return { state: "login", jobs, complete: false, pages, status: response.status };
    if (!response.ok) return { state: "error", jobs, complete: false, pages, status: response.status };
    pages++;
    const data = body?.data;
    const list = Array.isArray(data) ? data : data ? [data] : [];
    jobs.push(...list);
    const more = typeof body?.meta?.has_more === "boolean" ? body.meta.has_more : list.length === pageSize;
    if (!more || !list.length) {
      complete = true;
      break;
    }
    // A whole page older than the oldest job wanted: the rest is older still.
    const times = list.map((job) => Date.parse(job.created_at ?? "") || 0);
    if (oldest && times.every((time) => time && time < oldest)) break;
  }
  return { state: "ok", jobs, complete, pages, status: 200 };
}

/**
 * Reads each job in `ids` in full (description, apply link), one at a time with a pause, as the site does
 * when a job is opened. Stops at the first refusal. Returns { state, jobs: { <id>: raw } }.
 */
export async function readDuallinJobs(api, ids, pause) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  let token = "";
  for (let i = 0; i < localStorage.length && !token; i++) {
    const key = localStorage.key(i);
    if (!/^sb-.*-auth-token$/.test(key ?? "")) continue;
    try {
      let value = localStorage.getItem(key) ?? "";
      if (value.startsWith("base64-")) value = atob(value.slice(7));
      const data = JSON.parse(value);
      token = data?.access_token ?? data?.currentSession?.access_token ?? data?.session?.access_token ?? "";
    } catch {}
  }
  if (!token) return { state: "login", jobs: {} };
  const jobs = {};
  for (const [index, id] of ids.entries()) {
    if (index) await sleep(pause[0] + Math.random() * (pause[1] - pause[0]));
    let response;
    try {
      const query = new URLSearchParams({ page: "1", limit: "1", id: String(id) });
      response = await fetch(`${api}/jobs?${query}`, { method: "GET", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
    } catch {
      return { state: "error", jobs };
    }
    if (response.status === 418) return { state: "filtered", jobs };
    if (response.status === 401 || response.status === 403) return { state: "login", jobs };
    if (response.status === 404) {
      jobs[id] = { gone: true };
      continue;
    }
    if (!response.ok) return { state: "error", jobs };
    const body = await response.json().catch(() => null);
    const data = body?.data;
    const job = Array.isArray(data) ? data[0] : data;
    jobs[id] = job ?? { gone: true };
  }
  return { state: "ok", jobs };
}

// ---------- From the site's data to jobs ----------

const clean = (text) => String(text ?? "").replace(/\s+/g, " ").trim();
const idOf = (raw) => clean(raw?.job_id ?? raw?.id);

/** "2026-12-10T08:00:00Z", "3 days ago", "לפני 3 ימים" -> a time, or null. */
export function duallinWhen(posted, created, now = Date.now()) {
  const text = clean(posted);
  const exact = /^\d{4}-\d\d-\d\d/.test(text) ? Date.parse(text) : NaN;
  if (exact) return exact;
  const ago = text.match(/(\d+)\+?\s*(minute|hour|day|week|month)s?\s*ago/i);
  if (ago) return now - Number(ago[1]) * { minute: 60_000, hour: 3_600_000, day: 86_400_000, week: 7 * 86_400_000, month: 30 * 86_400_000 }[ago[2].toLowerCase()];
  if (/^(?:today|just now)$/i.test(text)) return now;
  if (/^yesterday$/i.test(text)) return now - 86_400_000;
  return (text && whenFrom(text, now)) || Date.parse(clean(created)) || null;
}

const STATUS_CLOSED = /^(?:closed|removed|archived|expired|inactive)$/i;
const TYPES = { full_time: "משרה מלאה", part_time: "משרה חלקית", contract: "חוזה", freelance: "פרילנס", internship: "התמחות", temporary: "זמנית" };

/**
 * A job as stored, from the list's item and, when it was read, the job's full data. `isBoard(url)` says
 * whether an address is a job board (boardOf in lib/boards.js): an apply link to the company's own site
 * becomes the card's main button (jobLink), one to another board does not.
 */
export function duallinJob(item, full = null, isBoard = () => null) {
  const raw = { ...(item ?? {}), ...(full ?? {}) };
  const id = idOf(raw);
  const title = clean(raw.job_title ?? raw.title);
  if (!id || !title) return null;
  const description = raw.job_description_html ?? raw.description ?? "";
  const text = description ? (/<\w/.test(description) ? htmlToText(description) : tidy(description)) : "";
  const place = splitLocation(raw.location ?? "");
  const where = `${raw.location ?? ""} ${raw.work_model ?? raw.workplace_type ?? ""}`;
  const hybrid = place.hybrid || /hybrid|היברידי/i.test(where);
  const remote = !hybrid && (place.remote || raw.is_remote === true || /remote|מהבית|מרחוק/i.test(where));
  const url = duallinJobUrl(id);
  const link = clean(raw.apply_link ?? raw.apply_url ?? raw.original_source_json?.apply_url);
  const outside = raw.apply_method !== "internal" && /^https?:\/\//i.test(link) && !isDuallin(link);
  const emails = [...new Set([clean(raw.contact_details?.email), ...(link.startsWith("mailto:") ? [link.slice(7).split("?")[0]] : []), ...applyEmails(text)].filter(Boolean))];
  const type = clean(raw.employment_type);
  const years = raw.min_experience_years;
  const facts = [title, text].join("\n");
  return {
    id: `duallin:${id}`,
    title,
    ...boardCompany(clean(raw.company_name ?? raw.company ?? raw.companies?.name), facts),
    // "Hybrid - Jerusalem": the place without the dash left after the work model.
    location: place.location.replace(/^[\s\-–|,·:]+/, "") || clean(raw.location),
    remote,
    hybrid,
    url,
    // As on every board, applyUrl is the posting on the board; the company's own page is apart.
    applyUrl: url,
    ...(outside && !isBoard(link) ? { jobLink: link } : {}),
    postedAt: duallinWhen(raw.time_posted, raw.created_at),
    text: text || title,
    notes: [
      raw.apply_method === "internal" ? "ההגשה בתוך duallin" : "",
      raw.has_applied ? "כבר הגשת למשרה הזו ב-duallin" : "",
      clean(raw.salary_range) ? `שכר: ${clean(raw.salary_range)}` : "",
      type ? `סוג משרה: ${TYPES[type.toLowerCase()] ?? type}` : "",
      Number.isFinite(years) && years > 0 ? `ניסיון: ${years}+ שנים` : "",
      clean(raw.contact_details?.phone) ? `טלפון: ${clean(raw.contact_details.phone)}` : "",
    ].filter(Boolean),
    ...(emails.length ? { applyEmails: emails } : {}),
    summaryOnly: !text,
    ...(STATUS_CLOSED.test(clean(raw.status)) ? { closed: true } : {}),
    companyKey: DUALLIN_KEY,
  };
}

/**
 * The jobs to store after a reading, given the stored duallin jobs (id -> job) and the tracks.
 * A job seen again keeps the day it was found and its full text. When the whole list was read
 * (`complete`), a stored job missing from it is closed; a tracked one stays, closed, an untracked one
 * goes after `forgetDays`. Returns { save, remove, added }.
 */
export function mergeDuallin(found, stored, tracks, facts, { complete = false, now = Date.now(), forgetDays = 30 } = {}) {
  const save = [];
  const added = [];
  for (const job of found) {
    const old = stored.get(job.id);
    if (!old) {
      const fresh = { ...job, foundAt: now, seenAt: now };
      fresh.facts = facts(fresh);
      save.push(fresh);
      added.push(fresh);
      continue;
    }
    const keepOld = old.text && !old.summaryOnly && job.summaryOnly;
    const next = {
      ...old,
      ...job,
      text: keepOld ? old.text : job.text,
      summaryOnly: keepOld ? false : job.summaryOnly,
      jobLink: job.jobLink ?? old.jobLink,
      applyEmails: job.applyEmails ?? old.applyEmails,
      notes: keepOld && (old.notes?.length ?? 0) > (job.notes?.length ?? 0) ? old.notes : job.notes,
      foundAt: old.foundAt ?? now,
      seenAt: now,
      closed: Boolean(job.closed || old.goneAt),
    };
    if (!next.jobLink) delete next.jobLink;
    if (!next.applyEmails) delete next.applyEmails;
    next.facts = facts(next);
    save.push(next);
  }
  const seen = new Set(found.map(({ id }) => id));
  const remove = [];
  const tracked = (id) => tracks.has(id) && tracks.get(id).status !== "skipped";
  for (const job of stored.values()) {
    if (seen.has(job.id)) continue;
    if (!tracked(job.id) && now - (job.seenAt ?? job.foundAt ?? 0) > forgetDays * 86_400_000) remove.push(job.id);
    else if (complete && !job.closed) save.push({ ...job, closed: true });
  }
  return { save, remove, added };
}
