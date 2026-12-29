// The careers sites of the IT staffing and services companies in the employment-terms sheet (lib/terms.js),
// read as sources (her request, 15.12.2026): their jobs are collected, and the card's button opens the job on
// the company's own site. A job of theirs seen on a board (Jobify360, Drushim) leads to the same job here
// (applyTarget in panel.js finds it by the company's name). The list of companies is in lib/agency-list.js.
// Each site is built differently, so each has its own small reader. Everything is a GET of public pages,
// without cookies; nothing is sent to the sites. Only the pages of new jobs are read, at most
// MAX_DETAILS a site in one scan; the rest come in the next scans.
// Where to read comes from the settings (agencyPlaces): the regions of the preferred places. A site that can
// filter by region is asked only for those; a region it has no code for means reading all of it.
import { checkResponse } from "./filtered.js";
import { drushimJob } from "./job-boards.js";
import { parsePlaces, placesPattern, regionsOf } from "./places.js";
import { htmlToText, tidy } from "./text.js";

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
// The regions, as in lib/places.js.
const JERUSALEM = "ירושלים והסביבה";
const SHFELA = "שפלה";
const CENTER = "מרכז";
const SHARON = "שרון";
const NORTH = "צפון";
const SOUTH = "דרום";

/**
 * Where to read, from the user's settings: the regions of "מקומות מועדפים" (of "אפשרי" when it is empty);
 * no places at all = the whole country. `location` matches a job's place field; `text` (cities only, no
 * region names) is for sites whose place is only in the job's text, and also takes the cities named in
 * "אפשרי". { regions: Set | null, location: RegExp | null, text: RegExp | null }
 */
// Region names that are also everyday words ("מרכז שירות", "דרום אמריקה"): not looked for in free text.
const EVERYDAY_WORDS = new Set([CENTER, NORTH, SOUTH]);
export function agencyPlaces(settings = {}) {
  const preferred = regionsOf(settings.placesPreferred ?? "");
  const regions = preferred.size ? preferred : regionsOf(settings.placesPossible ?? "");
  if (!regions.size) return { regions: null, location: null, text: null, named: null };
  const named = parsePlaces(`${settings.placesPreferred ?? ""}, ${settings.placesPossible ?? ""}`).named;
  return { regions, named, location: placesPattern(regions, [...named]), text: placesPattern(regions, [...named], { names: (region) => !EVERYDAY_WORDS.has(region) }) };
}
/** A site's codes for the wanted regions; null (every region) when one of them has no code there. */
function codesFor(places, byRegion) {
  if (!places.regions) return null;
  const codes = [];
  for (const region of places.regions) {
    if (!byRegion[region]) return null;
    codes.push(...byRegion[region]);
  }
  return [...new Set(codes)];
}
const inPlaces = (places, location) => !places.location || places.location.test(location ?? "");
const textInPlaces = (places, text) => !places.text || places.text.test(text ?? "");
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
 * `retry`: a job whose page couldn't be read is left for the next scan, rather than stored without its text.
 */
async function detailed(listed, { page, prefix, retry = false }, known) {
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
      if (!retry) jobs.push({ ...base, text: tidy(job.text ?? "") });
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
// 60 = "ירושלים יו"ש", 50 = "השפלה". Another region: the whole list (/jobs/), filtered by its place.
const ELAD_AREAS = { [JERUSALEM]: [60], [SHFELA]: [50] };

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

async function readElad(known, places) {
  const pages = [];
  const fetched = new Map();
  const areas = codesFor(places, ELAD_AREAS);
  for (const first of areas ? areas.map((area) => `${ELAD}/jobs/?area=${area}`) : [`${ELAD}/jobs/`]) {
    fetched.set(first, await getText(first));
    await pause();
    const join = first.includes("?") ? "&" : "?";
    for (let number = 1; number <= lastPage(fetched.get(first)); number++) pages.push(number === 1 ? first : `${first}${join}pg=${number}`);
  }
  const list = areas ? eladList : (html) => eladList(html).filter(({ location }) => inPlaces(places, location));
  return readPages({ pages, list, page: eladPage, prefix: "elad", fetched }, known);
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
const COMBLACK_CODES = { [JERUSALEM]: [111], [SHFELA]: [108] };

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

async function readComblack(known, places) {
  const areas = codesFor(places, COMBLACK_CODES);
  const posts = await wordpressAll(`https://comblack.co.il/wp-json/wp/v2/careers?${areas ? `area=${areas.join(",")}&` : ""}_fields=id,link,title,content,date,date_gmt,area`);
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
const GAV_CODES = { [JERUSALEM]: [80, 41], [SHFELA]: [56] };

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

async function readGav(known, places) {
  const areas = codesFor(places, GAV_CODES);
  const posts = await wordpressAll(`https://gav.co.il/wp-json/wp/v2/jobs?${areas ? `areas=${areas.join(",")}&` : ""}_fields=id,link,title,date,date_gmt,areas`);
  return detailed(gavJobs(posts), { page: gavPage, prefix: "gav" }, known);
}

// ---------- מטריקס: matrix.co.il/jobs ----------
// WordPress. The jobs page links to about 20 fields (/jobs/משרות/<field>/); each field's page lists all its
// jobs with their full text and regions ("גוש דן, השפלה, ירושלים יו"ש"). Jobs in the wanted regions
// are kept. The form on the site asks for an email and a CV. (The older source "Matrix – משרדי ממשלה", a
// "site" in lib/companies.js, reads one field of these; the same job from both is one card.)
const MATRIX = "https://www.matrix.co.il/jobs/";

/** The fields' pages linked from Matrix's jobs page. */
export const matrixFields = (html) =>
  [...new Set([...html.matchAll(/href="(https:\/\/www\.matrix\.co\.il\/jobs\/(?:משרות|%D7%9E%D7%A9%D7%A8%D7%95%D7%AA)\/[^/"]+\/)"/gi)].map((match) => match[1]))];

/** The jobs on one of Matrix's field pages, in the wanted places (agencyPlaces; none = all). */
export function matrixList(html, places = agencyPlaces()) {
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
    .filter(({ id, title, url, location }) => id && title && url && inPlaces(places, location));
}

async function readMatrix(known, places) {
  const fields = matrixFields(await getText(MATRIX));
  await pause();
  return readPages({ pages: fields, list: (html) => matrixList(html, places), prefix: "matrix" }, known);
}

// ---------- נס: ness-tech.co.il/careers ----------
// An Angular site with an open JSON API: all jobs in one GET, with the full text and up to six regions
// (60 = ירושלים והסביבה, 50 = השפלה, 71 = כל הארץ). A job is kept in the wanted regions or the whole country,
// or when its text names a wanted place (a "center" job in Jerusalem). Another region: all jobs. Its form: name, email, CV.
const NESS = "https://www.ness-tech.co.il/careers";
const NESS_CODES = { [JERUSALEM]: ["60"], [SHFELA]: ["50"] };

/** Ness's jobs from its API, in the wanted places. */
export function nessJobs(data, places = agencyPlaces()) {
  const areas = codesFor(places, NESS_CODES);
  const wanted = areas && new Set([...areas, "71"]);
  return (data?.allOrderDetailsList ?? [])
    .map((raw) => ({ raw, text: htmlToText(raw.posDescription ?? "") }))
    .filter(({ raw, text }) => !wanted || [1, 2, 3, 4, 5, 6].some((n) => wanted.has(String(raw[`orderArea${n}`]))) || places.text.test(text))
    .map(({ raw, text }) => ({
      id: String(raw.index),
      title: clean(raw.title),
      url: `${NESS}/job/${raw.index}`,
      location: (raw.posLocation ?? "").replace(/^אזור\s+/, ""),
      updatedAt: dayMonthYear(raw.lastUpdated),
      text: tidy([raw.subProfName ? `תחום: ${raw.profName ?? ""} / ${raw.subProfName}` : "", text].filter(Boolean).join("\n")),
    }));
}

const readNess = async (known, places) => detailed(nessJobs((await getJson(`${NESS}/api/Careers/GetAllItems`)).data, places), { prefix: "ness" }, known);

// ---------- G-NESS (Ness's subsidiary): g-ness.co.il/משרות ----------
// WordPress with a jobs plugin whose REST route gives every opening at once (90 on 16.12.2026), each with its
// region ("work_area": ירושלים, השפלה, גוש דן...). No page per job: the card opens the list.
const GNESS = "https://g-ness.co.il/%D7%9E%D7%A9%D7%A8%D7%95%D7%AA/";
export function gnessJobs(list, places = agencyPlaces()) {
  return (Array.isArray(list) ? list : [])
    .filter((raw) => inPlaces(places, `${raw.work_area ?? ""} ${raw.location ?? ""}`) || textInPlaces(places, `${raw.title ?? ""}\n${raw.description ?? ""}`))
    .map((raw) => ({
      id: String(raw.job_number ?? raw.id),
      title: clean(raw.title),
      url: GNESS,
      location: clean(raw.location || raw.work_area),
      postedAt: time(raw.posted_date) ?? dayMonthYear(raw.published_date),
      text: tidy([raw.description, raw.requirements ? `דרישות:\n${raw.requirements}` : "", raw.job_number ? `מספר משרה: ${raw.job_number}` : ""].filter(Boolean).join("\n")),
    }));
}
const readGness = async (known, places) => detailed(gnessJobs((await getJson("https://g-ness.co.il/wp-json/job-list/v1/jobs")).data, places), { prefix: "gness" }, known);

// ---------- HMS (הלפרין): hms.co.il/jobs ----------
// WordPress; the page holds all jobs as JSON from its jobs system (Hunter), HTML-escaped inside a <pre>.
// No page per job: the card opens the list, and the extension finds the job on it. Regions: 2 = Jerusalem;
// the Shfela has none of its own, so a job elsewhere is kept only when its text names a wanted place.
const HMS = "https://hms.co.il/jobs/";
const HMS_REGIONS = { 1: "גוש דן", 2: "ירושלים", 3: "השרון", 4: "דרום", 5: "צפון" };
const HMS_CODES = { [CENTER]: ["1"], [JERUSALEM]: ["2"], [SHARON]: ["3"], [SOUTH]: ["4"], [NORTH]: ["5"] };

/** HMS's jobs from the JSON in its page, in the wanted places. */
export function hmsJobs(html, places = agencyPlaces()) {
  const regions = places.regions && new Set([...places.regions].flatMap((region) => HMS_CODES[region] ?? []));
  const json = html.match(/<pre>(\{[\s\S]*?\})<\/pre>/)?.[1];
  if (!json) return [];
  const results = JSON.parse(unescapeHtml(json))?.SearchEngineResult?.Results ?? [];
  return results
    .map((raw) => {
      const region = (raw.ExtendedProperties ?? []).find(({ PropertyName }) => PropertyName === "JobRegion")?.Value;
      const text = tidy([htmlToText(raw.Description ?? ""), raw.Requirements ? `דרישות:\n${htmlToText(raw.Requirements)}` : ""].filter(Boolean).join("\n\n"));
      return { id: String(raw.JobId), title: clean(raw.JobTitle), url: HMS, location: HMS_REGIONS[region] ?? "", text, region };
    })
    .filter(({ id, title, region, text }) => id && title && (!regions || regions.has(String(region)) || places.text.test(text)));
}

const readHms = async (known, places) => detailed(hmsJobs(await getText(HMS), places), { prefix: "hms" }, known);

// ---------- אמן: aman.co.il/careers ----------
// WordPress; its REST API needs a key, so the HTML: /careers/all/ filtered by place (location[]), 10 a page,
// then each new job's page for the full text and its date (a JobPosting). The site's form also asks for a
// code sent by phone (otp), so sending stays with her.
const AMAN = "https://www.aman.co.il/careers/all/";
// The site's place filter (location[]) by name; another region: every place.
const AMAN_PLACES = { [JERUSALEM]: ["ירושלים"], [SHFELA]: ["שפלה"] };
const amanQuery = (places) => {
  const names = codesFor(places, AMAN_PLACES);
  return names ? `?${names.map((name, index) => `location%5B${index}%5D=${encodeURIComponent(name)}`).join("&")}` : "";
};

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

async function readAman(known, places) {
  const AMAN_QUERY = amanQuery(places);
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
// The place ids above by region (the site has many more; another region: every place).
const MILGAM_CODES = { [JERUSALEM]: [40, 39, 46, 52, 43], [SHFELA]: [60, 63, 42, 36, 70], [CENTER]: [45, 50, 89, 47] };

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

async function readMilgam(known, places) {
  // The regions' codes, and the codes of places named in the settings (לוד, under מרכז, for one who asked for it).
  const regionCodes = codesFor(places, MILGAM_CODES);
  const named = Object.keys(MILGAM_PLACES).filter((code) => places.named?.has(MILGAM_PLACES[code]));
  const codes = regionCodes && [...new Set([...regionCodes.map(String), ...named])];
  const posts = await wordpressAll(`https://www.milgam.co.il/wp-json/wp/v2/job?${codes ? `location=${codes.join(",")}&` : ""}_fields=id,link,title,content,date,date_gmt,location`);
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
// call, with the text. Kept: the wanted places, in fields of computing and management. The job's
// page is built by JavaScript; it opens the job, and applying there is an upload or WhatsApp.
const TIGBUR = "https://tigbur.co.il/wp-admin/admin-ajax.php?action=tb_get_jobs&search=&job_region=&job_code=";
const TIGBUR_FIELDS = /IT|מחשב|מידע|תוכנה|פיתוח|הנדסה|טכנאות|TCM|ניהול|כלכלה|חשבונאות|data/i;

/** Tigbur's jobs, in the wanted places and fields. */
export function tigburJobs(list, places = agencyPlaces()) {
  return (Array.isArray(list) ? list : [])
    .filter((raw) => inPlaces(places, raw.region) && TIGBUR_FIELDS.test(raw.category ?? ""))
    .map((raw) => ({
      id: String(raw.id),
      title: clean(raw.header),
      url: `https://tigbur.co.il/new-offer-item/?id=${raw.id}`,
      location: clean(raw.region),
      postedAt: dayMonthYear(raw.date) ?? time(raw.date),
      text: tidy([raw.category ? `תחום: ${clean(raw.category)}` : "", htmlToText(raw.description ?? "")].filter(Boolean).join("\n")),
    }));
}

const readTigbur = async (known, places) => detailed(tigburJobs((await getJson(TIGBUR)).data, places), { prefix: "tigbur" }, known);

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
// (drushimJob in lib/job-boards.js). Kept to jobs whose address is in the wanted regions: Jerusalem (Drushim's
// regions 18–20, and Judea and Samaria 36–41: Beitar, Modiin Illit), the Shfela (15–17, Modiin 8), Lod (7, the
// center), or whose place names a wanted city; another region: all jobs. A job's
// "Zones" are where the employer also takes people from, not where the job is, so they are not used.
// The ids differ from the Drushim search's, so the two sources never take a job from each other; the same
// job from both becomes one card ("פורסמה גם ב").
const DRUSHIM_CODES_BY_REGION = { [JERUSALEM]: [18, 19, 20, 36, 37, 38, 39, 40, 41], [SHFELA]: [8, 15, 16, 17, 36, 37, 38, 39, 40, 41] };
// Taldor has two company pages there. Malam Team's own site is behind a Cloudflare check, Yael's was down
// (15.12.2026), Sysnet has no list (AMANET's group page has its jobs), Octali and SPL have no site of their own.
export const DRUSHIM_CODES = { unilink: [8275], taldor: [4179623, 7017], yael: [28853], malam: [2928568], amanet: [5642], octali: [22863], spl: [9651] };

/** A company's jobs from Drushim's company API, in the wanted places. */
export function drushimCompanyJobs(data, prefix, places = agencyPlaces()) {
  const codes = codesFor(places, DRUSHIM_CODES_BY_REGION);
  const regions = codes && new Set(codes);
  return (data?.Company?.Jobs ?? [])
    .filter((raw) => raw?.Code && !raw.JobInfo?.IsExpired)
    .map((raw) => ({ raw, job: { ...drushimJob(raw), id: `${prefix}:${raw.Code}` } }))
    .filter(({ raw, job }) => !regions || (raw.JobContent?.Addresses ?? []).some(({ RegionIds }) => (RegionIds ?? []).some((region) => regions.has(Number(region)))) || places.text.test(job.location ?? ""))
    .map(({ job }) => job);
}

async function readDrushimCompany(site, places) {
  const jobs = new Map();
  for (const code of DRUSHIM_CODES[site]) {
    const { data } = await getJson(`https://webapi.drushim.co.il/api/company/profile?companycode=${code}&companyname=x`);
    for (const job of drushimCompanyJobs(data, site, places)) jobs.set(job.id, job);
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
// The search's regions; 376 = עבודה מהבית (always). No regions in the settings: all of them (an empty
// "places" lists no job at all).
const LOGON_CODES = { [JERUSALEM]: [107], [SHFELA]: [108], [CENTER]: [109], [SHARON]: [99], [NORTH]: [98], [SOUTH]: [239] };
const logonPlaces = (places) => [...(codesFor(places, LOGON_CODES) ?? Object.values(LOGON_CODES).flat()), 376].join(",");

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

async function readLogon(known, places) {
  const ids = logonIds(await getText(`${LOGON_SEARCH}?areas=&places=${encodeURIComponent(logonPlaces(places))}`));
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

// ---------- Logica-IT: logica-it.com/jobs ----------
// One page with all its open jobs (148 on 29.12.2026; the paging is only on screen), each with its number, field,
// city, area and way of working. The job's page has a JobPosting with the full text and the date, and a Contact
// Form 7 form (name, phone, email, CV).

const LOGICA = "https://logica-it.com/jobs/";

/** The jobs on Logica's page. `homeDays`: days a week from home, as the card says it, or null. */
export function logicaList(html) {
  return html
    .split(/<li class="watu-jobs__card"/)
    .slice(1)
    .map((card) => {
      const [, url, title] = card.match(/<h3 class="watu-jobs__title"><a href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/) ?? [];
      const id = card.match(/data-number="(\d+)"/)?.[1];
      let areas = [];
      try {
        areas = JSON.parse(unescapeHtml(card.match(/data-areas="([^"]*)"/)?.[1] ?? "[]"));
      } catch {}
      const city = clean(card.match(/watu-jobs__meta-place">([\s\S]*?)<\/li>/)?.[1]);
      const chips = [...card.matchAll(/watu-jobs__meta-chip">([\s\S]*?)<\/li>/g)].map((match) => clean(match[1]));
      const field = clean(card.match(/data-field="([^"]*)"/)?.[1]);
      const home = chips.join(" ").match(/(\d) ימים מהבית|(יומיים) מהבית|(יום אחד) מהבית/);
      return { id, title: clean(title), url, location: city || joined(...areas), areas: joined(city, ...areas),
        homeDays: home ? Number(home[1] ?? (home[2] ? 2 : 1)) : null,
        text: [field && `תחום: ${field}`, ...chips].filter(Boolean).join("\n") };
    })
    .filter(({ id, title, url }) => id && title && url);
}

/** A Logica job page: the text and the date of its JobPosting (none while they still write the job: 22421, 29.12.2026). */
export function logicaPage(html) {
  for (const [, json] of html.matchAll(/<script type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/g)) {
    try {
      const data = JSON.parse(json);
      if (data["@type"] === "JobPosting") return { text: htmlToText(data.description ?? ""), postedAt: time(data.datePosted) };
    } catch {}
  }
  throw new Error("logica-it.com: no JobPosting on the job's page");
}

async function readLogica(known, places) {
  const all = logicaList(await getText(LOGICA));
  // An empty list means the page changed, not that every job closed: fail, so nothing is closed.
  if (!all.length) throw new Error("logica-it.com: no jobs on the page");
  // Everything came in one request, so a job with no place, or mostly from home (3 days and more), stays as well.
  const listed = all.filter(({ areas, homeDays }) => !areas || homeDays >= 3 || inPlaces(places, areas));
  return detailed(listed, { page: logicaPage, prefix: "logica", retry: true }, known);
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
  logica: readLogica,
  ...Object.fromEntries(Object.keys(DRUSHIM_CODES).map((site) => [site, (known, places) => readDrushimCompany(site, places)])),
};

/** The places in the settings, read from the extension's storage; outside the extension (Node tests) none. */
async function storedPlaces() {
  if (!globalThis.chrome?.storage?.local) return agencyPlaces();
  const { settings } = await chrome.storage.local.get("settings");
  return agencyPlaces(settings ?? {});
}

/**
 * The jobs of one of these sites (lib/agency-list.js), for readCompany in lib/sources.js. `places`
 * (agencyPlaces) is given only by tests; otherwise it comes from the settings.
 */
export async function readAgency(company, known, places = null) {
  return READERS[company.site](known, places ?? (await storedPlaces()));
}
