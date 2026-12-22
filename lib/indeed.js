// Indeed as a source of jobs. Indeed answers automated reading with a Cloudflare check, so its jobs are
// read only from a search results page the user has open: "הוספת כל המשרות שבדף" in the panel
// (indeed-panel.js) runs readIndeedPage in the tab, and indeedJobs turns what it found into jobs.
// Nothing is sent to Indeed: the page is only read.
import { boardCompany, whenFrom } from "./job-boards.js";
import { htmlToText, tidy } from "./text.js";

export const INDEED_KEY = "board:indeed";
export const INDEED_ORIGINS = ["https://*.indeed.com/*"];
// The scan never reads Indeed, so a job is dropped after this many days without being seen in a search.
export const INDEED_FORGET_DAYS = 30;

export const isIndeed = (url) => {
  try {
    return /(?:^|\.)indeed\.com$/.test(new URL(url).hostname);
  } catch {
    return false;
  }
};

/**
 * Runs inside the Indeed tab through chrome.scripting, so it must stay self-contained.
 * Returns the jobs in the page's own data (window.mosaic, written into a script tag), the job
 * cards as shown, and the description of the job open beside the list.
 */
export function readIndeedPage() {
  const textOf = (node) => (node?.innerText ?? node?.textContent ?? "").replace(/\s+/g, " ").trim();

  // The page's data: window.mosaic.providerData["mosaic-provider-jobcards"]={...};
  // Read from the script's text, since the extension's world doesn't see the page's variables.
  const jsonAfter = (source, start) => {
    const open = source.indexOf("{", start);
    if (open < 0) return null;
    let depth = 0;
    let quote = "";
    for (let i = open; i < source.length; i++) {
      const char = source[i];
      if (quote) {
        if (char === "\\") i++;
        else if (char === quote) quote = "";
      } else if (char === '"' || char === "'") quote = char;
      else if (char === "{") depth++;
      else if (char === "}" && --depth === 0) return source.slice(open, i + 1);
    }
    return null;
  };
  let results = [];
  for (const script of document.querySelectorAll("script:not([src])")) {
    const source = script.textContent ?? "";
    const at = source.indexOf('providerData["mosaic-provider-jobcards"]');
    if (at < 0) continue;
    try {
      const data = JSON.parse(jsonAfter(source, at) ?? "null");
      const list = data?.metaData?.mosaicProviderJobCardsModel?.results;
      if (Array.isArray(list)) results = list;
    } catch {}
    if (results.length) break;
  }
  const raw = results.map((job) => ({
    jk: String(job.jobkey ?? ""),
    title: String(job.displayTitle ?? job.title ?? ""),
    company: String(job.company ?? job.truncatedCompany ?? ""),
    location: String(job.formattedLocation ?? job.jobLocationCity ?? ""),
    remote: Boolean(job.remoteLocation),
    workModel: [job.remoteWorkModel?.type, job.remoteWorkModel?.text].filter(Boolean).map(String).join(" "),
    snippet: String(job.snippet ?? ""),
    pubDate: Number(job.pubDate) || null,
    age: String(job.formattedRelativeTime ?? ""),
    salary: String(job.salarySnippet?.text ?? job.extractedSalary?.text ?? ""),
    attributes: (job.taxonomyAttributes ?? []).flatMap((group) => (group?.attributes ?? []).map((item) => String(item?.label ?? ""))).filter(Boolean),
    expired: Boolean(job.expired),
  }));

  // The cards as the page shows them, for when the data above is missing or changed its shape.
  const cards = [];
  const seen = new Set();
  for (const link of document.querySelectorAll("a[data-jk], [data-jk] a.jcs-JobTitle, a[id^='job_'], a[href*='jk=']")) {
    const jk = link.dataset.jk || link.id.replace(/^job_/, "") || link.href.match(/[?&](?:jk|vjk)=([\w]+)/)?.[1] || "";
    if (!jk || seen.has(jk)) continue;
    const box = link.closest(".job_seen_beacon, .cardOutline, .result, li, [data-testid='slider_item']") ?? link.parentElement;
    if (!box || box.closest("#jobsearch-ViewjobPaneWrapper, .jobsearch-RightPane")) continue;
    seen.add(jk);
    const one = (selector) => textOf(box.querySelector(selector));
    cards.push({
      jk,
      title: textOf(link.querySelector("span[title], span[id^='jobTitle']")) || link.getAttribute("aria-label")?.replace(/^.*?(?:פרטים מלאים על|full details of)\s*/i, "") || textOf(link),
      company: one("[data-testid='company-name'], .companyName, .company_location [class*='company']"),
      location: one("[data-testid='text-location'], .companyLocation"),
      attributes: [...box.querySelectorAll("[data-testid='attribute_snippet_testid'], .metadata, .salary-snippet-container, [data-testid*='attribute']")].map(textOf).filter(Boolean),
      snippet: one("[data-testid='jobsnippet_footer'], .job-snippet, [data-testid='belowJobSnippet']"),
      age: one("[data-testid='myJobsStateDate'], .date"),
    });
  }

  // The job open beside the list ("vjk" in the address), or the job page itself ("/viewjob?jk=").
  const params = new URLSearchParams(location.search);
  const description = document.querySelector("#jobDescriptionText");
  const open = description
    ? {
        jk: params.get("vjk") || params.get("jk") || "",
        title: textOf(document.querySelector("[data-testid='jobsearch-JobInfoHeader-title'], .jobsearch-JobInfoHeader-title, h1, h2")).replace(/\s*-\s*(?:job post|משרה)$/i, ""),
        text: (description.innerText ?? description.textContent ?? "").trim(),
      }
    : null;

  // Indeed's own check page is titled "Security Check - Indeed.com"; Cloudflare's "Just a moment...".
  const checkPage = /security check|just a moment/i.test(document.title) || /cloudflare|verify you are human|אימות/i.test(document.body?.innerText ?? "");
  return { url: location.href, host: location.hostname, raw, cards, open, challenge: !raw.length && !cards.length && checkPage };
}

// ---------- Full descriptions ----------

// The list shows only a summary of each job. Its full description is on the job's page, read from the
// user's own tab (where Indeed already let her in), one page at a time with a pause between them, like
// someone opening the jobs one by one. Reading stops at the first sign of a check from Indeed.
export const FULL_PAUSE_MS = [2500, 5000]; // a random pause between two job pages
export const FULL_MAX = 25; // job pages read after one press

/**
 * Runs inside the Indeed tab through chrome.scripting, so it must stay self-contained.
 * A GET of the job's page on the same site: { status, text, expired, challenge }.
 */
export async function fetchIndeedJob(jk) {
  let response;
  let html;
  try {
    response = await fetch(`/viewjob?jk=${encodeURIComponent(jk)}`, { method: "GET", credentials: "same-origin" });
    html = await response.text();
  } catch {
    return { status: 0, text: "", expired: false, challenge: false, error: true };
  }
  const doc = new DOMParser().parseFromString(html, "text/html");
  // A page that wasn't laid out has no innerText: blocks become lines by hand.
  const toText = (node) => {
    if (!node) return "";
    const copy = node.cloneNode(true);
    copy.querySelectorAll("script, style").forEach((el) => el.remove());
    copy.querySelectorAll("br").forEach((el) => el.replaceWith("\n"));
    copy.querySelectorAll("p, div, li, ul, ol, h1, h2, h3, h4, h5, h6, tr, section").forEach((el) => el.append("\n"));
    copy.querySelectorAll("li").forEach((el) => el.prepend("• "));
    return (copy.textContent ?? "").replace(/[ \t\r ]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  };
  let text = toText(doc.querySelector("#jobDescriptionText"));
  // Without that box, the description written for search engines (schema.org JobPosting).
  if (!text) {
    for (const script of doc.querySelectorAll('script[type="application/ld+json"]')) {
      try {
        const items = [JSON.parse(script.textContent)].flat();
        const posting = items.find((item) => [item?.["@type"]].flat().includes("JobPosting"));
        if (posting?.description) text = toText(new DOMParser().parseFromString(String(posting.description), "text/html").body);
      } catch {}
      if (text) break;
    }
  }
  const body = doc.body?.textContent ?? "";
  return {
    status: response.status,
    text,
    // A job taken down answers 404 or 410; a check from Indeed or Cloudflare answers 403, 429 or 503, or a page asking to verify.
    expired: response.status === 404 || response.status === 410 || /this job has expired|no longer available|המשרה (?:הזו )?(?:פגה|כבר לא זמינה|הסתיימה)/i.test(body),
    challenge: !text && ([403, 429, 503].includes(response.status) || /challenge-platform|cf-chl|just a moment|verify you are human|אימות/i.test(html)),
  };
}

// ---------- From the page to jobs ----------

const clean = (text) => (text ?? "").replace(/\s+/g, " ").trim();
const HYBRID = /hybrid|היברידי/i;
const REMOTE = /remote|work from home|מהבית|מרחוק/i;

/** "Hybrid work in Herzliya", "עבודה מהבית ב-ירושלים" -> { location: "Herzliya", hybrid, remote }. */
export function splitLocation(text) {
  const value = clean(text);
  const hybrid = HYBRID.test(value);
  const remote = !hybrid && REMOTE.test(value);
  const place = value
    .replace(/^(?:hybrid(?: work| remote)?|remote|work from home|היברידי(?:ת)?|עבודה (?:היברידית|מהבית|מרחוק))\s*(?:in|ב-?)?\s*/i, "")
    .replace(/\s*\+\s*\d+\s*(?:locations?|מיקומים|מקומות)(?:\s*נוספים)?$/i, "");
  return { location: /^(?:remote|israel|ישראל)$/i.test(place) ? "" : place, hybrid, remote };
}

/** "Posted 3 days ago", "Just posted", "פורסמה לפני 3 ימים" -> a time, or null. */
export function indeedWhen(text, now = Date.now()) {
  const value = clean(text);
  if (!value) return null;
  if (/just posted|today|הרגע|זה עתה/i.test(value)) return now;
  const days = value.match(/(\d+)\+?\s*days?\s*ago/i);
  if (days) return now - Number(days[1]) * 86_400_000;
  const hours = value.match(/(\d+)\+?\s*hours?\s*ago/i);
  if (hours) return now - Number(hours[1]) * 3_600_000;
  return whenFrom(value.replace(/\+/g, ""), now);
}

const LABELS = /^(?:job type|סוג (?:המשרה|משרה)|salary|שכר)[:\s]*/i;

/**
 * The jobs from what readIndeedPage found, as stored: the page's data first, the cards for what it lacks.
 * Only Israel's site (il.indeed.com) keeps every job; on another Indeed, jobs outside Israel are left out.
 */
export function indeedJobs(page, isInIsrael = () => true) {
  const host = /(?:^|\.)indeed\.com$/.test(page.host ?? "") ? page.host : "il.indeed.com";
  const byKey = new Map();
  for (const card of page.cards ?? []) if (card.jk) byKey.set(card.jk, { ...card });
  for (const raw of page.raw ?? []) {
    if (!raw.jk || raw.expired) continue;
    const card = byKey.get(raw.jk) ?? {};
    // Both lists of attributes, without repeating one.
    const attributes = [...new Set([...(raw.attributes ?? []), ...(card.attributes ?? [])])];
    byKey.set(raw.jk, { ...card, ...Object.fromEntries(Object.entries(raw).filter(([, value]) => value !== "" && value !== null)), attributes });
  }

  const jobs = [];
  for (const [jk, item] of byKey) {
    const title = clean(item.title);
    if (!title) continue;
    const attributes = (item.attributes ?? []).map(clean).filter(Boolean);
    const place = splitLocation(item.location);
    const workModel = `${item.workModel ?? ""} ${attributes.join(" ")}`;
    const hybrid = place.hybrid || HYBRID.test(workModel);
    const remote = !hybrid && (Boolean(item.remote) || place.remote || REMOTE.test(workModel));
    if (!host.startsWith("il.") && !remote && !isInIsrael(item.location ?? "")) continue;
    // The full description when the job is open beside the list, otherwise the list's short summary.
    const full = page.open?.text && (page.open.jk === jk || (!page.open.jk && clean(page.open.title) === title)) ? tidy(page.open.text) : "";
    const snippet = /<\w/.test(item.snippet ?? "") ? htmlToText(item.snippet) : tidy(item.snippet ?? "");
    const salary = clean(item.salary) || attributes.find((value) => /₪|\$|ש"ח|לשעה|per (?:hour|month|year)|בחודש/.test(value)) || "";
    const types = attributes.filter((value) => value !== salary && !HYBRID.test(value) && !REMOTE.test(value)).map((value) => value.replace(LABELS, ""));
    const text = full || tidy([snippet, ...attributes].filter(Boolean).join("\n"));
    const url = `https://${host}/viewjob?jk=${encodeURIComponent(jk)}`;
    jobs.push({
      id: `indeed:${jk}`,
      title,
      ...boardCompany(clean(item.company), text),
      location: place.location,
      remote,
      hybrid,
      url,
      applyUrl: url,
      postedAt: item.pubDate || indeedWhen(item.age),
      text,
      notes: [salary ? `שכר: ${salary}` : "", types.length ? `סוג משרה: ${[...new Set(types)].join(", ")}` : ""].filter(Boolean),
      summaryOnly: !full,
      companyKey: INDEED_KEY,
    });
  }
  return jobs;
}

/**
 * The jobs to store after reading a page, given the stored Indeed jobs (id -> job) and the tracks.
 * A job seen again keeps the day it was found and the longer of its texts (a full description isn't
 * replaced by a summary). `facts` turns a job into its facts (extractFacts).
 * Returns { save, remove, added, again }: `remove` are untracked jobs not seen for INDEED_FORGET_DAYS.
 */
export function mergeIndeed(found, stored, tracks, facts, now = Date.now()) {
  const save = [];
  const added = [];
  const again = [];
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
      foundAt: old.foundAt ?? now,
      postedAt: old.postedAt ?? job.postedAt,
      seenAt: now,
      // A job whose page said it was taken down stays closed, even if a list still shows it.
      closed: Boolean(old.goneAt),
    };
    next.facts = facts(next);
    save.push(next);
    again.push(next);
  }
  const seenIds = new Set(found.map(({ id }) => id));
  const tracked = (id) => tracks.has(id) && tracks.get(id).status !== "skipped";
  const remove = [...stored.values()]
    .filter((job) => !seenIds.has(job.id) && !tracked(job.id) && now - (job.seenAt ?? job.foundAt ?? 0) > INDEED_FORGET_DAYS * 86_400_000)
    .map(({ id }) => id);
  return { save, remove, added, again };
}
