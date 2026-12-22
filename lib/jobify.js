// Jobify360 (jobify360.co.il), the Joint's free job site. It gathers jobs from LinkedIn, Indeed,
// Jobkarov, Shatil, AllJobs and Drushim, and employers post there directly too. Read in place of
// LinkedIn, which NetFree blocks (her decision, 15.12.2026). Everything is a GET of public pages,
// without cookies, as robots.txt allows (/jobs is open). Applying there needs a Jobify360 account,
// so the card leads to the company's own site, as on the other boards.
//   Role pages /jobs/<role> list the newest jobs, 10 a page (an ItemList in ld+json).
//   /jobs/<role>/in/<city> exists only for some cities (the site's sitemap-category-pages.xml);
//   for any other city the site answers with the whole country's list, which is skipped.
//   A job page has a JobPosting in ld+json (title, company, city, datePosted); the full text is in
//   #white-border-box. Only new jobs' pages are read, at most MAX_DETAILS a scan.
import { checkResponse } from "./filtered.js";
import { boardCompany } from "./job-boards.js";
import { htmlToText, splitList } from "./text.js";

export const SITE = "https://jobify360.co.il";
const NATIONAL_PAGES = 3;
const CITY_PAGES = 6;
const MAX_ROLES = 4;
const MAX_DETAILS = 40;
const PAUSE_MS = 900;
const DAY = 86_400_000;
// Jobs that were too old or not readable: not read again for a while.
export const SKIP_KEY = "jobifySkipped";
const SKIP_DAYS = 30;

// The end of a job's address tells where Jobify360 took it from.
export const ORIGINS = { in: "LinkedIn", id: "Indeed", jk: "ג׳ובקרוב", sh: "שתיל", vip: "AllJobs", aj: "AllJobs", dr: "דרושים", emp: "" };
// The extension reads Drushim and AllJobs itself.
const READ_ELSEWHERE = new Set(["dr", "aj"]);

// Cities that have their own pages on the site (sitemap-category-pages.xml, 15.12.2026), and how
// the settings may write them.
const CITIES = [
  ["ירושלים", /ירושלים/],
  ["מודיעין-מכבים-רעות", /מודיעין(?!\s*עילית)/],
  ["בית שמש", /בית שמש/],
  ["בני ברק", /בני ברק/],
  ["לוד", /לוד/],
  ["שוהם", /שוהם/],
  ["ראש העין", /ראש העין/],
  ["פתח תקווה", /פתח תקו?וה/],
  ["תל אביב - יפו", /תל אביב/],
  ["רמת גן", /רמת גן/],
  ["רחובות", /רחובות/],
  ["ראשון לציון", /ראשון לציון/],
  ["חולון", /חולון/],
  ["אשדוד", /אשדוד/],
  ["רמלה", /רמלה/],
];

/** The site's role pages to try for a job title: "Full Stack" -> full-stack-developer, full-stack-engineer. */
export function roleSlugs(term) {
  const base = term.toLowerCase().replace(/\+\+/g, "pp").replace(/[^a-z0-9#&]+/g, "-").replace(/^-+|-+$/g, "");
  if (!base) return []; // a Hebrew title: the site's roles are in English
  return /(?:developer|engineer|manager|analyst|scientist|designer|administrator|tester|architect|specialist|lead)$/.test(base) ? [base] : [`${base}-developer`, `${base}-engineer`];
}

/** The site's cities in the settings' preferred and possible places. */
export function citiesOf(settings) {
  const places = `${settings.placesPreferred ?? ""}, ${settings.placesPossible ?? ""}`;
  return CITIES.filter(([, regex]) => regex.test(places)).map(([city]) => city);
}

const blocks = (html) =>
  [...html.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)].flatMap((match) => {
    try {
      return [JSON.parse(match[1])].flat();
    } catch {
      return [];
    }
  });

/** The job addresses of a role or city page, newest first. */
export function listPage(html) {
  const list = blocks(html).find((block) => block["@type"] === "ItemList");
  return (list?.itemListElement ?? []).map(({ url }) => url).filter((url) => /\/jobs\/[^/]+-[a-z]+$/.test(url ?? ""));
}

/** The site's id of a job from its address: "4501223867-in". */
export const jobifyId = (url) => decodeURIComponent(url.split("/jobs/")[1] ?? "");
const originOf = (url) => url.match(/-([a-z]+)$/)?.[1] ?? "";

/** A job from its page, or null when the page has no JobPosting. */
export function jobifyJob(html, url) {
  const posting = blocks(html).find((block) => block["@type"] === "JobPosting");
  if (!posting?.title) return null;
  // The posting's box is the last "white-border-box" before the feedback button (the header has one too).
  const end = html.indexOf('<div id="feedbackFrmSubmitbutton"');
  const start = end > 0 ? html.lastIndexOf('class="white-border-box"', end) : -1;
  const box = start > 0 ? html.slice(html.indexOf(">", start) + 1, end).replace(/<\/div>\s*$/, "") : posting.description ?? "";
  const text = htmlToText(box.replace(/<span class="jd-gap"[^>]*><\/span>/g, "<br>").replace(/<\/span>/g, "</span><br>"));
  const title = htmlToText(posting.title);
  const origin = ORIGINS[originOf(url)];
  return {
    id: `jobify:${jobifyId(url)}`,
    title,
    ...boardCompany(htmlToText(posting.hiringOrganization?.name ?? ""), `${title}\n${text}`),
    location: htmlToText(posting.jobLocation?.address?.addressLocality ?? "").replace(/^Unknown City$/i, ""),
    url,
    applyUrl: url,
    postedAt: posting.datePosted ? Date.parse(posting.datePosted) || null : null,
    text,
    notes: [origin ? `ב-Jobify360 המשרה נלקחה מ-${origin}` : "פורסמה ישירות ב-Jobify360", "הגשה דרך Jobify360 דורשת חשבון שם"],
  };
}

const pause = () => new Promise((resolve) => setTimeout(resolve, PAUSE_MS));
async function getPage(url) {
  const response = await fetch(url, { credentials: "omit", signal: AbortSignal.timeout(30_000) });
  if (response.status === 404) return null;
  checkResponse(response, url);
  return response.text();
}

/** The addresses of a list, page after page, until a page has fewer than 10 jobs. */
async function readList(path, pages, sameAs = null) {
  const found = [];
  for (let page = 1; page <= pages; page++) {
    const html = await getPage(`${SITE}${path}${page > 1 ? `?page=${page}` : ""}`);
    await pause();
    const urls = html ? listPage(html) : [];
    // A city without its own page shows the whole country's list.
    if (page === 1 && sameAs && urls.join() === sameAs.join()) return [];
    found.push(...urls);
    if (urls.length < 10) break;
  }
  return found;
}

/**
 * The jobs of the settings' titles (or the resumes' roles, see readBoard), for readBoard: the whole
 * country's newest, and those in the settings' cities. A job already stored is returned as stored.
 */
export async function readJobify(settings) {
  const terms = [...new Set(splitList(settings.titles ?? ""))];
  const store = globalThis.chrome?.storage?.local;
  const now = Date.now();
  const cities = citiesOf(settings);
  const urls = new Set();
  let roles = 0;
  for (const term of terms) {
    if (roles >= MAX_ROLES) break;
    for (const slug of roleSlugs(term)) {
      const national = await readList(`/jobs/${slug}`, NATIONAL_PAGES);
      if (!national.length) continue; // no such role on the site
      roles++;
      national.forEach((url) => urls.add(url));
      for (const city of cities) (await readList(`/jobs/${slug}/in/${encodeURIComponent(city)}`, CITY_PAGES, national.slice(0, 10))).forEach((url) => urls.add(url));
      break;
    }
  }
  if (!roles) return null; // nothing to look for: the stored jobs stay as they are

  const wanted = [...urls].filter((url) => !READ_ELSEWHERE.has(originOf(url)));
  const ids = wanted.map((url) => `jobify:${jobifyId(url)}`);
  const stored = store ? await store.get([...ids.map((id) => `job:${id}`), SKIP_KEY]) : {};
  const skipped = Object.fromEntries(Object.entries(stored[SKIP_KEY] ?? {}).filter(([, time]) => now - time < SKIP_DAYS * DAY));
  const maxAge = (settings.maxAgeDays ?? 14) * DAY;
  const jobs = [];
  let read = 0;
  for (const [index, url] of wanted.entries()) {
    const known = stored[`job:${ids[index]}`];
    if (known) {
      jobs.push(known);
      continue;
    }
    if (skipped[ids[index]] || read >= MAX_DETAILS) continue;
    read++;
    const html = await getPage(url);
    await pause();
    const job = html && jobifyJob(html, url);
    if (job && now - (job.postedAt ?? now) <= maxAge) jobs.push(job);
    else skipped[ids[index]] = now;
  }
  await store?.set({ [SKIP_KEY]: skipped });
  return jobs;
}

