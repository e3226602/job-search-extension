// The careers sites of the IT staffing and services companies in the employment-terms sheet (lib/terms.js),
// read as sources (her request, 15.12.2026): their jobs are collected, and the card's button opens the job on
// the company's own site. A job of theirs seen on a board (Jobify360, Drushim) leads to the same job here
// (applyTarget in panel.js finds it by the company's name). The list of companies is in lib/agency-list.js.
// Each site is built differently, so each has its own small reader. Everything is a GET of public pages,
// without cookies; nothing is sent to the sites. Only the pages of new jobs are read, at most
// MAX_DETAILS a site in one scan; the rest come in the next scans.
// Her places (15.12.2026): Jerusalem and the Shfela; where a site can filter by region, only those are read.
import { checkResponse } from "./filtered.js";
import { drushimJob } from "./job-boards.js";
import { htmlToText, termsRegex, tidy } from "./text.js";

const PAUSE_MS = 800;
const MAX_DETAILS = 60;
const MAX_PAGES = 25;

const pause = () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
async function getResponse(url) {
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(30_000) });
  checkResponse(response, url);
  return response;
}
const getText = async (url) => (await getResponse(url)).text();
/** A page in an older Hebrew encoding (Razel's site is windows-1255). */
const getEncoded = async (url, encoding) => new TextDecoder(encoding).decode(await (await getResponse(url)).arrayBuffer());
/** JSON, and for WordPress's REST API the number of pages it has. */
async function getJson(url) {
  const response = await getResponse(url);
  return { data: await response.json(), pages: Number(response.headers.get("X-WP-TotalPages")) || 1 };
}
const time = (value) => (value ? new Date(value).getTime() || null : null);
const clean = (html) => htmlToText(html ?? "").replace(/\s+/g, " ").trim();
// Her places, for sites whose region is only in the text or does not cover the Shfela.
// Whole words only, and Modiin only by its full name: alone, "מודיעין" is also intelligence ("מודיעין עסקי" = BI).
export const HER_PLACES = termsRegex(["ירושלים", "מודיעין עילית", "מודיעין מכבים רעות", "מודיעין-מכבים-רעות", "בית שמש", "ביתר עילית", "ביתר", "לוד", "רמלה", "רחובות", "ראשון לציון", "נס ציונה", "יבנה", "גדרה", "מבשרת ציון", "מעלה אדומים", "שפלה", "השפלה"]);
/** "29/11/2026" → a time. */
const dayMonthYear = (text) => {
  const [, day, month, year] = (text ?? "").match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/) ?? [];
  return year ? new Date(Number(year), Number(month) - 1, Number(day)).getTime() : null;
};
/** Undoes the HTML escaping of JSON written into a page (HMS). */
const unescapeHtml = (text) =>
  text.replace(/&(#x?[\da-f]+|quot|amp|lt|gt|apos|nbsp);/gi, (whole, name) => {
    const named = { quot: '"', amp: "&", lt: "<", gt: ">", apos: "'", nbsp: " " }[name.toLowerCase()];
    if (named) return named;
    return String.fromCodePoint(/^#x/i.test(name) ? parseInt(name.slice(2), 16) : Number(name.slice(1)));
  });
const joined = (...places) => [...new Set(places.map((place) => (place ?? "").trim()).filter(Boolean))].join(", ");

/**
 * The listed jobs as stored jobs: [{ id, title, url, location, text?, postedAt? }] → jobs with `prefix:id`.
 * `page(html)` gives a job's full text from its own page, read only for a new job; without it the list's
 * text is all. A job already stored is returned as listed, since only its id matters then.
 */
async function detailed(listed, { page, prefix }, known) {
  const jobs = [];
  let details = 0;
  for (const job of listed) {
    const id = `${prefix}:${job.id}`;
    const base = { id, title: job.title, location: job.location ?? "", url: job.url, applyUrl: job.applyUrl ?? job.url, postedAt: job.postedAt ?? null, updatedAt: job.updatedAt ?? null };
    if (known.has(id) || !page) {
      jobs.push({ ...base, text: tidy(job.text ?? "") });
      continue;
    }
    // Left for the next scan: not stored now, so it is still new then.
    if (details >= MAX_DETAILS) continue;
    details++;
    try {
      // A page reader gives the text, or { text, postedAt } when the page has a date.
      const read = page(await getText(job.url));
      const { text, postedAt } = typeof read === "string" ? { text: read } : read;
      jobs.push({ ...base, postedAt: base.postedAt ?? postedAt ?? null, text: tidy([job.text, text].filter(Boolean).join("\n")) });
    } catch (error) {
      console.warn(job.url, error);
      jobs.push({ ...base, text: tidy(job.text ?? "") });
    }
    await pause();
  }
  return jobs;
}

/** Reads list pages (`list(html, address)` → listed jobs), then the jobs as in `detailed`. */
async function readPages({ pages, list, fetched = new Map(), ...rest }, known) {
  const found = new Map();
  for (const address of pages) {
    const html = fetched.get(address) ?? (await getText(address));
    for (const job of list(html, address)) if (!found.has(job.id)) found.set(job.id, job);
    if (!fetched.has(address)) await pause();
  }
  return detailed([...found.values()], rest, known);
}

/** All the posts of a WordPress REST list (`url` with its filters), 100 a page. */
async function wordpressAll(url) {
  const posts = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const { data, pages } = await getJson(`${url}&per_page=100&page=${page}`);
    posts.push(...data);
    if (page >= pages || !data.length) break;
    await pause();
  }
  return posts;
}

// ---------- אלעד מערכות: careers.eladsoft.com ----------
// A WordPress site. /jobs/?area=<region>&pg=<n> lists 10 jobs a page (in the HTML), each with its number,
// category and region; the city is in an HTML comment. The job page has the text in .job-description and
// a Contact Form 7 form (name, email, phone, CV), filled by the extension's autofill.

const ELAD = "https://careers.eladsoft.com";
// 60 = "ירושלים יו"ש", 50 = "השפלה".
const ELAD_AREAS = [60, 50];

/** The jobs of one list page of Elad's site. */
export function eladList(html) {
  return html
    .split(/<article class="job-card/)
    .slice(1)
    .map((card) => {
      const [, url, number] = card.match(/href="(https:\/\/careers\.eladsoft\.com\/jobs\/(\d+)\/?)"/) ?? [];
      const title = clean(card.match(/aria-label="קישור לעמוד המשרה:\s*([^"]*)"/)?.[1] ?? card.match(/class="job-title">([\s\S]*?)<\/h3>/)?.[1]);
      const category = clean(card.match(/job-category\/[^"]*"[^>]*>([\s\S]*?)<\/a>/)?.[1]);
      const city = clean(card.match(/class="job-location"[^>]*>([\s\S]*?)<\/a>/)?.[1]);
      const area = clean(card.match(/\?area=\d+"[^>]*>([\s\S]*?)<\/a>/)?.[1]).replace(/\s*יו"ש$/, "");
      return { id: number, title, url, location: joined(city, area), text: category ? `תחום: ${category}` : "" };
    })
    .filter(({ id, title, url }) => id && title && url);
}

/** The number of list pages, from the paging links ("?pg=11"). */
export function lastPage(html) {
  const numbers = [...html.matchAll(/\bpg=(\d+)/g)].map((match) => Number(match[1]));
  return Math.min(Math.max(1, ...numbers), MAX_PAGES);
}

/** The text of an Elad job page: from the job's number to the form. */
export function eladPage(html) {
  const start = html.indexOf("job-description");
  if (start < 0) return "";
  const form = html.indexOf("job-form-container", start);
  const end = form > start ? html.lastIndexOf("<", form) : html.length;
  return htmlToText(`<div class="${html.slice(start, end)}`.replace(/<!--[\s\S]*?-->/g, ""));
}

async function readElad(known) {
  const pages = [];
  const fetched = new Map();
  for (const area of ELAD_AREAS) {
    const first = `${ELAD}/jobs/?area=${area}`;
    fetched.set(first, await getText(first));
    await pause();
    for (let number = 1; number <= lastPage(fetched.get(first)); number++) pages.push(number === 1 ? first : `${first}&pg=${number}`);
  }
  return readPages({ pages, list: eladList, page: eladPage, prefix: "elad", fetched }, known);
}

// ---------- קונסיסט: consist.co.il/jobs ----------
// One page with all its jobs (about a dozen) and their full text; each job has its own address ?job=<id>
// and a form on the page (name, email, phone, CV). Regions are only צפון/מרכז/ירושלים/דרום: all are read,
// the city is in the text ("מיקום המשרה: תל אביב").

/** The jobs on Consist's page. */
export function consistList(html) {
  return html
    .split(/<div class="job-item/)
    .slice(1)
    .map((item) => {
      const id = item.match(/data-jobid="(\d+)"/)?.[1];
      const title = clean(item.match(/שם המשרה:\s*<strong>([\s\S]*?)<\/strong>/)?.[1]);
      const region = clean(item.match(/class="job-location">([\s\S]*?)<\/span>/)?.[1]);
      const body = item.match(/<span class="text">([\s\S]*?)<\/span>\s*<div class="contour/)?.[1] ?? item.match(/<span class="text">([\s\S]*?)<\/span>/)?.[1] ?? "";
      const text = htmlToText(body);
      const city = text.match(/מיקום המשרה:\s*([^\n]+)/)?.[1];
      return { id, title, url: `https://www.consist.co.il/jobs/?job=${id}`, location: joined(city, region), text };
    })
    .filter(({ id, title }) => id && title);
}

const readConsist = async (known) => detailed(consistList(await getText("https://www.consist.co.il/jobs/")), { prefix: "consist" }, known);

// ---------- קומבלק: comblack.co.il ----------
// WordPress; its jobs are the post type "careers" in the REST API, with the full text and a region
// ("area"). The job page has the company's own form (name, phone, email, CV).
const COMBLACK_AREAS = { 111: "ירושלים", 108: "השפלה" };

/** ComBlack's posts from its REST API as listed jobs. */
export function comblackJobs(posts) {
  return posts.map((post) => ({
    id: String(post.id),
    title: clean(post.title?.rendered),
    url: post.link,
    location: joined(...(post.area ?? []).map((area) => COMBLACK_AREAS[area])),
    postedAt: time(post.date_gmt ? `${post.date_gmt}Z` : post.date),
    text: htmlToText(post.content?.rendered ?? ""),
  }));
}

async function readComblack(known) {
  const posts = await wordpressAll(`https://comblack.co.il/wp-json/wp/v2/careers?area=${Object.keys(COMBLACK_AREAS).join(",")}&_fields=id,link,title,content,date,date_gmt,area`);
  return detailed(comblackJobs(posts), { prefix: "comblack" }, known);
}

// ---------- פרולוג'יק: prologic.co.il ----------
// The jobs page leads to a page for each field (a.ph-job); each field's page lists its jobs with their full
// text and a form. No region: the place is only in the text. About 60 jobs, so all are read.
const PROLOGIC = "https://www.prologic.co.il";

/** The fields' pages linked from the jobs page. */
export const prologicFields = (html) =>
  [...new Set([...html.matchAll(/<a[^>]*class="ph-job"[^>]*href="([^"]+)"|<a[^>]*href="([^"]+)"[^>]*class="ph-job"/g)].map((match) => new URL(match[1] ?? match[2], PROLOGIC).href))];

/** The jobs on one field's page. */
export function prologicList(html, address) {
  return html
    .split(/<div class="allJobsContentHolder/)
    .slice(1)
    .map((item) => {
      const href = item.match(/<a href="([^"]+)"/)?.[1];
      const url = href ? new URL(href, address).href : "";
      const id = item.match(/name="cmsId"[^>]*value="(\d+)"|value="(\d+)"[^>]*name="cmsId"/)?.slice(1).find(Boolean) ?? decodeURIComponent(url.split("/").pop() ?? "");
      const title = clean(item.match(/class="allJobsTitle">([\s\S]*?)<\/div>/)?.[1]);
      const text = htmlToText(item.match(/class="allJobsDescription">([\s\S]*?)<div class="allJobsSendCV/)?.[1] ?? "");
      return { id, title, url, text };
    })
    .filter(({ id, title, url }) => id && title && url);
}

async function readPrologic(known) {
  const fields = prologicFields(await getText(`${PROLOGIC}/High-tech-jobs`));
  await pause();
  return readPages({ pages: fields, list: prologicList, prefix: "prologic" }, known);
}

// ---------- גב מערכות: gav.co.il ----------
// WordPress (Elementor + JetEngine). The REST API lists the jobs ("jobs", region "areas") but without
// text; the job page has place, description, requirements and the publishing date in Elementor widgets.
// Its form has reCAPTCHA, so sending it stays with her.
const GAV_AREAS = { 80: "ירושלים", 41: "ירושלים", 56: "השפלה" };

/** GAV's REST posts as listed jobs. Some links are broken ("NaN7%9e…"): then the post's short address. */
export function gavJobs(posts) {
  return posts.map((post) => ({
    id: String(post.id),
    title: clean(post.title?.rendered),
    url: /NaN/.test(post.link ?? "") || !post.link ? `https://gav.co.il/?p=${post.id}` : post.link,
    location: joined(...(post.areas ?? []).map((area) => GAV_AREAS[area])),
    postedAt: time(post.date_gmt ? `${post.date_gmt}Z` : post.date),
  }));
}

/** The text of a GAV job page: from "מיקום המשרה" to the publishing date. */
export function gavPage(html) {
  const start = html.indexOf("מיקום המשרה:");
  if (start < 0) return "";
  const end = html.indexOf("תאריך פרסום", start);
  return htmlToText(html.slice(html.lastIndexOf("<", start), end > start ? end : start + 20_000));
}

async function readGav(known) {
  const posts = await wordpressAll(`https://gav.co.il/wp-json/wp/v2/jobs?areas=${[...new Set(Object.keys(GAV_AREAS))].join(",")}&_fields=id,link,title,date,date_gmt,areas`);
  return detailed(gavJobs(posts), { page: gavPage, prefix: "gav" }, known);
}

// ---------- מטריקס: matrix.co.il/jobs ----------
// WordPress. The jobs page links to about 20 fields (/jobs/משרות/<field>/); each field's page lists all its
// jobs with their full text and regions ("גוש דן, השפלה, ירושלים יו"ש"). Jobs in Jerusalem or the Shfela
// are kept. The form on the site asks for an email and a CV. (The older source "Matrix – משרדי ממשלה", a
// "site" in lib/companies.js, reads one field of these; the same job from both is one card.)
const MATRIX = "https://www.matrix.co.il/jobs/";

/** The fields' pages linked from Matrix's jobs page. */
export const matrixFields = (html) =>
  [...new Set([...html.matchAll(/href="(https:\/\/www\.matrix\.co\.il\/jobs\/(?:משרות|%D7%9E%D7%A9%D7%A8%D7%95%D7%AA)\/[^/"]+\/)"/gi)].map((match) => match[1]))];

/** The jobs on one of Matrix's field pages, in her places. */
export function matrixList(html) {
  return html
    .replace(/<!--[\s\S]*?-->/g, "")
    .split(/<div class="job-item"/)
    .slice(1)
    .map((item) => {
      const id = item.match(/job-id="(\d+)"/)?.[1];
      const [, url, title] = item.match(/class="job-title"><a href="([^"]+)">([\s\S]*?)<\/a>/) ?? [];
      const areas = clean(item.match(/class="job-areas">([\s\S]*?)<\/b>/)?.[1]).replace(/\s*יו"ש/g, "");
      const after = item.split(/class="job-areas">[\s\S]*?<\/b>/)[1] ?? "";
      const text = htmlToText(after.split(/<div class="job-buttons/)[0]);
      return { id, title: clean(title), url, location: areas, text };
    })
    .filter(({ id, title, url, location }) => id && title && url && /ירושלים|השפלה/.test(location));
}

async function readMatrix(known) {
  const fields = matrixFields(await getText(MATRIX));
  await pause();
  return readPages({ pages: fields, list: matrixList, prefix: "matrix" }, known);
}

// ---------- נס: ness-tech.co.il/careers ----------
// An Angular site with an open JSON API: all jobs in one GET, with the full text and up to six regions
// (60 = ירושלים והסביבה, 50 = השפלה, 71 = כל הארץ). A job is kept in those regions, or when its text names
// one of her places (a "center" job in Jerusalem). Its form: name, email, CV.
const NESS = "https://www.ness-tech.co.il/careers";
const NESS_AREAS = new Set(["50", "60", "71"]);

/** Ness's jobs from its API, in her places. */
export function nessJobs(data) {
  return (data?.allOrderDetailsList ?? [])
    .map((raw) => ({ raw, text: htmlToText(raw.posDescription ?? "") }))
    .filter(({ raw, text }) => [1, 2, 3, 4, 5, 6].some((n) => NESS_AREAS.has(String(raw[`orderArea${n}`]))) || HER_PLACES.test(text))
    .map(({ raw, text }) => ({
      id: String(raw.index),
      title: clean(raw.title),
      url: `${NESS}/job/${raw.index}`,
      location: (raw.posLocation ?? "").replace(/^אזור\s+/, ""),
      updatedAt: dayMonthYear(raw.lastUpdated),
      text: tidy([raw.subProfName ? `תחום: ${raw.profName ?? ""} / ${raw.subProfName}` : "", text].filter(Boolean).join("\n")),
    }));
}

const readNess = async (known) => detailed(nessJobs((await getJson(`${NESS}/api/Careers/GetAllItems`)).data), { prefix: "ness" }, known);

// ---------- G-NESS (Ness's subsidiary): g-ness.co.il/משרות ----------
// WordPress with a jobs plugin whose REST route gives every opening at once (90 on 16.12.2026), each with its
// region ("work_area": ירושלים, השפלה, גוש דן...). No page per job: the card opens the list.
const GNESS = "https://g-ness.co.il/%D7%9E%D7%A9%D7%A8%D7%95%D7%AA/";
const GNESS_AREAS = /ירושלים|השפלה|שפלה/;
export function gnessJobs(list) {
  return (Array.isArray(list) ? list : [])
    .filter((raw) => GNESS_AREAS.test(`${raw.work_area ?? ""} ${raw.location ?? ""}`) || HER_PLACES.test(`${raw.title ?? ""}\n${raw.description ?? ""}`))
    .map((raw) => ({
      id: String(raw.job_number ?? raw.id),
      title: clean(raw.title),
      url: GNESS,
      location: clean(raw.location || raw.work_area),
      postedAt: time(raw.posted_date) ?? dayMonthYear(raw.published_date),
      text: tidy([raw.description, raw.requirements ? `דרישות:\n${raw.requirements}` : "", raw.job_number ? `מספר משרה: ${raw.job_number}` : ""].filter(Boolean).join("\n")),
    }));
}
const readGness = async (known) => detailed(gnessJobs((await getJson("https://g-ness.co.il/wp-json/job-list/v1/jobs")).data), { prefix: "gness" }, known);

// ---------- HMS (הלפרין): hms.co.il/jobs ----------
// WordPress; the page holds all jobs as JSON from its jobs system (Hunter), HTML-escaped inside a <pre>.
// No page per job: the card opens the list, and the extension finds the job on it. Regions: 2 = Jerusalem;
// the Shfela has none of its own, so a job elsewhere is kept only when its text names one of her places.
const HMS = "https://hms.co.il/jobs/";
const HMS_REGIONS = { 1: "גוש דן", 2: "ירושלים", 3: "השרון", 4: "דרום", 5: "צפון" };

/** HMS's jobs from the JSON in its page, in her places. */
export function hmsJobs(html) {
  const json = html.match(/<pre>(\{[\s\S]*?\})<\/pre>/)?.[1];
  if (!json) return [];
  const results = JSON.parse(unescapeHtml(json))?.SearchEngineResult?.Results ?? [];
  return results
    .map((raw) => {
      const region = (raw.ExtendedProperties ?? []).find(({ PropertyName }) => PropertyName === "JobRegion")?.Value;
      const text = tidy([htmlToText(raw.Description ?? ""), raw.Requirements ? `דרישות:\n${htmlToText(raw.Requirements)}` : ""].filter(Boolean).join("\n\n"));
      return { id: String(raw.JobId), title: clean(raw.JobTitle), url: HMS, location: HMS_REGIONS[region] ?? "", text, region };
    })
    .filter(({ id, title, region, text }) => id && title && (String(region) === "2" || HER_PLACES.test(text)));
}

const readHms = async (known) => detailed(hmsJobs(await getText(HMS)), { prefix: "hms" }, known);

// ---------- אמן: aman.co.il/careers ----------
// WordPress; its REST API needs a key, so the HTML: /careers/all/ filtered by place (location[]), 10 a page,
// then each new job's page for the full text and its date (a JobPosting). The site's form also asks for a
// code sent by phone (otp), so sending stays with her.
const AMAN = "https://www.aman.co.il/careers/all/";
const AMAN_QUERY = "?location%5B0%5D=%D7%99%D7%A8%D7%95%D7%A9%D7%9C%D7%99%D7%9D&location%5B1%5D=%D7%A9%D7%A4%D7%9C%D7%94"; // ירושלים, שפלה

/** The jobs on one of Aman's list pages. */
export function amanList(html) {
  return html
    .split(/<article class="aman-job-card/)
    .slice(1)
    .map((card) => {
      const [, url, title] = card.match(/class="aman-job-card__title-link" href="([^"]+)">([\s\S]*?)<\/a>/) ?? [];
      const tags = [...card.matchAll(/class="aman-job-card__tag">([\s\S]*?)<\/li>/g)].map((match) => clean(match[1]));
      const id = tags.map((tag) => tag.match(/משרה\s+(\d+)/)?.[1]).find(Boolean) ?? url;
      const category = clean(card.match(/class="aman-job-card__category">([\s\S]*?)<\/p>/)?.[1]);
      return { id, title: clean(title), url, location: tags.filter((tag) => !/משרה\s+\d/.test(tag)).join(", "), text: category ? `תחום: ${category}` : "" };
    })
    .filter(({ id, title, url }) => id && title && url);
}

/** An Aman job page: its text, and the date from its JobPosting. */
export function amanPage(html) {
  const start = html.indexOf("elementor-widget-theme-post-content");
  const body = start < 0 ? "" : html.slice(start, html.indexOf("e-con-full", start) > start ? html.indexOf("e-con-full", start) : start + 20_000);
  const posted = html.match(/"datePosted"\s*:\s*"([^"]+)"/)?.[1];
  return { text: htmlToText(`<div class="${body}`), postedAt: time(posted) };
}

async function readAman(known) {
  const first = `${AMAN}${AMAN_QUERY}`;
  const html = await getText(first);
  await pause();
  const last = Math.min(Math.max(1, ...[...html.matchAll(/\/page\/(\d+)\//g)].map((match) => Number(match[1]))), MAX_PAGES);
  const pages = [first, ...Array.from({ length: last - 1 }, (_, index) => `${AMAN}page/${index + 2}/${AMAN_QUERY}`)];
  return readPages({ pages, list: amanList, page: amanPage, prefix: "aman", fetched: new Map([[first, html]]) }, known);
}

// ---------- רזאל: razel.co.il ----------
// An old shop system (windows-1255). Eight fields, 16 jobs a page (_startPRO4 = 1, 17, 33…), each with its
// text and number. No place at all, and only a few dozen jobs: all are read. Applying is by email
// (cv@razel.co.il, the job's number in the subject); the card opens the job's page.
const RAZEL = "http://www.razel.co.il/html5/";
const RAZEL_FIELDS = [9891, 9892, 9893, 9894, 9895, 9896, 14520, 10472];
const RAZEL_PAGE = 16;

/** The jobs on one of Razel's field pages. */
export function razelList(html) {
  return html
    .split(/<div class="productDiv/)
    .slice(1)
    .map((item) => {
      const [, href, id] = item.match(/class="productName" href="([^"]+?_ID=(\d+)[^"]*)"/) ?? item.match(/href="([^"]*ProLookup\.taf\?_ID=(\d+)[^"]*)"/) ?? [];
      const title = clean(item.match(/<span itemprop="name">([\s\S]*?)<\/span>/)?.[1]);
      const code = clean(item.match(/class="code">([\s\S]*?)<\/span>/)?.[1]);
      const text = htmlToText(item.match(/class="productDesDiv[^"]*">([\s\S]*?)<div class="productInfoDiv/)?.[1] ?? "");
      const url = href ? new URL(unescapeHtml(href), RAZEL).href : "";
      return { id, title, url, text: tidy([code ? `מספר משרה ברזאל: ${code} (הגשה במייל cv@razel.co.il)` : "", text].filter(Boolean).join("\n")) };
    })
    .filter(({ id, title, url }) => id && title && url);
}

async function readRazel(known) {
  const found = new Map();
  for (const field of RAZEL_FIELDS) {
    for (let start = 1; start < RAZEL_PAGE * MAX_PAGES; start += RAZEL_PAGE) {
      const listed = razelList(await getEncoded(`${RAZEL}sbs.taf?_id=${field}&sm=${field}&g=9177&did=8843&_startPRO4=${start}`, "windows-1255"));
      for (const job of listed) found.set(job.id, job);
      await pause();
      if (listed.length < RAZEL_PAGE) break;
    }
  }
  return detailed([...found.values()], { prefix: "razel" }, known);
}

// ---------- בינת: bynet.co.il ----------
// WordPress; all jobs are JSON in the page (#vacancies-data), with the full text. About 30, almost all in
// Gush Dan: all are read. A job opens in a window on the list (?fd=<number>), with a form.
const BYNET = "https://www.bynet.co.il/career/open-positions/";

/** Bynet's jobs from the JSON in its page. */
export function bynetJobs(html) {
  const json = html.match(/<script[^>]*id="vacancies-data"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  if (!json) return [];
  return JSON.parse(json).map((raw) => ({
    id: String(raw.order_id),
    title: clean(raw.description),
    url: `${BYNET}?fd=${raw.order_id}`,
    location: clean(raw.work_area || raw.living_area1).replace(/\s*יו"ש$/, ""),
    updatedAt: time(raw.update_date),
    text: tidy([raw.profession_name ? `תחום: ${raw.profession_name}` : "", htmlToText(raw.notes_text || raw.notes || "")].filter(Boolean).join("\n")),
  })).filter(({ id, title }) => id && title);
}

const readBynet = async (known) => detailed(bynetJobs(await getText(BYNET)), { prefix: "bynet" }, known);

// ---------- מילגם: milgam.co.il ----------
// WordPress; the REST API lists the jobs ("job") by place (term ids), with the description; the requirements
// are only on the job's page. Mostly service jobs, few in tech.
const MILGAM_PLACES = { 40: "ירושלים", 39: "מעלה אדומים", 46: "מטה יהודה", 52: "אפרת", 43: "בית אל", 60: "ראשון לציון", 63: "נס ציונה", 42: "רמלה", 45: "לוד", 36: "אשדוד", 50: "באר יעקב", 70: "מודיעין", 89: "שוהם", 47: "אור יהודה" };

/** Milgam's REST posts as listed jobs. */
export function milgamJobs(posts) {
  return posts.map((post) => ({
    id: String(post.id),
    title: clean(post.title?.rendered),
    url: post.link,
    location: joined(...(post.location ?? []).map((place) => MILGAM_PLACES[place])),
    postedAt: time(post.date_gmt ? `${post.date_gmt}Z` : post.date),
    text: htmlToText(post.content?.rendered ?? ""),
  }));
}

/** The requirements on a Milgam job page. */
export function milgamPage(html) {
  const start = html.search(/>\s*דרישות\s*<\/h2>/);
  if (start < 0) return "";
  const end = html.indexOf("submitCV", start);
  return htmlToText(`<div>דרישות:</div>${html.slice(html.indexOf("</h2>", start) + 5, end > start ? html.lastIndexOf("<div", end) : start + 5000)}`);
}

async function readMilgam(known) {
  const posts = await wordpressAll(`https://www.milgam.co.il/wp-json/wp/v2/job?location=${Object.keys(MILGAM_PLACES).join(",")}&_fields=id,link,title,content,date,date_gmt,location`);
  return detailed(milgamJobs(posts), { page: milgamPage, prefix: "milgam" }, known);
}

// ---------- Peax (לשעבר הורייזן): peax.co.il/career ----------
// The Hebrew page lists all jobs (about a dozen) with a short summary; the English page is empty. The full
// text is on the job's page (Contact Form 7 form there). Places are rarely given: all are read.
const PEAX = "https://peax.co.il/career/";

/** The jobs on Peax's list. */
export function peaxList(html) {
  const list = html.split(/id="careers-list"/)[1] ?? "";
  return list
    .split(/<div class="item /)
    .slice(1)
    .map((item) => {
      const [, url, title] = item.match(/<h3 class="title[^"]*"><a href="([^"]+)">([\s\S]*?)<\/a>/) ?? [];
      const meta = clean(item.match(/<p class="meta[^"]*">([\s\S]*?)<\/p>/)?.[1]);
      const place = / l321\b/.test(item.slice(0, 80)) ? "מרכז הארץ" : / l737\b/.test(item.slice(0, 80)) ? "באר שבע" : "";
      return { id: decodeURIComponent((url ?? "").replace(/\/$/, "").split("/").pop() ?? ""), title: clean(title), url, location: place, text: meta ? `תחום: ${meta}` : "" };
    })
    .filter(({ id, title, url }) => id && title && url);
}

/** The text of a Peax job page. */
export function peaxPage(html) {
  const start = html.indexOf('class="text editor');
  if (start < 0) return "";
  const end = html.indexOf("</article>", start);
  return htmlToText(`<div ${html.slice(start, end > start ? end : start + 20_000)}`);
}

const readPeax = async (known) => detailed(peaxList(await getText(PEAX)), { page: peaxPage, prefix: "peax" }, known);

// ---------- תגבור: tigbur.co.il ----------
// A general staffing company (drivers, call centers, health...): all 404 jobs come in one GET of its jobs
// call, with the text. Kept: Jerusalem and Rishon–Rehovot, in fields of computing and management. The job's
// page is built by JavaScript; it opens the job, and applying there is an upload or WhatsApp.
const TIGBUR = "https://tigbur.co.il/wp-admin/admin-ajax.php?action=tb_get_jobs&search=&job_region=&job_code=";
const TIGBUR_FIELDS = /IT|מחשב|מידע|תוכנה|פיתוח|הנדסה|טכנאות|TCM|ניהול|כלכלה|חשבונאות|data/i;

/** Tigbur's jobs, in her places and fields. */
export function tigburJobs(list) {
  return (Array.isArray(list) ? list : [])
    .filter((raw) => /ירושלים|ראשון|רחובות/.test(raw.region ?? "") && TIGBUR_FIELDS.test(raw.category ?? ""))
    .map((raw) => ({
      id: String(raw.id),
      title: clean(raw.header),
      url: `https://tigbur.co.il/new-offer-item/?id=${raw.id}`,
      location: clean(raw.region),
      postedAt: dayMonthYear(raw.date) ?? time(raw.date),
      text: tidy([raw.category ? `תחום: ${clean(raw.category)}` : "", htmlToText(raw.description ?? "")].filter(Boolean).join("\n")),
    }));
}

const readTigbur = async (known) => detailed(tigburJobs((await getJson(TIGBUR)).data), { prefix: "tigbur" }, known);

// ---------- TCM (של תגבור): tcm.co.il/jobs ----------
// A dozen jobs on one page with the full text, no page or number per job (the title is the key). Applying is
// by email (hidden by Cloudflare on the page) or the general form there.
const TCM = "https://tcm.co.il/jobs/";

/** The jobs on TCM's page. */
export function tcmList(html) {
  return html
    .split(/<details class="job-item/)
    .slice(1)
    .map((item) => {
      const title = clean(item.match(/<h3>([\s\S]*?)<\/h3>/)?.[1]);
      const line = clean(item.match(/<div class="job-info">[\s\S]*?<span>([\s\S]*?)<\/span>/)?.[1]);
      const body = htmlToText(item.match(/<div class="job-body">([\s\S]*?)<a [^>]*class="job-apply-btn/)?.[1] ?? item.match(/<div class="job-body">([\s\S]*)/)?.[1] ?? "");
      const place = line.match(/אזור\s+([^·]+)/)?.[1]?.trim() ?? "";
      return { id: title.toLowerCase().replace(/\s+/g, "-"), title, url: TCM, location: place, text: tidy([line, body].filter(Boolean).join("\n")) };
    })
    .filter(({ id, title }) => id && title);
}

const readTcm = async (known) => detailed(tcmList(await getText(TCM)), { prefix: "tcm" }, known);

// ---------- Companies whose only list is their page on Drushim ----------
// Drushim's company API gives all of a company's jobs in one GET, in the shape of its search API
// (drushimJob in lib/job-boards.js). Kept to jobs whose address is in Jerusalem (Drushim's regions 18–20),
// the Shfela (15–17), Judea and Samaria (36–41: Modiin Illit, Beitar), Modiin (8) or Lod (7). A job's
// "Zones" are where the employer also takes people from, not where the job is, so they are not used.
// The ids differ from the Drushim search's, so the two sources never take a job from each other; the same
// job from both becomes one card ("פורסמה גם ב").
const DRUSHIM_REGIONS = new Set([7, 8, 15, 16, 17, 18, 19, 20, 36, 37, 38, 39, 40, 41]);
// Taldor has two company pages there. Malam Team's own site is behind a Cloudflare check, Yael's was down
// (15.12.2026), Sysnet has no list (AMANET's group page has its jobs), Octali and SPL have no site of their own.
export const DRUSHIM_CODES = { unilink: [8275], taldor: [4179623, 7017], yael: [28853], malam: [2928568], amanet: [5642], octali: [22863], spl: [9651] };

/** A company's jobs from Drushim's company API, in her places. */
export function drushimCompanyJobs(data, prefix) {
  return (data?.Company?.Jobs ?? [])
    .filter((raw) => raw?.Code && !raw.JobInfo?.IsExpired)
    .filter((raw) => (raw.JobContent?.Addresses ?? []).some(({ RegionIds }) => (RegionIds ?? []).some((region) => DRUSHIM_REGIONS.has(Number(region)))))
    .map((raw) => ({ ...drushimJob(raw), id: `${prefix}:${raw.Code}` }));
}

async function readDrushimCompany(site) {
  const jobs = new Map();
  for (const code of DRUSHIM_CODES[site]) {
    const { data } = await getJson(`https://webapi.drushim.co.il/api/company/profile?companycode=${code}&companyname=x`);
    for (const job of drushimCompanyJobs(data, site)) jobs.set(job.id, job);
    await pause();
  }
  return [...jobs.values()];
}

// ---------- לוג-און תוכנה: b.log-on.com ----------
// A WordPress site. Its job search (a GET form: ?areas=<fields>&places=<regions>) writes the ids of the
// open jobs into the page (data-post-in); the "Ajax Load More" plugin then shows them through a GET to
// admin-ajax.php, which gives each job whole: title, field, years, place, description and requirements.
// So no job page needs reading. The sitemap also lists hundreds of old jobs whose pages stay up: not used.
// Applying is a form in a window on the job's page (name, email, CV; "מאשר/ת שליחת דיוור" comes checked).

const LOGON = "https://b.log-on.com";
const LOGON_SEARCH = `${LOGON}/%D7%97%D7%99%D7%A4%D7%95%D7%A9-%D7%9E%D7%A9%D7%A8%D7%95%D7%AA-%D7%91%D7%94%D7%99%D7%99%D7%98%D7%A7/`;
// 107 = ירושלים, 108 = שפלה, 376 = עבודה מהבית.
const LOGON_PLACES = "107,108,376";

/** The ids of the open jobs that a search page lists. */
export const logonIds = (html) => [...new Set((html.match(/data-post-in="([\d,]+)"/)?.[1] ?? "").split(",").filter(Boolean))];

/** The jobs in the plugin's answer (its `html`). */
export function logonJobs(html) {
  return (html ?? "")
    .split(/<div class="job">/)
    .slice(1)
    .map((card) => {
      const field = (label) => clean(card.match(new RegExp(`${label}:\\s*</span>([\\s\\S]*?)</li>`))?.[1]);
      const start = card.indexOf('class="desc"');
      const end = card.indexOf("job-footer");
      const body = start >= 0 ? htmlToText(`<div ${card.slice(start, end > start ? end : undefined)}`) : "";
      const area = field("תחום");
      const years = field("שנות נסיון");
      return {
        id: card.match(/data-job-id="(\d+)"/)?.[1],
        title: clean(card.match(/class="job-name">([\s\S]*?)<\/h2>/)?.[1]),
        url: card.match(/https:\/\/b\.log-on\.com\/job\/[^"&\s<>]+/)?.[0],
        location: field("מיקום").replace(/\s*,\s*/g, ", "),
        text: [area && `תחום: ${area}`, years && `שנות ניסיון: ${years}`, body].filter(Boolean).join("\n"),
      };
    })
    .filter(({ id, title, url }) => id && title && url);
}

async function readLogon(known) {
  const ids = logonIds(await getText(`${LOGON_SEARCH}?areas=&places=${encodeURIComponent(LOGON_PLACES)}`));
  // An empty list means the page changed, not that every job closed: fail, so nothing is closed.
  if (!ids.length) throw new Error("log-on.com: no job ids on the search page");
  const listed = [];
  for (let start = 0; start < ids.length && start < 100 * MAX_PAGES; start += 100) {
    await pause();
    const query = new URLSearchParams({
      action: "alm_get_posts", query_type: "standard", post_type: "job", post__in: ids.slice(start, start + 100).join(","),
      posts_per_page: "100", page: "0", theme_repeater: "jobs-repeater-v2.php", order: "DESC", orderby: "meta_value", meta_key: "openning_date",
    });
    const { data } = await getJson(`${LOGON}/wp-admin/admin-ajax.php?${query}`);
    listed.push(...logonJobs(data?.html));
  }
  if (!listed.length) throw new Error("log-on.com: the job list could not be read");
  return detailed(listed, { prefix: "logon" }, known);
}

// ---------- Readers by site ----------

const READERS = {
  elad: readElad,
  consist: readConsist,
  comblack: readComblack,
  prologic: readPrologic,
  gav: readGav,
  matrix: readMatrix,
  ness: readNess,
  gness: readGness,
  hms: readHms,
  aman: readAman,
  razel: readRazel,
  bynet: readBynet,
  milgam: readMilgam,
  peax: readPeax,
  tigbur: readTigbur,
  tcm: readTcm,
  logon: readLogon,
  ...Object.fromEntries(Object.keys(DRUSHIM_CODES).map((site) => [site, () => readDrushimCompany(site)])),
};

/** The jobs of one of these sites (lib/agency-list.js), for readCompany in lib/sources.js. */
export function readAgency(company, known) {
  return READERS[company.site](known);
}
