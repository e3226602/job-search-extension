// Job boards: sites where many companies and staffing agencies post jobs. A job read from
// one of them is linked to the company's own site when the posting names the company.
import { COMPANIES } from "./companies.js";
import { AGENCIES, isAgencyName } from "./government.js";
import { MANUAL_SITES } from "./sheet.js";
import { SKILLS } from "./skills.js";
import { termsRegex } from "./text.js";

// `blocked`: filtered by NetFree, so the panel never links to it.
export const BOARDS = [
  { name: "AllJobs", host: /(?:^|\.)alljobs\.co\.il$/ },
  { name: "דרושים", host: /(?:^|\.)drushim\.co\.il$/ },
  { name: "קדם דרושות", host: /^jobs\.kedemcenter\.co\.il$/ },
  // Kedem's community site: the "עבודה" forum of its high-tech community (lib/kedem-forum.js).
  { name: "פורום ההייטק של קדם", host: /^(?:www\.)?kedemcenter\.co\.il$/ },
  { name: "גלאט ג׳ובס", host: /(?:^|\.)glatjobs\.co\.il$/ },
  { name: "Jobify360", host: /(?:^|\.)jobify360\.co\.il$/ },
  { name: "JobNet", host: /(?:^|\.)jobnet\.co\.il$/ },
  { name: "JobMaster", host: /(?:^|\.)jobmaster\.co\.il$/ },
  { name: "Indeed", host: /(?:^|\.)indeed\.com$/ },
  // The network of Orthodox women in tech, read with her sign-in (lib/duallin.js).
  { name: "duallin", host: /(?:^|\.)duallin\.com$/ },
  { name: "Glassdoor", host: /(?:^|\.)glassdoor\.(?:com|co\.il)$/ },
  { name: "We Work Remotely", host: /(?:^|\.)weworkremotely\.com$/ },
  { name: "Remote OK", host: /(?:^|\.)remoteok\.(?:com|io)$/i },
  { name: "קבוצת Google", host: /^groups\.google\.com$/ },
  { name: "LinkedIn", host: /(?:^|\.)linkedin\.com$/, blocked: true },
];

// A content filter's block page that the tab moves to in place of a blocked site, with the blocked address
// in a parameter: Etrog/Rimon -> safepage.etrog.net.il/blocked?...&url=http%3A%2F%2Fwww.linkedin.com%2F...
// (seen on 15.12.2026 on this computer's filter).
const FILTER_PAGES = /(?:^|\.)etrog\.net\.il$/i;

/** The blocked address when `url` is a content filter's block page, else null. */
export function filteredAddress(url) {
  try {
    const { hostname, searchParams } = new URL(url);
    if (!FILTER_PAGES.test(hostname)) return null;
    const blocked = searchParams.get("url");
    return blocked && /^https?:\/\//i.test(blocked) ? blocked.replace(/^http:/i, "https:") : null;
  } catch {
    return null;
  }
}

export function boardOf(url) {
  try {
    const { hostname } = new URL(url);
    return BOARDS.find(({ host }) => host.test(hostname)) ?? null;
  } catch {
    return null;
  }
}

// ---------- Company names ----------

const SUFFIXES = /\b(?:ltd|inc|llc|corp|co|israel|technologies|technology|group|software|solutions|il)\b|בע"?מ|בעמ|ישראל|טכנולוגיות|קבוצת|מערכות תוכנה/giu;
/** A company name reduced for comparing: "Wix.com Ltd." and "wix" give the same key. */
export const nameKey = (name) =>
  (name ?? "").toLowerCase().replace(/\.com\b|\.io\b|\.ai\b/g, "").replace(SUFFIXES, "").replace(/[^\p{L}\p{N}]/gu, "");

// The names of each company in the Haredi workplaces sheet (its rows' aliases), such as "אלביט מערכות" and "elbit".
// The sheet is not part of the extension: it is read from the link in the settings, and the copy
// stored from it is given here by useSheetNames() (lib/sheet-copy.js). Empty until then.
let sheetAliases = [];

function buildAliases() {
  const map = new Map();
  for (const aliases of sheetAliases) {
    const keys = aliases.map(nameKey).filter((key) => key.length >= 3);
    for (const key of keys) map.set(key, new Set([...(map.get(key) ?? []), ...keys]));
  }
  // The staffing companies read from their own sites, by their Hebrew and English names (lib/agency-list.js).
  // Two letters are enough here, since these names are given by hand: "נס טכנולוגיות" is "נס" without its suffix.
  for (const { name, aliases } of COMPANIES.filter(({ aliases }) => aliases?.length)) {
    const keys = [name, ...aliases].map(nameKey).filter((key) => key.length >= 2);
    for (const key of keys) map.set(key, new Set([...(map.get(key) ?? []), ...keys]));
  }
  return map;
}
let ALIASES = buildAliases();

/** Whether two names are the same company. Null when either is unknown. */
export function sameCompany(a, b) {
  const [x, y] = [nameKey(a), nameKey(b)];
  if (!x || !y) return null;
  if (x === y || ALIASES.get(x)?.has(y)) return true;
  // "Matrix" and "Matrix IT", "Check Point" and "Check Point Software".
  return (x.length >= 4 && y.startsWith(x)) || (y.length >= 4 && x.startsWith(y));
}

// ---------- Who posted a job and who the employer is ----------

const RECRUITER_NAME = /השמה|השמת|גיוס|כוח אדם|כח אדם|כ"א|recruit|staffing|talent|manpower|placement|personnel|headhunt|מנפאואר|\bhr\b/i;
// The posting hides the employer: "לחברת הייטק מובילה", "for our client".
const HIDDEN_EMPLOYER = /(?:ל|ב)(?:חברת|חברה|ארגון|לקוח|גוף|משרד)\s+(?:\S+\s+)?(?:גדול|גדולה|מוביל|מובילה|בינלאומי|בינלאומית|ממשלתי|ביטחוני|פיננסי|פיננסית|הייטק|סטארט|מצליח|מצליחה|ענק|ותיק|ותיקה|ציבורי|ציבורית)|ללקוח שלנו|לאחד מלקוחותינו|(?:for|of) (?:our|a leading|a global|a well[- ]known) client|our client/i;

// The company hiring for itself: "הצוות שלנו", "join our team".
const OWN_TEAM = /(?:צוות|חברה|משפחה|מחלקה)\s+(?:\S+\s+)?שלנו|להצטרף אלינו|הצטרפו אלינו|join (?:us|our)|our team/i;

export function isRecruiter(name, text = "") {
  const opening = text.slice(0, 800);
  if (HIDDEN_EMPLOYER.test(opening)) return true;
  if (!name) return false;
  if (isAgencyName(name, opening)) return true;
  // A name like "RecruitX" may be a company that sells recruiting, hiring for its own team.
  return RECRUITER_NAME.test(name) && !OWN_TEAM.test(opening);
}

// Companies whose names are searched for in the text of a board posting. Latin names only, and
// matched with their capital letters, so "NICE" isn't found in "nice to have". Names that are
// also ordinary words count only after "חברת" or "at"; names of technologies, like Redis, not at all.
const AMBIGUOUS = new Set(["via", "port", "island", "tomorrowio", "one", "abra", "torq", "gong", "fullpath", "matrix"]);
function buildKnown() {
  const names = new Map();
  const add = (name) => {
    const key = nameKey(name);
    if (key.length < 3 || !/^[A-Za-z]/.test(name.trim()) || AGENCIES.some(({ nameRegex, alsoEmployer }) => !alsoEmployer && nameRegex.test(name))) return;
    if (SKILLS.some(({ regex }) => regex.test(name))) return;
    if (!names.has(key)) names.set(key, name.trim());
  };
  COMPANIES.filter(({ system }) => system !== "site").forEach(({ name }) => add(name));
  MANUAL_SITES.forEach(([name]) => add(name.split(" / ")[0]));
  sheetAliases.flat().filter((alias) => /^[a-z][a-z .&-]{2,}$/i.test(alias)).forEach((alias) => add(alias.replace(/\b\w/g, (c) => c.toUpperCase())));
  return [...names].map(([key, name]) => {
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "[\\s-]?");
    // Case-insensitive only for names written in capitals in the lists, like "Wix" or "monday.com".
    const flags = /[A-Z]/.test(name) ? "u" : "iu";
    // Only where the text speaks of the employer: "לחברת Wix", "ל-Wix", "Wix מגייסת", "at Wix".
    // "Amazon RDS" in a list of technologies is not an employer.
    const before = String.raw`(?:(?<![\p{L}])(?:[לב]?חברת|at|for|join|with|of)\s*)`;
    // "ב-Microsoft Entra ID", "ל-AWS Lambda": after ל/ב, a name followed by another English word or a number is a product.
    const prefixed = String.raw`(?<![\p{L}])[לב]-?\s*`;
    const product = String.raw`(?!\s+[A-Za-z0-9])`;
    const after = String.raw`\s+(?:מגייסת|מגייס|מחפשת|מחפש|is hiring|is looking|seeks|are hiring)`;
    const named = String.raw`${escaped}(?![\p{L}\p{N}])`;
    const strict = AMBIGUOUS.has(key)
      ? `${before}${named}|${prefixed}${named}${product}`
      : `${before}${named}|${prefixed}${named}${product}|(?<![\p{L}\p{N}])${named}${after}`;
    return { name, regex: new RegExp(strict, flags) };
  });
}
let KNOWN = buildKnown();

// Companies written in Hebrew, as in the forums and groups: "בבנק לאומי", "לפאלו אלטו", "חברת אינטל מגייסת".
// Well-known ones under their usual name, so the job is linked to the company's site:
const HEBREW_NAMES = [
  ["פאלו אלטו", "Palo Alto Networks"], ["צ'ק פוינט", "Check Point"], ["צ׳ק פוינט", "Check Point"], ["אמדוקס", "Amdocs"],
  ["סייברארק", "CyberArk"], ["אנבידיה", "NVIDIA"], ["אנוידיה", "NVIDIA"], ["אנווידיה", "NVIDIA"], ["וויקס", "Wix"],
  ["מאנדיי", "monday.com"], ["סולאראדג'", "SolarEdge"], ["פלייטיקה", "Playtika"], ["אאוטבריין", "Outbrain"], ["טאבולה", "Taboola"],
  ["פיוניר", "Payoneer"], ["סיסקו", "Cisco"], ["סיילספורס", "Salesforce"], ["ג'יפרוג", "JFrog"], ["סנטינל וואן", "SentinelOne"],
  ["אלגוסק", "AlgoSec"], ["אלביט", "אלביט מערכות"], ["גוגל", "Google"], ["אמזון", "Amazon"], ["פייבר", "Fiverr"],
];
// One word that may be an ordinary word or a person's name ("מגדל", "הראל", "גוגל" as a tool) counts only after
// "חברת" or before "מגייסת"; these single words are names only:
const HEBREW_SURE = new Set(["אמדוקס", "סייברארק", "אנבידיה", "אנוידיה", "אנווידיה", "וויקס", "מאנדיי", "סולאראדג'", "פלייטיקה",
  "אאוטבריין", "טאבולה", "פיוניר", "סיילספורס", "ג'יפרוג", "אלגוסק", "אודיוקודס", "אינטל", "אירוקס", "אלמנטור", "חילן", "יד2",
  "ישראכרט", "מטרופולינט", "מיקרוליין", "מיקרוסופט", "נוקיה", "פלואנט", "צ'קפוינט", "קונסיסט", "מובילאיי", "פיליפס", "אלביט"]);
function buildHebrewKnown() {
  const names = new Map(HEBREW_NAMES);
  // The sheet's Hebrew names, as written there; not those with a branch or a remark ("מלם טים- מודיעין עילית").
  sheetAliases.flat()
    .filter((alias) => /^[\u05d0-\u05ea][\u05d0-\u05ea'"׳\d ]+$/.test(alias) && nameKey(alias).length >= 3)
    .filter((alias) => !AGENCIES.some(({ nameRegex, alsoEmployer }) => !alsoEmployer && nameRegex.test(alias)))
    .forEach((alias) => names.has(alias) || names.set(alias, alias));
  const prefix = "(?<![\\p{L}\\p{N}])(?:[ובהלמשכ]{0,3}-?)?";
  const before = String.raw`(?<![\p{L}])[ובהלמשכ]{0,2}(?:חברת|חברה)\s*-?\s*`;
  const after = String.raw`\s+(?:מגייסת|מגייס|מחפשת|מחפש|דרושה|דרוש|דרושים|דרושות)`;
  return [...names].map(([written, name]) => {
    const escaped = written.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/['׳]/g, "['׳]").replace(/\s+/g, "[\\s-]?");
    const named = `${escaped}(?![\\p{L}\\p{N}])`;
    const sure = /\s/.test(written) || HEBREW_SURE.has(written);
    return { name, regex: new RegExp(sure ? `${prefix}${named}` : `${before}${named}|${prefix}${named}${after}`, "u") };
  });
}
let HEBREW_KNOWN = buildHebrewKnown();

/** Uses the company names of the sheet's rows (a stored copy, lib/sheet-copy.js) from now on. */
export function useSheetNames(rows) {
  sheetAliases = (rows ?? []).map(({ aliases }) => aliases ?? []);
  ALIASES = buildAliases();
  KNOWN = buildKnown();
  HEBREW_KNOWN = buildHebrewKnown();
}

/** A known company named near the start of a posting, or "". */
export function namedCompany(text) {
  const opening = text.slice(0, 1500);
  return [...KNOWN, ...HEBREW_KNOWN].find(({ regex }) => regex.test(opening))?.name ?? "";
}

/** The company a job board names as the one posting it, from what readPage found. */
export function posterOfPage(page, board) {
  const fromData = page.posting?.employer;
  if (fromData) return clean(fromData);
  // Indeed: the name the job's header marks as the company's.
  const marked = clean(page.companyName);
  if (marked && marked.length <= 60) return marked;
  // "מעבר למשרות נוספות תמוז סי. אס" (JobMaster), a link to the company's page on the board.
  const hint = clean((page.companyLink ?? "").replace(/^(?:מעבר ל)?(?:משרות|עוד משרות)\s+(?:נוספות\s+)?(?:של|ב|ב-)?\s*/, ""));
  if (hint && hint.length <= 60) return hint;
  return fromTitle(page.pageTitle ?? "", page.title, board);
}

const clean = (name) => (name ?? "").replace(/\s+/g, " ").trim();

/** The company from a board's page title: "Title - Company | דרושים", "דרושים: Title בCompany | Jobnet", "Company hiring Title". */
function fromTitle(full, title, board) {
  const parts = full.split(/\s+\|\s+/);
  if (parts.length > 1) parts.pop(); // the site's name
  let rest = parts.join(" | ");
  const hiring = rest.match(/^(.+?) hiring (.+?)(?: in .+)?$/i);
  if (hiring) return clean(hiring[1]);
  if (!title || !rest.includes(title.trim())) return "";
  rest = rest.replace(title.trim(), "").replace(/^\s*דרושים:?\s*/, "").replace(/^\s*[-–|]\s*/, "");
  if (board?.name === "JobNet") rest = rest.replace(/^\s*ב-?/, "");
  const piece = clean(rest.split(/\s+[-–|]\s+/)[0]);
  return piece.length >= 2 && piece.length <= 60 ? piece : "";
}

// ---------- The company's own site ----------

const CAREERS = {
  greenhouse: (id) => `https://job-boards.greenhouse.io/${id}`,
  lever: (id) => (id.startsWith("eu/") ? `https://jobs.eu.lever.co/${id.slice(3)}` : `https://jobs.lever.co/${id}`),
  smartrecruiters: (id) => `https://careers.smartrecruiters.com/${id}`,
  comeet: (id) => `https://www.comeet.com/jobs/${id}`,
  workday: (id) => {
    const [tenant, server, site] = id.split("/");
    return `https://${tenant}.${server}.myworkdayjobs.com/${site}`;
  },
  ashby: (id) => `https://jobs.ashbyhq.com/${id}`,
  workable: (id) => `https://apply.workable.com/${id}/`,
  bamboohr: (id) => `https://${id}.bamboohr.com/careers`,
  breezy: (id) => `https://${id}.breezy.hr/`,
  recruitee: (id) => `https://${id}.recruitee.com/`,
  weworkremotely: () => "https://weworkremotely.com/remote-jobs",
  remoteok: () => "https://remoteok.com/",
  civilservice: () => "https://merkava.mrp.gov.il/giusp/index.html#/search-results",
  site: (id) => id,
  agency: (id) => id,
  own: (id) => id,
};

/**
 * The careers site of a company, from the companies the extension reads and the list of sites
 * read by hand: { name, url, read } where `read` tells that its jobs are collected. Null when unknown.
 */
export function careersOf(employer, companies) {
  if (!employer) return null;
  const agency = AGENCIES.find(({ nameRegex }) => nameRegex.test(employer));
  if (agency?.careers && !companies.some(({ name }) => sameCompany(name, employer))) return { name: agency.name, url: agency.careers, read: false };
  const company = companies.find(({ name, id }) => sameCompany(name, employer) || sameCompany(id.split(/[/.]/)[0], employer));
  if (company) return { name: company.name, url: CAREERS[company.system](company.id), read: true, key: company.key };
  const manual = MANUAL_SITES.find(([name]) => name.split(" / ").some((part) => sameCompany(part, employer)));
  return manual ? { name: manual[0], url: manual[1], read: false } : null;
}

const BOARD_SITES = ["alljobs.co.il", "drushim.co.il", "kedemcenter.co.il", "glatjobs.co.il", "jobify360.co.il", "jobnet.co.il", "jobmaster.co.il", "indeed.com", "duallin.com", "linkedin.com", "glassdoor.com"];
/** A web search for the job on the company's own site, leaving the job boards out. */
export function searchLink(title, employer) {
  const query = `"${employer}" ${title} (careers OR jobs OR משרות OR קריירה) ${BOARD_SITES.map((site) => `-site:${site}`).join(" ")}`;
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

/**
 * Title and company from a LinkedIn job link, which LinkedIn writes into the address:
 * linkedin.com/jobs/view/senior-backend-engineer-at-wiz-4012345678
 */
export function linkedinJob(link) {
  const slug = link.match(/linkedin\.com\/jobs\/view\/([^/?#]+)/i)?.[1];
  if (!slug) return null;
  let words = slug;
  try {
    words = decodeURIComponent(slug);
  } catch {}
  words = words.replace(/-?\d{6,}$/, "");
  const at = words.lastIndexOf("-at-");
  if (at < 0) return null;
  const spaced = (part) => part.replace(/-+/g, " ").trim();
  return { title: spaced(words.slice(0, at)), employer: spaced(words.slice(at + 4)) };
}

/** A job read from an open page, as the panel stores it. */
export function jobFromPage(page) {
  const board = boardOf(page.url);
  const text = page.text;
  // Boards start page titles with "דרושים".
  const title = (page.posting?.title || page.title || "").replace(/^\s*דרושים:?\s+(?=\S)/, "").trim();
  const poster = board ? posterOfPage(page, board) : "";
  const recruiter = Boolean(board) && isRecruiter(poster, text);
  const named = board ? namedCompany(text) : "";
  const employer = board ? (recruiter ? (sameCompany(named, poster) ? "" : named) : poster || named) : "";
  return {
    id: `page:${page.url}`,
    title,
    company: employer || poster || (board ? "" : page.site),
    // A staffing agency or recruiter that posted the job on the board for someone else.
    postedBy: recruiter && poster !== employer ? poster : "",
    employer,
    companyKey: "page",
    url: page.url,
    applyUrl: page.url,
    text,
    location: "",
    postedAt: page.posting?.posted ? new Date(page.posting.posted).getTime() || null : null,
    foundAt: Date.now(),
  };
}
