// Readers for the companies in lib/own-list.js: Haredi-sheet companies whose jobs are on their own sites.
// Each site is built differently, so each has its own small reader; all of them are GETs of public pages,
// without cookies, and nothing is sent. Only jobs in Israel are kept. The page of a new job is read once
// (at most MAX_DETAILS a site in one scan; the rest come in the next scans). `pageText(html, url, title)`
// is the extension's reader of a job page (jobPageText in lib/site-jobs.js, run where a DOM exists);
// sources.js passes it, since the background worker can't parse HTML itself.
import { checkResponse } from "./filtered.js";
import { isInIsrael } from "./places.js";
import { htmlToText, tidy } from "./text.js";

const PAUSE_MS = 800;
const MAX_DETAILS = 40;

const pause = () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
async function getText(url) {
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(30_000) });
  checkResponse(response, url);
  return response.text();
}
const time = (value) => (value ? new Date(value).getTime() || null : null);
const decode = (text) =>
  (text ?? "").replace(/&(#x?[\da-f]+|quot|amp|lt|gt|apos|nbsp);/gi, (whole, name) => {
    const named = { quot: '"', amp: "&", lt: "<", gt: ">", apos: "'", nbsp: " " }[name.toLowerCase()];
    if (named) return named;
    return String.fromCodePoint(/^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
  });
const clean = (html) => decode(htmlToText(html ?? "")).replace(/\s+/g, " ").trim();

/** The JSON array that starts at `start` in a page (the "[" there), read up to its closing bracket. */
export function arrayAt(text, start) {
  let depth = 0;
  let quoted = false;
  for (let i = start; i < text.length; i++) {
    const char = text[i];
    if (quoted) {
      if (char === "\\") i++;
      else if (char === '"') quoted = false;
    } else if (char === '"') quoted = true;
    else if (char === "[" || char === "{") depth++;
    else if (char === "]" || char === "}") {
      depth--;
      if (!depth) return JSON.parse(text.slice(start, i + 1));
    }
  }
  return null;
}

/**
 * The listed jobs as stored jobs: [{ id, title, url, location, text?, postedAt? }] → jobs with `site:id` ids.
 * With `withPage`, a new job's own page is read for its full text; a stored one is returned as listed.
 */
async function detailed(listed, site, known, pageText, withPage = true) {
  const jobs = [];
  let details = 0;
  for (const job of listed) {
    const id = `${site}:${job.id}`;
    const base = { id, title: job.title, location: job.location ?? "", url: job.url, applyUrl: job.applyUrl ?? job.url, postedAt: job.postedAt ?? null };
    if (known.has(id) || !withPage) {
      jobs.push({ ...base, text: tidy(job.text ?? "") });
      continue;
    }
    // Left for the next scan: not stored now, so it is still new then.
    if (details >= MAX_DETAILS) continue;
    details++;
    try {
      const text = await pageText(await getText(job.url), job.url, job.title);
      jobs.push({ ...base, text: tidy([job.text, text].filter(Boolean).join("\n")) });
    } catch (error) {
      console.warn(job.url, error);
      jobs.push({ ...base, text: tidy(job.text ?? "") });
    }
    await pause();
  }
  return jobs;
}

// SolarEdge (Drupal over Comeet): the page filtered to Israel holds every opening in drupalSettings.positions,
// by country → field → city; a job's page is "?position=comeet-<id>".
const SOLAREDGE = "https://corporate.solaredge.com/en/careers/open-positions";
export function solaredgeList(html) {
  const json = html.match(/<script[^>]*data-drupal-selector="drupal-settings-json"[^>]*>(.*?)<\/script>/s)?.[1];
  if (!json) throw new Error("SolarEdge: no positions data");
  const israel = JSON.parse(json).positions?.Israel ?? {};
  const listed = [];
  for (const [field, cities] of Object.entries(israel))
    for (const [city, positions] of Object.entries(cities))
      for (const position of positions)
        listed.push({
          // As in the address, so an open job page finds its stored job (jobForPage in autofill-panel.js).
          id: `comeet-${position.clean_pid}`,
          title: position.pname.trim(),
          location: `${city}, Israel`,
          url: `${SOLAREDGE}?position=comeet-${position.clean_pid}`,
          text: field,
        });
  return listed;
}

// monday.com (over Ashby, which NetFree blocks): the careers page holds every opening as
// "positions":[{ name, uid, department, location: { name, city } }]; a job's page is /careers/<uid>.
export function mondayList(html) {
  const start = html.indexOf('"positions":[');
  if (start < 0) throw new Error("monday: no positions data");
  return (arrayAt(html, start + '"positions":'.length) ?? [])
    .filter(({ location }) => isInIsrael([location?.name, location?.city].filter(Boolean).join(", ")))
    .map((position) => ({
      id: position.uid,
      title: position.name.trim(),
      location: [position.location.city || position.location.name, "Israel"].join(", "),
      url: `https://monday.com/careers/${position.uid}`,
      text: position.department ?? "",
    }));
}

// Redis (over Ashby, which NetFree blocks): the openings page holds each job as an escaped JSON object
// { department, location, pathname, region, title }; the pathname ends in the job's id.
export function redisList(html) {
  const text = html.replace(/\\"/g, '"');
  const listed = [];
  for (const [object] of text.matchAll(/\{"compensationSummary":[^{}]*?"title":"[^"]*"\}/g)) {
    let job;
    try {
      job = JSON.parse(object);
    } catch {
      continue;
    }
    if (!job.pathname || !isInIsrael(job.location ?? "")) continue;
    listed.push({
      id: job.pathname.match(/([\da-f]{8}-[\da-f-]{27})\/?$/)?.[1] ?? job.pathname,
      title: job.title.trim(),
      location: job.location,
      url: new URL(job.pathname, "https://redis.io/").href,
      text: job.department ?? "",
    });
  }
  return listed;
}

// Hyp (WordPress): every opening is written in the page, as <li class="position_is_open"> with the title
// in an <h2> and the whole description after it. They are mostly in Yavne ("מיקום משרה: יבנה").
const HYP = "https://hyp.co.il/career-in-hyp/";
export function hypList(html) {
  const listed = new Map();
  const parts = html.split('<li class="position_is_open">').slice(1);
  for (let part of parts) {
    // The last one runs on into the rest of the page: cut it at the application form.
    part = part.split(/<form|id="form"/)[0];
    const title = clean(part.match(/<h2[^>]*>(.*?)<\/h2>/s)?.[1]);
    if (!title || listed.has(title)) continue;
    const body = part.replace(/<span class="(?:moreinfo|append)">.*?<\/span><\/span>|<span class="moreinfo">.*?<\/span>/gs, " ");
    // Line by line, so the place ends with its own line.
    const text = decode(htmlToText(body.replace(/<\/(?:p|li|h2|div)>|<br\s*\/?>/g, "$&\n")))
      .split("\n")
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
    const place = text.match(/מיקום (?:ה)?משרה:\s*([^\n.,;]+)/)?.[1]?.trim();
    // No id in the page: the title stands for the job.
    let hash = 0;
    for (const char of title) hash = (hash * 31 + char.codePointAt(0)) >>> 0;
    listed.set(title, { id: hash.toString(36), title, location: place || "יבנה", url: `${HYP}#careercontainer`, text });
  }
  return [...listed.values()];
}

// Compie (Next.js): the jobs page holds every opening in __NEXT_DATA__ (props.pageProps.jobs), with the whole
// text; there is no page per job, and one applies by email to the recruiter named in the job.
const COMPIE = "https://www.compie.co.il/he/work/jobs/";
const COMPIE_PLACES = /(ירושלים|מודיעין|תל אביב|השרון|הצפון|צפון|הדרום|דרום|המרכז|מרכז|השפלה|חיפה|פתח תקווה|רמת גן|הרצליה|נתניה|ראשון לציון|רחובות|באר שבע)/;
export function compieList(html) {
  const json = html.match(/<script id="__NEXT_DATA__"[^>]*>(.*?)<\/script>/s)?.[1];
  if (!json) throw new Error("Compie: no page data");
  const jobs = JSON.parse(json).props?.pageProps?.jobs ?? [];
  return jobs.map((job) => {
    const title = job.title.replace(/\s+/g, " ").replace(/[!\s]+$/, "").trim();
    const about = (job.AboutTheRole ?? []).map((part) => part.Paragraph ?? "").filter(Boolean);
    const needs = (job.uWillDo ?? []).map((item) => `• ${item.description}`);
    const email = job.coordinatorEmail ?? job.coordinators?.[0]?.email;
    return {
      id: String(job.id),
      title,
      location: title.match(COMPIE_PLACES)?.[1] ?? "",
      url: COMPIE,
      postedAt: time(job.published_at),
      text: [job.ShortTextForSharing, ...about, needs.length ? "דרישות:" : "", ...needs, email ? `להגשת קורות חיים: ${email}` : ""].filter(Boolean).join("\n"),
    };
  });
}

// Qualitest (SAP SuccessFactors): the search for Israel lists 25 jobs a page ("startrow"), each a
// <tr class="data-row"> with title link, place ("Petach-. Tikva, IL") and date.
const QUALITEST = "https://careers.quality-ai.com";
const QUALITEST_SEARCH = `${QUALITEST}/search/?q=&locationsearch=Israel`;
export function qualitestList(html) {
  const listed = [];
  for (const row of html.split('<tr class="data-row">').slice(1)) {
    const link = row.match(/<a href="([^"]+)" class="jobTitle-link">([^<]+)</);
    if (!link) continue;
    const location = clean(row.match(/<span class="jobLocation">([^<]*)</)?.[1]).replace(/-\.\s*/g, " ");
    if (!/,\s*IL$|Israel/i.test(location)) continue;
    const url = new URL(decode(link[1]), QUALITEST).href;
    listed.push({
      id: url.match(/\/(\d+)\/?$/)?.[1] ?? url,
      title: decode(link[2]).replace(/^\d+\s*-\s*/, "").trim(),
      location: location.replace(/,\s*IL$/, ", Israel"),
      url,
      postedAt: time(row.match(/<span class="jobDate">([^<]+)</)?.[1]?.trim()),
    });
  }
  return listed;
}
export const qualitestTotal = (html) => Number(html.match(/Results <b>[^<]*<\/b> of <b>(\d+)/)?.[1]) || 0;

const READ = {
  async solaredge(company, known, pageText) {
    return detailed(solaredgeList(await getText(company.id)), "solaredge", known, pageText);
  },
  async monday(company, known, pageText) {
    return detailed(mondayList(await getText(company.id)), "monday", known, pageText);
  },
  async redis(company, known, pageText) {
    return detailed(redisList(await getText(company.id)), "redis", known, pageText);
  },
  async hyp(company, known, pageText) {
    return detailed(hypList(await getText(company.id)), "hyp", known, pageText, false);
  },
  async compie(company, known, pageText) {
    return detailed(compieList(await getText(company.id)), "compie", known, pageText, false);
  },
  async qualitest(company, known, pageText) {
    const listed = [];
    for (let row = 0, total = 1; row < total && row < 250; row += 25) {
      const html = await getText(`${QUALITEST_SEARCH}&startrow=${row}`);
      total = qualitestTotal(html);
      const page = qualitestList(html);
      if (!page.length) break;
      listed.push(...page);
      if (row + 25 < total) await pause();
    }
    return detailed([...new Map(listed.map((job) => [job.id, job])).values()], "qualitest", known, pageText);
  },
};

/** Reads one company of lib/own-list.js. */
export async function readOwn(company, known, pageText) {
  const read = READ[company.site];
  if (!read) throw new Error(`No reader for ${company.site}`);
  return read(company, known, pageText);
}
