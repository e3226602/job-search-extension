// Job boards read in the background, as one source with many companies each:
//   קדם דרושות (jobs.kedemcenter.co.il), a board for Haredi women: all of its jobs.
//   דרושים (drushim.co.il) and AllJobs: a search for each job title in the settings.
//   גלאט ג׳ובס (glatjobs.co.il): its high-tech and work-from-home fields.
// Every request is a GET of public data, without the user's cookies: nothing is sent to the sites.
import { isRecruiter, namedCompany } from "./boards.js";
import { checkResponse } from "./filtered.js";
import { findRoles } from "./roles.js";
import { htmlToText, splitList, tidy } from "./text.js";
// The jobs posted in the "עבודה" forum of Kedem's high-tech community, read once a day.
import { readKedemForum } from "./kedem-forum.js";
// Jobify360, the Joint's site, in place of LinkedIn (lib/jobify.js).
import { readJobify } from "./jobify.js";

// `partial`: the reading shows only part of the board (search results), so a job missing from it
// is closed only after it has not been seen for STALE_DAYS.
export const BOARD_SOURCES = [
  { key: "board:kedem", name: "קדם דרושות", system: "kedem", board: true },
  { key: "board:kedem-forum", name: "קדם – פורום עבודה בהייטק", system: "kedemForum", board: true },
  { key: "board:drushim", name: "דרושים", system: "drushim", board: true, partial: true },
  { key: "board:alljobs", name: "AllJobs", system: "alljobs", board: true, partial: true },
  { key: "board:glat", name: "גלאט ג׳ובס", system: "glat", board: true, partial: true },
  { key: "board:jobify", name: "Jobify360 (גם משרות מלינקדאין)", system: "jobify", board: true, partial: true },
];
export const STALE_DAYS = 4;

// A search for each title: the first page has 25 jobs and each next one 10.
const MAX_TERMS = 8;
const DRUSHIM_PAGES = 4;
const PAUSE_MS = 700;

const pause = () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
async function fetchOk(url) {
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(30_000) });
  checkResponse(response, url);
  return response;
}
const fetchJson = async (url) => (await fetchOk(url)).json();
const time = (value) => (value ? new Date(value).getTime() || null : null);
const clean = (text) => htmlToText(text ?? "").replace(/\s+/g, " ").trim();

/**
 * Who posted a board job and for whom. A staffing agency may name the employer in the text;
 * a company posting for itself is the employer.
 */
export function boardCompany(poster, text) {
  const name = /^-?\s*חסוי\s*-?$/.test(poster ?? "") ? "" : (poster ?? "").trim();
  const recruiter = isRecruiter(name, text);
  const named = namedCompany(text);
  const employer = recruiter ? (named && named !== name ? named : "") : name || named;
  return { company: employer || name, employer, postedBy: recruiter && name !== employer ? name : "" };
}

// ---------- קדם דרושות ----------

const KEDEM = "https://jobs.kedemcenter.co.il";

/** The custom fields of each job in the board's list: { <id>: ["חרדיות: רוב/כל החברה", ...] }. */
export function kedemFields(html) {
  const fields = {};
  for (const item of html.split(/<li id="job_listing-/).slice(1)) {
    const id = item.match(/^(\d+)/)?.[1];
    if (!id) continue;
    fields[id] = [...item.matchAll(/jmfe-label-[\w-]+"[^>]*>([^<]*)<\/strong>\s*([^<]*)</g)]
      .map(([, label, value]) => [clean(label).replace(/:$/, ""), clean(value)])
      .filter(([label, value]) => label && value);
  }
  return fields;
}

/** One job from the board's WordPress API, with its custom fields from the list. */
export function kedemJob(post, fields = []) {
  const meta = post.meta ?? {};
  const field = (word) => fields.find(([label]) => label.includes(word))?.[1] ?? "";
  const home = field("מהבית");
  const text = tidy(htmlToText(post.content?.rendered ?? ""));
  const location = clean(meta._job_location).replace(/,?\s*ישראל$/, "");
  const anywhere = /^(?:בכל מקום|כל הארץ|מהבית)$/.test(location);
  return {
    id: `kedem:${post.id}`,
    title: clean(post.title?.rendered),
    ...boardCompany(clean(meta._company_name), text),
    location: anywhere ? "" : location,
    remote: Boolean(Number(meta._remote_position)) || /^כן/.test(home) || (anywhere && !/^לא/.test(home)),
    hybrid: /משולב|היברידי|חלקי/.test(home),
    url: post.link,
    applyUrl: post.link,
    postedAt: time(post.date_gmt ? `${post.date_gmt}Z` : post.date),
    text,
    notes: fields.map(([label, value]) => `${label}: ${value}`),
    environment: field("חרדיות"),
  };
}

async function readKedem() {
  const posts = [];
  for (let page = 1, pages = 1; page <= pages; page++) {
    const response = await fetchOk(`${KEDEM}/wp-json/wp/v2/job-listings?per_page=100&page=${page}`);
    pages = Number(response.headers.get("x-wp-totalpages")) || 1;
    posts.push(...(await response.json()));
  }
  const fields = {};
  for (let page = 1, pages = 1; page <= pages; page++) {
    const list = await fetchJson(`${KEDEM}/jm-ajax/get_listings/?per_page=100&page=${page}`);
    pages = list.max_num_pages || 1;
    Object.assign(fields, kedemFields(list.html ?? ""));
  }
  return posts.filter((post) => !Number(post.meta?._filled)).map((post) => kedemJob(post, fields[post.id]));
}

// ---------- דרושים ----------

/** One job from the board's search API. */
export function drushimJob(raw) {
  const content = raw.JobContent ?? {};
  const info = raw.JobInfo ?? {};
  const text = tidy(
    [htmlToText(content.Description ?? ""), content.Requirements ? `דרישות:\n${htmlToText(content.Requirements)}` : ""].filter(Boolean).join("\n\n"),
  );
  const scopes = (content.Scopes ?? []).map(({ NameInHebrew }) => NameInHebrew);
  const cities = [...new Set((content.Addresses ?? []).map(({ City }) => City).filter(Boolean))];
  const url = `https://www.drushim.co.il${info.Link ?? `/job/${raw.Code}/`}`;
  const screening = (content.Filters ?? []).map(String).filter(Boolean);
  return {
    id: `drushim:${raw.Code}`,
    title: clean(content.Name),
    ...boardCompany(clean(raw.Company?.CompanyDisplayName), text),
    location: cities.join(", "),
    remote: scopes.includes("עבודה מהבית"),
    hybrid: scopes.includes("היברידי"),
    url,
    applyUrl: raw.SendCVButtonModel?.ExternalLink || url,
    postedAt: time(info.Date),
    text,
    notes: [scopes.length ? `היקף: ${scopes.join(", ")}` : "", ...screening.map((line) => `דרישת חובה בהגשה: ${line}`)].filter(Boolean),
    screening,
    noCv: Boolean(info.AllowNoCV),
  };
}

/** The search words: the job titles from the settings. */
export const searchTerms = (settings) => [...new Set(splitList(settings.titles ?? ""))].slice(0, MAX_TERMS);

/**
 * Search words for settings without titles: the roles in the resumes' headlines (their first three
 * lines: name, title, contact), so "Senior Full Stack Developer" -> "Full Stack". The general
 * "Software" (from "Developer") only when no other role is there.
 */
export function resumeTerms(resumes = []) {
  const heads = resumes.map(({ text }) => (text ?? "").split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 3).join("\n"));
  const roles = [...new Set(heads.flatMap(findRoles))];
  return roles.length > 1 ? roles.filter((role) => role !== "Software") : roles;
}

async function readDrushim(settings) {
  const terms = searchTerms(settings);
  // Without titles there is nothing to search for; null leaves the stored jobs as they are.
  if (!terms.length) return null;
  const found = new Map();
  for (const term of terms) {
    for (let page = 0; page < DRUSHIM_PAGES; page++) {
      const data = await fetchJson(`https://webapi.drushim.co.il/api/jobs/search?SearchTerm=${encodeURIComponent(term)}&page=${page}`);
      for (const raw of data.ResultList ?? []) if (raw?.Code && !raw.JobInfo?.IsExpired) found.set(raw.Code, raw);
      await pause();
      if (!data.ResultList?.length || page + 1 >= (data.TotalPagesNumber ?? 0)) break;
    }
  }
  return [...found.values()].map(drushimJob);
}

// ---------- AllJobs and גלאט ג׳ובס: lists in the page's HTML ----------

const pick = (html, regex) => clean(html.match(regex)?.[1] ?? "");

/** "לפני 22 שעות", "לפני 13 דקות", "5 ימים", "16/11/2026" -> a time, or null. */
export function whenFrom(text, now = Date.now()) {
  const date = text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (date) return new Date(Number(date[3]), Number(date[2]) - 1, Number(date[1])).getTime();
  const ago = text.match(/(\d+)\s*(דקות|דקה|שעות|שעה|ימים|יום)/);
  if (!ago) return /היום/.test(text) ? now : /אתמול/.test(text) ? now - 86_400_000 : null;
  const unit = /דק/.test(ago[2]) ? 60_000 : /שע/.test(ago[2]) ? 3_600_000 : 86_400_000;
  return now - Number(ago[1]) * unit;
}

const ALLJOBS = "https://www.alljobs.co.il";
const ALLJOBS_PAGES = 3; // 30 jobs a page

// AllJobs jobs open to VIP members only (their send button is "job-button-send-vip", and signed in it leads to a
// payment page): left out, as on גלאט (her decision, 16.12.2026). Ids seen in this worker's scans, so that one
// stored before is closed at once (leftOutOfBoard).
const alljobsVip = new Set();

/** The jobs on an AllJobs search page for guests; `vip` collects the ids of the VIP-only ones, left out. */
export function alljobsJobs(html, now = Date.now(), vip = alljobsVip) {
  return html
    .split(/<div class="job-content-top">/)
    .slice(1)
    .map((box) => {
      const id = box.match(/UploadSingle\.aspx\?JobID=(\d+)/)?.[1];
      if (id && /class="job-button-send-vip"/.test(box)) {
        vip.add(`alljobs:${id}`);
        return null;
      }
      const afterTitle = box.split("</h2>")[1] ?? "";
      const body = box.match(/id="job-content-top-acord\d+"[^>]*>([\s\S]*?)(?:<a [^>]*href="\/Employer\/HP[^"]*"[^>]*><b>|<div id="job-content-top-moreimg)/)?.[1] ?? "";
      const type = pick(box, /(?:סוג משרה|Job Type):\s*<\/b>([\s\S]*?)<\/div>/);
      const text = tidy(htmlToText(body));
      // "חברת השמה / כח אדם" over the title: a staffing agency posted it.
      const agency = /השמה|כח אדם|כוח אדם/.test(pick(box, /job-content-top-status-text">([\s\S]*?)<\/div>\s*<div class="Clear"/));
      const poster = pick(afterTitle, /<div class="T14">([\s\S]*?)<\/div>/);
      const who = boardCompany(/^חברה חסויה$/.test(poster) ? "" : poster, text);
      if (agency && !who.postedBy && poster) Object.assign(who, { postedBy: poster, employer: namedCompany(text), company: namedCompany(text) || poster });
      return id && {
        id: `alljobs:${id}`,
        title: pick(box, /<h2[^>]*>([\s\S]*?)<\/h2>/),
        ...who,
        location: pick(box, /(?:מיקום המשרה|Location):\s*<\/b>([\s\S]*?)<\/div>/).replace(/\s+ו(?=\S)/g, ", "),
        remote: /עבודה מהבית|remote|work from home/i.test(type),
        hybrid: /היברידי|hybrid/i.test(type),
        url: `${ALLJOBS}/Search/UploadSingle.aspx?JobID=${id}`,
        applyUrl: `${ALLJOBS}/Search/UploadSingle.aspx?JobID=${id}`,
        postedAt: whenFrom(pick(box, /job-content-top-date">([^<]*)</), now),
        text,
        notes: type ? [`סוג משרה: ${type.replace(/\s+ו(?=\S)/g, ", ")}`] : [],
      };
    })
    .filter((job) => job?.title);
}

async function readAlljobs(settings) {
  const terms = searchTerms(settings);
  if (!terms.length) return null;
  const found = new Map();
  for (const term of terms) {
    for (let page = 1; page <= ALLJOBS_PAGES; page++) {
      const url = `${ALLJOBS}/SearchResultsGuest.aspx?page=${page}&position=&type=&freetxt=${encodeURIComponent(term)}&city=&region=`;
      const html = await (await fetchOk(url)).text();
      const jobs = alljobsJobs(html);
      for (const job of jobs) found.set(job.id, job);
      await pause();
      // A full page has 30 cards, VIP ones included.
      if (html.split('<div class="job-content-top">').length - 1 < 30) break;
    }
  }
  return [...found.values()];
}

const GLAT = "https://www.glatjobs.co.il";
// The board's free search needs a browsing session, so its fields are read instead. A field's page
// holds the jobs open to everyone, then some open to VIP members only. Those are left out (the user's
// decision: she has no membership), and so are the further pages, which hold only VIP jobs.
const GLAT_FIELDS = ["הייטק", "עבודה מהבית"];
// The note VIP jobs were once stored with: such a job is closed at the next scan.
const GLAT_VIP = "בגלאט: להגשה צריך מנוי VIP";
export const leftOutOfBoard = (job) => Boolean(job.notes?.includes(GLAT_VIP)) || alljobsVip.has(job.id);

/** The job cards on a גלאט ג׳ובס page. The board shows no company names, only a contact person. */
export function glatJobs(html, now = Date.now()) {
  return html
    .split(/<div class="jobcard/)
    .slice(1)
    .map((card) => {
      const id = card.match(/data-id="(\d+)"/)?.[1];
      const environment = pick(card, /class="WorkSpace">([^<]*)</);
      const vip = /class="freeJobs_msg"/.test(card);
      const scope = pick(card, /class="WorkScope">([^<]*)</).replace(/,$/, "");
      const hybrid = /היברידי/.test(pick(card, /class="hybrid">([^<]*)</));
      const requirements = card.match(/class="jobDescRequirements">([\s\S]*?)<\/span>\s*<\/div>/)?.[1] ?? "";
      const text = tidy([htmlToText(card.match(/class="jobbriefDesc">([\s\S]*?)<\/div>/)?.[1] ?? ""), htmlToText(requirements)].filter(Boolean).join("\n\n"));
      const named = namedCompany(text);
      return id && !vip && {
        id: `glat:${id}`,
        title: pick(card, /class="jobTiltle"[^>]*>([\s\S]*?)<\/span>/),
        company: named,
        employer: named,
        postedBy: "",
        location: pick(card, /class="jd_prv_location">([^<]*)</).replace(/\//g, ", "),
        remote: /מהבית/.test(scope),
        hybrid,
        url: `${GLAT}/sj/${id}`,
        applyUrl: `${GLAT}/sj/${id}`,
        postedAt: whenFrom(pick(card, /class="dateSpan">([\s\S]*?)<\/span>\s*<\/span>/), now),
        text,
        notes: [environment, [scope, hybrid ? "היברידית" : ""].filter(Boolean).join(", ")].filter(Boolean),
        environment,
      };
    })
    .filter((job) => job?.title);
}

async function readGlat() {
  const found = new Map();
  for (const field of GLAT_FIELDS) {
    for (const job of glatJobs(await (await fetchOk(`${GLAT}/s/${encodeURIComponent(field.replaceAll(" ", "_"))}`)).text())) found.set(job.id, job);
    await pause();
  }
  return [...found.values()];
}

const READERS = { kedem: readKedem, kedemForum: readKedemForum, drushim: readDrushim, alljobs: readAlljobs, glat: readGlat, jobify: readJobify };

/** The jobs of a board, with the board's key on each. Null when the board was not read. */
export async function readBoard(source, settings) {
  // Without titles, Drushim and AllJobs search by the resumes' headlines.
  if (!searchTerms(settings).length && globalThis.chrome?.storage) {
    const { resumes } = await chrome.storage.local.get("resumes");
    settings = { ...settings, titles: resumeTerms(resumes).join(", ") };
  }
  const jobs = await READERS[source.system](settings);
  return jobs && jobs.map((job) => ({ ...job, companyKey: source.key }));
}

/** Extra rank for a job whose posting says the workplace is Haredi: "רוב/כל החברה", "סביבה חרדית". */
export function environmentBonus(job) {
  const said = job.environment ?? "";
  if (!said) return 0;
  if (/רוב|כל החברה|^חרדית$|סביבה חרדית/.test(said)) return 5;
  if (/קבוצה|חרדית/.test(said)) return 3;
  return /\d/.test(said) ? 1 : 0;
}
