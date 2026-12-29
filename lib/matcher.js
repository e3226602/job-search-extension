import { boardOf, isRecruiter, namedCompany } from "./boards.js";
import { sameName } from "./company-names.js";
import { governmentFacts } from "./government.js";
import { findCities, parsePlaces, regionOf } from "./places.js";
import { isContractor, remoteScope, workHours } from "./remote.js";
import { LEVEL_NAMES, findLevel, findRoles, parseTitles, roleScore } from "./roles.js";
import { environmentBonus } from "./job-boards.js";
import { sheetBonus } from "./sheet.js";
import { sheetMatch } from "./sheet-match.js";
import { termsFor } from "./terms.js";
import { deckScore, groupStatus, judge, shareOf } from "./recruiter.js";
import { SKILLS, familyOf, findSkills, removedSkills } from "./skills.js";
import { languageOf, splitList, termsRegex } from "./text.js";

import { DATE_RANGE, NOT_WORK, degreeOf, skillDepth } from "./depth.js";

// Raise when extraction changes, so stored jobs are read again on the next scan.
// 16: `alt` on groups of one "X or Y" line, `degree`, `skillYears` (22.12.2026).
// 17: Dynamics and PeopleSoft are skills (29.12.2026).
export const FACTS_VERSION = 17;

// ---------- Step 1: what a posting asks for (done once per job, then stored) ----------

const REQUIRED_HEADING = /requirement|qualification|what (?:you|we).{0,25}(?:need|bring|look|have)|who you are|about you|you have|must have|your (?:experience|background|skills)|דרישות|מה אנחנו מחפשים|מה נדרש|כישורים/i;
const OPTIONAL_HEADING = /nice to have|advantage|bonus|preferred|plus(?:es)?\b|יתרון|יתרונות/i;
const OTHER_HEADING = /responsibilit|what you.{0,6}ll do|about (?:us|the)|who we are|why |benefit|we offer|perks|your role|the role|equal opportunity|תיאור|תחומי אחריות|על החברה|מה אנחנו מציעים|אודות/i;
const OPTIONAL_LINE = /advantage|nice to have|a (?:big |huge |strong )?plus\b|bonus|preferred|יתרון/i;
const REQUIRED_LINE = /experience|proficien|knowledge|hands.on|expertise|familiar|fluent|ניסיון|ידע|שליטה|היכרות|חובה/i;
const ALTERNATIVES = /\bor\b|\/|such as|e\.g|one of|similar|equivalent|(?<!\p{L})(?:או|כגון|כמו)(?!\p{L})/iu;

const YEARS = /(\d{1,2})\s*(?:\+|(?:[-–]|to)\s*\d{1,2}\+?)?\s*(?:years?|yrs|שנות|שנים|שנה)/gi;
// A posting for beginners in its text: no experience needed, up to two years, new graduates.
const ENTRY_TEXT = /ללא ניסיון|אין צורך בניסיון|לא נדרש ניסיון|ניסיון לא חובה|עד (?:שנה|שנתיים|[12] שנ)|בוגר(?:ים|ות|י|ת)? (?:טריים|טריות|טרי|טרייה)|(?<!\d)0\s*[-–]\s*[12]\s*(?:years?|yrs|שנ)|no (?:prior |previous )?experience (?:is )?(?:required|needed|necessary)|entry[- ]level|new grads?\b|recent graduates?|up to (?:1|2|one|two) years?/i;
const NUMBER_WORDS = { שנתיים: 2, "שלוש שנ": 3, "ארבע שנ": 4, "חמש שנ": 5, "two years": 2, "three years": 3, "four years": 4, "five years": 5 };

// "Hybrid" alone may be "hybrid cloud", so in the body of the posting it needs a word about the way of working.
const HYBRID_TEXT = /\bhybrid\s+(?:work|working|model|position|role|mode|schedule|setup|environment|policy|format)|\b(?:work(?:ing)?\s+model|workplace(?:\s+type)?|location|work\s+mode)\s*[:\-–]?\s*hybrid\b|\(hybrid\)|היברידי/i;
const OFFICE_DAYS = /(\d)\s*(?:days?|ימים|ימי)\s*(?:a\s+week\s+|per\s+week\s+|weekly\s+|בשבוע\s+)?(?:(?:in|at|from)\s+(?:the\s+|our\s+)?(?:office|site)|on.?site|מהמשרד|במשרד)/i;
const HOME_DAYS = /(\d)\s*(?:days?|ימים|ימי)\s*(?:a\s+week\s+|per\s+week\s+|בשבוע\s+)?(?:(?:from|at)\s+home|remote(?:ly)?|מהבית)/i;

// Days written as words, so "יומיים מהבית" reads like "2 ימים מהבית".
const DAY_WORDS = [
  [/(?<![א-ת])(?:יומיים|יומים)(?![א-ת])/g, "2 ימים"],
  [/(?<![א-ת])(?:יום אחד|יום בשבוע)(?![א-ת])/g, "1 ימים"],
  [/(?<![א-ת])שלושה ימים/g, "3 ימים"],
  [/(?<![א-ת])ארבעה ימים/g, "4 ימים"],
  [/\b(?:one|two|three|four) days?\b/gi, (words) => `${["one", "two", "three", "four"].indexOf(words.split(" ")[0].toLowerCase()) + 1} days`],
];
const MOSTLY_HOME = /היברידיות גבוהה|היברידי(?:ת)? מאוד|רוב (?:ימות )?ה?שבוע מהבית|רוב הזמן מהבית|mostly remote|remote most of the week/i;
// Fully from home, as written in the body of a posting.
const REMOTE_TEXT = /fully remote|100% remote|remote[- ]first|work from anywhere|(?:עבודה|משרה) מהבית(?: באופן)? מלא|100% מהבית|מהבית באופן מלא|משרה מהבית(?![א-ת])/i;

/** Days a week in the office, as the posting says it, or null. */
function officeDays(raw) {
  let text = raw;
  for (const [words, digits] of DAY_WORDS) text = text.replace(words, digits);
  const office = text.match(OFFICE_DAYS);
  if (office && Number(office[1]) <= 5) return Number(office[1]);
  const home = text.match(HOME_DAYS);
  if (home && Number(home[1]) <= 5) return 5 - Number(home[1]);
  return null;
}

// An academic degree a posting asks for. "Students" lines are about student jobs, not a requirement.
const DEGREE_LINE = /\b(?:B\.?\s?Sc|BSc|B\.?\s?A|M\.?\s?Sc|MSc|Ph\.?\s?D)\b|bachelor|master'?s|(?:academic|university|college|relevant|technical|engineering|science)\s+degree|(?<![\d-])degree\s+in\b|תואר\s*(?:ראשון|שני|אקדמי|רלוונטי|טכנולוגי|במדעי|בהנדסת|ב-)/i;
const STUDENT_LINE = /student|סטודנט|לקראת תואר|studying/i;
// Another way in beside the degree: "or equivalent", "תואר / הנדסאי", "or relevant experience".
const DEGREE_FLEX = /equivalent|or (?:relevant |related |similar |practical |proven )*experience|practical engineer|הנדסאי|או ניסיון|ניסיון מקביל|או השכלה|מקביל/i;
const MUST_WORDS = /\bmust\b|\brequired\b|mandatory|חובה|הכרחי/i;
// "5+ years of experience with C#": the skills right after the years (up to the sentence's end or the next years).
const SKILL_YEARS = /(\d{1,2})\s*\+?\s*(?:(?:[-–]|to)\s*\d{1,2}\s*\+?\s*)?(?:years?|yrs|שנות|שנים)/gi;

/**
 * What a posting asks beyond skills, in lines it requires: `degree` ("must", "flex" = a degree or something
 * equivalent, or null) and `skillYears` ({ skill: years }) for years asked in one skill. Cheap, so the panel can
 * read it for jobs stored by an older FACTS_VERSION too.
 */
export function postingNeeds(title = "", text = "") {
  let section = "other";
  let degree = null;
  const skillYears = {};
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    if (line.length < 70) {
      if (OPTIONAL_HEADING.test(line) && !REQUIRED_LINE.test(line)) section = "optional";
      else if (REQUIRED_HEADING.test(line)) section = "required";
      else if (OTHER_HEADING.test(line)) section = "other";
    }
    const optional = section === "optional" || OPTIONAL_LINE.test(line);
    if (optional) continue;
    const required = section === "required" || MUST_WORDS.test(line) || REQUIRED_LINE.test(line);
    if (!required) continue;
    if (DEGREE_LINE.test(line) && !STUDENT_LINE.test(line) && (section === "required" || MUST_WORDS.test(line))) {
      degree = degree === "must" || !DEGREE_FLEX.test(line) ? "must" : "flex";
    }
    const matches = [...line.matchAll(SKILL_YEARS)];
    matches.forEach((match, i) => {
      const n = Number(match[1]);
      if (!n || n > 15) return;
      const end = i + 1 < matches.length ? matches[i + 1].index : line.length;
      const after = line.slice(match.index + match[0].length, end).split(/\.(?:\s|$)|;/)[0].slice(0, 80);
      for (const name of findSkills(after)) skillYears[name] = Math.max(skillYears[name] ?? 0, n);
    });
  }
  return { degree, skillYears };
}

function yearsIn(line) {
  const numbers = [...line.matchAll(YEARS)].map((match) => Number(match[1]));
  for (const [word, value] of Object.entries(NUMBER_WORDS)) if (line.toLowerCase().includes(word)) numbers.push(value);
  return Math.max(0, ...numbers.filter((n) => n <= 15));
}

export function extractFacts({ title, text, location, remote, hybrid, contractor, company, url, postedBy, employer }) {
  const present = SKILLS.filter(({ regex }) => regex.test(`${title}\n${text}`));
  const groups = new Map(); // "Java|Python" -> { names, weight, core, inTitle, lines }
  // core: what the job centres on, as a recruiter reads it: a skill the title names, or the skills of the first
  // requirement line that names any. Only the requirements count: "about the company", the duties and the
  // advantages don't (two reviews, 16.12: "אבטחת מידע" in a company's blurb ruled out 139 developer jobs).
  // lines: how many requirement lines name it.
  let coreLine = true; // the first required line with skills is still ahead
  // alt: groups of one "X or Y" line split by family share it (Java/Kotlin or ".NET": either is enough). A group also
  // asked for on its own elsewhere has none.
  let altLine = 0;
  const add = (names, weight, core = false, inTitle = false, inRequirements = false, alt = null) => {
    const key = [...names].sort().join("|");
    const old = groups.get(key);
    groups.set(key, { names, weight: Math.max(weight, old?.weight ?? 0), core: Boolean(old?.core || core), inTitle: Boolean(old?.inTitle || inTitle), lines: (old?.lines ?? 0) + (inRequirements ? 1 : 0),
      alt: old ? (old.alt != null && alt != null ? old.alt : null) : alt });
  };
  let section = "other";
  let years = 0;

  for (const raw of [title, ...text.split("\n")]) {
    const line = raw.trim();
    if (!line) continue;
    if (line !== title && line.length < 70) {
      if (OPTIONAL_HEADING.test(line) && !REQUIRED_LINE.test(line)) section = "optional";
      else if (REQUIRED_HEADING.test(line)) section = "required";
      else if (OTHER_HEADING.test(line)) section = "other";
    }
    // "(יתרון ל-Angular 20+)" in brackets is about that one item, not the whole line (her data, 16.12:
    // "ניסיון של מעל 4 שנים בפיתוח ... (יתרון ל-Angular 20+)" read as no years at all).
    const unbracketed = line.replace(/\([^)]*\)/g, (part) => (OPTIONAL_LINE.test(part) ? "" : part));
    const optional = section === "optional" || OPTIONAL_LINE.test(unbracketed);
    const required = !optional && (section === "required" || line === title || REQUIRED_LINE.test(unbracketed));
    if (required && (section === "required" || REQUIRED_LINE.test(unbracketed))) years = Math.max(years, yearsIn(unbracketed));

    const names = present.filter(({ regex }) => regex.test(unbracketed)).map(({ name }) => name);
    const weight = required ? 3 : 1;
    // A spoken language is never what a job centres on.
    const technical = names.filter((name) => familyOf(name) !== "spoken");
    const core = required && technical.length > 0 && (line === title || (coreLine && section === "required"));
    if (core && line !== title) coreLine = false;
    const inRequirements = required && section === "required";
    if (names.length > 1 && ALTERNATIVES.test(unbracketed)) {
      const families = Object.values(Object.groupBy(names, familyOf));
      // Only a language and a backend platform stand in for each other ("Java/Kotlin or ... .NET"); "Java or Python,
      // and SQL" still asks for SQL.
      const ALT = new Set(["language", "backend"]);
      const alt = families.filter((list) => ALT.has(familyOf(list[0]))).length > 1 ? ++altLine : null;
      for (const sameFamily of families) add(sameFamily, weight, core && familyOf(sameFamily[0]) !== "spoken", line === title, inRequirements, ALT.has(familyOf(sameFamily[0])) ? alt : null);
    } else {
      for (const name of names) add([name], weight, core && familyOf(name) !== "spoken", line === title, inRequirements);
    }
    // A skill named only in the bracketed bonus: a bonus.
    if (unbracketed !== line) for (const { name, regex } of present) if (!names.includes(name) && regex.test(line)) add([name], 1);
  }

  return {
    version: FACTS_VERSION,
    groups: [...groups.values()],
    years,
    ...postingNeeds(title, text),
    level: findLevel(title),
    entry: ENTRY_TEXT.test(`${title}\n${text}`),
    roles: findRoles(title),
    // Without a location field (sites and open pages), look for cities in the opening lines.
    cities: findCities(location || `${title}\n${text.slice(0, 1500)}`),
    ...remoteFacts({ title, text, location, remote, contractor }),
    ...hybridFacts({ title, text, location, hybrid }),
    gov: governmentFacts({ title, text, company: [company, postedBy].filter(Boolean).join(" "), url }),
    ...sourceFacts({ text, company, url, postedBy, employer }),
  };
}

/**
 * Where a job was published. `board`: the job board's name, or "". `employer`: the company the job
 * is at, "" when the posting hides it (a staffing agency writing "לחברת הייטק מובילה", for example).
 */
function sourceFacts({ text, company, url, postedBy, employer }) {
  const board = url ? boardOf(url) : null;
  if (board) return { board: board.name, employer: employer ?? namedCompany(text), recruiter: Boolean(postedBy) };
  // A staffing agency's own site: its jobs are at its clients.
  if (isRecruiter(company ?? "")) return { board: "", employer: namedCompany(text), recruiter: true };
  return { board: "", employer: company ?? "", recruiter: false };
}

/**
 * Work from home, and from where: `remoteScope` "open" (Israel, worldwide, EMEA), "europe", "other"
 * (only from another country, named in `remoteFrom`) or "". Also the hours a posting names and
 * whether the work is as a freelancer (contractor).
 */
function remoteFacts({ title, text, location, remote, contractor }) {
  const isRemote = Boolean(remote) || /\bremote\b|עבודה מהבית/i.test(location ?? "") || REMOTE_TEXT.test(`${title}\n${text}`);
  const { scope, from } = isRemote ? remoteScope({ location: location ?? "", text: `${title}\n${text}` }) : { scope: "", from: "" };
  return { remote: isRemote, remoteScope: scope, remoteFrom: from, hours: workHours(text), contractor: Boolean(contractor) || isContractor(`${title}\n${text}`) };
}

/** Remote work that can be done from Israel: one limited to another country is not. */
const remoteHere = (facts) => facts.remote && facts.remoteScope !== "other";

function hybridFacts({ title, text, location, hybrid }) {
  let days = officeDays(`${location ?? ""}\n${text}`);
  // "A lot of home work" without a number of days counts as one day in the office.
  const mostlyHome = days === null && MOSTLY_HOME.test(`${title}\n${text}`);
  if (mostlyHome) days = 1;
  const isHybrid = Boolean(hybrid) || /hybrid|היברידי/i.test(`${location ?? ""} ${title}`) || HYBRID_TEXT.test(text) || (days !== null && days < 5);
  return { hybrid: isHybrid, officeDays: isHybrid ? days : null, mostlyHome };
}

// ---------- Step 2: how well it fits (cheap, recalculated on every settings change) ----------

/** A resume's depth (lib/depth.js) without the skills the user took off, so "Java or C#" isn't met by Java's years. */
const withoutSkills = (depth, removed) => (removed.size
  ? { ...depth, years: Object.fromEntries(Object.entries(depth.years).filter(([name]) => !removed.has(name))), basic: depth.basic.filter((name) => !removed.has(name)) }
  : depth);

/** Parses the settings once, so that hundreds of jobs can be scored quickly. */
export function prepareProfile(settings, resumes) {
  const fromResume = resumeFacts(resumes);
  const ownTitles = parseTitles(settings.titles);
  const removed = removedSkills(settings);
  const versions = resumes.map(({ name, text }) => ({ name, language: languageOf(text), ai: /(?<![\p{L}])(?:AI|LLM)(?![\p{L}])/u.test(text.split("\n").slice(0, 5).join(" ")),
    roles: new Set(headlineLines(text).filter((line) => line.length <= 60).flatMap(findRoles)),
    // Years in each skill by the dated jobs that name it (lib/depth.js), for the screening.
    depth: withoutSkills(skillDepth(text), removed),
    skills: new Set(findSkills(`${text}\n${settings.extraSkills}`).filter((skill) => !removed.has(skill))) }));
  return {
    ...settings,
    // Empty settings fall back on the resume: its headline for the role, its "N years of experience".
    wanted: ownTitles.length ? ownTitles : fromResume.wanted,
    wantedFromResume: !ownTitles.length && fromResume.wanted.length > 0,
    years: settings.years ?? fromResume.years,
    yearsFromResume: settings.years == null && fromResume.years !== null,
    yearsFromDates: settings.years == null && fromResume.yearsFromDates,
    leads: fromResume.leads,
    // An academic degree in any of the resumes: true, false (a practical engineer's diploma only) or null (lib/depth.js).
    degree: fromResume.degree,
    ...placeLists(settings),
    excluded: parsePlaces(settings.placesExcluded).cities,
    blockedWords: splitList(settings.blockedWords).map((word) => termsRegex([word])),
    extra: splitList(settings.extraSkills).map((name) => ({ name, regex: termsRegex([name]) })),
    // ai: an AI/LLM version ("Senior Full Stack Developer | AI & LLM" in its first lines), for AI jobs only.
    // roles: the kind of job in its headline ("Senior Backend Developer | C# / .NET" → Backend), so that
    // among versions with the same skills a Backend job gets the Backend version.
    resumes: versions,
    // The version marked "ברירת מחדל" in the settings (resume.isDefault), -1 when none is marked.
    defaultResume: resumes.findIndex(({ isDefault }) => isDefault),
  };
}

const RESUME_YEARS = [
  /(\d{1,2})\s*\+?\s*(?:years?|שנות|שנים)\s*(?:of\s+)?(?:(?:hands.on|professional|industry)\s+)?(?:experience|ניסיון)/gi,
  /ניסיון\s*(?:של\s*)?(\d{1,2})\s*שנ/g,
];
// Having led people, as a resume says it. "Technical leadership" alone is not leading a team.
const LEADING = /team\s*lead|tech\s*lead|group\s*lead|\bmanager\b|managed\s+(?:a\s+)?(?:team|group|\d)|led\s+(?:a\s+)?(?:team|group)|head\s+of|ראש(?:ת)?\s*צוות|ראש\s*קבוצה|מנהל(?:ת)?\s*(?:צוות|פיתוח|מחלקה|קבוצה)|ניהול\s*(?:צוות|עובדים)|ניהלתי/i;

/**
 * What the resumes say when the settings don't: the roles in their headline (the first lines, so that
 * "Platform for Digital Marketing" further down doesn't make it a marketing resume), the years of
 * experience they state, and whether they show leading a team.
 */
const headlineLines = (text = "") => text.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 4);

function resumeFacts(resumes) {
  const headlines = new Set();
  let years = null;
  let fromDates = null;
  let leads = false;
  let degree = null;
  for (const { text = "" } of resumes) {
    const own = degreeOf(text);
    if (own !== null) degree = degree || own;
    // The headline line itself ("Senior Full Stack Developer"), so a role's bare name such as
    // "Software" isn't matched literally in titles like "Software QA Engineer".
    for (const line of headlineLines(text)) if (line.length <= 60 && findRoles(line).length) headlines.add(line.replace(/,/g, " "));
    for (const regex of RESUME_YEARS) for (const match of text.matchAll(regex)) {
      const n = Number(match[1]);
      if (n > 0 && n <= 40) years = Math.max(years ?? 0, n);
    }
    const dated = yearsFromDates(text);
    if (dated !== null) fromDates = Math.max(fromDates ?? 0, dated);
    leads ||= LEADING.test(text);
  }
  // A resume that doesn't write "N years of experience" (a reviewer's point, 16.12: a beginner passed jobs asking
  // for 10 years): the years of its dated jobs.
  return { wanted: parseTitles([...headlines].join(", ")), years: years ?? fromDates, yearsFromDates: years === null && fromDates !== null, leads, degree };
}

// DATE_RANGE ("2018 – 2022", "03/2019 - Present") and NOT_WORK (studies, courses, service) come from lib/depth.js.

/** Years of work by the resume's dated lines (overlaps counted once), or null when it has none. */
function yearsFromDates(text) {
  const spans = [];
  const now = new Date().getFullYear() + new Date().getMonth() / 12;
  for (const line of text.split("\n")) {
    if (NOT_WORK.test(line)) continue;
    for (const match of line.matchAll(DATE_RANGE)) {
      const from = Number(match[1]);
      const to = match[3] ? now : Number(match[2]);
      if (to >= from && to - from <= 40 && from <= now) spans.push([from, Math.min(to, now)]);
    }
  }
  if (!spans.length) return null;
  spans.sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [start, end] = spans[0];
  for (const [from, to] of spans.slice(1)) {
    if (from > end) {
      total += end - start;
      [start, end] = [from, to];
    } else end = Math.max(end, to);
  }
  total += end - start;
  return Math.floor(total);
}

// A city written by name in one list wins over a region that contains it in another,
// so "ירושלים והסביבה" first and "בית שמש" as possible puts בית שמש among the possible.
function placeLists(settings) {
  const preferred = parsePlaces(settings.placesPreferred);
  const possible = parsePlaces(settings.placesPossible);
  for (const city of possible.named) if (!preferred.named.has(city)) preferred.cities.delete(city);
  for (const city of preferred.named) possible.cities.delete(city);
  return { preferred: preferred.cities, possible: possible.cities };
}

// A job for beginners (Junior/student in the title, "no experience" or up to two years) while the resume
// or settings show 4 years or more: she fits it, but prefers jobs at her level (her request, 16.12),
// so it comes after them in the cards and is marked. The score stays: she does meet the requirements.
const JUNIOR_YEARS = 2;
const BELOW_LEVEL_RANK = 15;
const belowLevel = (facts, profile) =>
  Number(profile.years) >= JUNIOR_YEARS + 2 &&
  !["senior", "lead", "manager"].includes(facts.level) &&
  // "At least two years" (2+) is not a beginners' job (a review, 16.12: Matrix's government jobs); "up to two years" is (entry).
  (facts.level === "junior" || facts.level === "student" || (facts.years > 0 ? facts.years < JUNIOR_YEARS || Boolean(facts.entry) : Boolean(facts.entry)));

/** A hybrid job with few office days, which fits from any place. */
const isVeryHybrid = (facts, profile) =>
  Boolean(profile.hybridDays) && facts.hybrid && facts.officeDays !== null && facts.officeDays <= profile.hybridDays;

function scorePlace(facts, profile) {
  if (remoteHere(facts) && profile.remoteOk) return facts.remoteScope === "europe" ? 75 : 100;
  if (!profile.preferred.size && !profile.possible.size) return null;
  const veryHybrid = isVeryHybrid(facts, profile);
  if (!facts.cities.length) return veryHybrid ? 80 : 55;
  if (facts.cities.some((city) => profile.preferred.has(city))) return 100;
  if (facts.cities.some((city) => profile.possible.has(city))) return facts.hybrid ? 85 : 75;
  if (veryHybrid) return 75;
  return 20;
}

const DAY = 86_400_000;
export const daysSince = (time) => Math.max(0, Math.floor((Date.now() - time) / DAY));

/** Why a job should not be shown at all, or null. */
function hiddenReason(job, profile, role) {
  const { facts } = job;
  if (profile.companyPriority[job.companyKey] === "off") return "חברה שסומנה ללא חיפוש";
  // Hidden from the card (company-filter.js): the company, the employer behind a board, the poster or the agency.
  const hidden = profile.hiddenCompanies ?? [];
  if (hidden.length && [job.company, facts.employer, job.postedBy, facts.gov?.agency].some((name) => name && hidden.some((other) => sameName(other, name)))) return "חברה שהוסתרה";
  // Comeet gives only the last update: a job not updated for that long was surely posted before it.
  const dated = job.postedAt ?? job.updatedAt;
  // A tender whose last day to apply is still ahead (lib/civil-service.js) is not old.
  if (dated && !(job.deadline > Date.now()) && daysSince(dated) > profile.maxAgeDays) return "פורסמה מזמן";
  if (!profile.levels.includes(facts.level)) return "דרגה שלא נבחרה";
  if (profile.blockedWords.some((regex) => regex.test(job.title))) return "מילה פוסלת בכותרת";
  if (facts.remote && facts.remoteScope === "other" && !facts.cities.length) return "מהבית רק ממדינה אחרת";
  if (facts.cities.length && !(remoteHere(facts) && profile.remoteOk) && !isVeryHybrid(facts, profile) && facts.cities.every((city) => profile.excluded.has(city))) return "מיקום שנפסל";
  if (profile.wanted.length && !profile.wantedFromResume && role === 0) return "תחום אחר";
  if (role === 0 && notHighTech(job)) return "לא משרת הייטק";
  return null;
}

// Not a high-tech job at all (her decision, 16.12.2026: "a place Haredi women work at, but I won't go clean
// there"): the title names no software role (role 0), the posting asks no technology skill, and the title has no
// technology word. Tax, audit, legal, sales, training. DevOps, QA, analysts, product and chip design stay.
const NON_TECH_FAMILIES = new Set(["finance", "office", "people", "customers", "marketing", "operations", "spoken"]);
const NON_TECH_SKILLS = new Set(["Excel", "ניהול פרויקטים", "PMP"]);
const TECH_TITLE =
  /develop|engineer|program|software|devops|\bqa\b|test|data|analyst|architect|product|design|cyber|security|\bit\b|noc|cloud|system|\bsap\b|salesforce|crm|erp|dba|\bai\b|\bml\b|tech|digital|web|mobile|app|infra|network|מפתח|מתכנת|תוכני?תן|תכני?תן|תוכנה|פיתוח|בודק|בדיקות|דאטה|נתונים|מנתח|ארכיטקט|מוצר|מעצב|עיצוב|סייבר|אבטחת|מערכות|מחשוב|ענן|תשתיות|טכנולוג|דיגיטל|בינה|אפליקצי|הנדס|מהנדס/i;
function notHighTech(job) {
  // "Audit Senior - High Tech Sector": the clients' sector, not the job.
  if (TECH_TITLE.test(job.title.replace(/(?:high[- ]?tech|הייטק)\s+(?:sector|industry|companies|clients)|(?:סקטור|תחום|מגזר)\s+ה?הייטק/gi, ""))) return false;
  const tech = job.facts.groups.some(({ names }) => names.some((name) => !NON_TECH_SKILLS.has(name) && !NON_TECH_FAMILIES.has(familyOf(name))));
  return !tech;
}

// The place is the user's own wish, not a requirement: it orders the cards (rank) and shows as a tag, and never
// changes the fit (her plan, 16.12.2026). Points taken off the rank for each place score.
const PLACE_RANK = { 100: 0, 85: 3, 80: 3, 75: 5, 55: 5, 20: 15 };

/** What the resume has of the posting's skills, for the card's lists. */
function lists(statuses, extraFound) {
  const matched = statuses.filter(({ status }) => status === "have").flatMap(({ names }) => names);
  return {
    matched: [...new Set([...matched, ...extraFound])],
    close: statuses.filter(({ status }) => status === "similar").map(({ label, similar }) => `${label} (יש: ${similar})`),
    missing: statuses.filter(({ required, status }) => required && status === "missing").map(({ label }) => label),
    bonusMissing: statuses.filter(({ required, status }) => !required && status === "missing").map(({ label }) => label),
  };
}

// Facts stored by an older version wait for the scan to read the job again (5 ms a job, too slow for the panel; a site
// blocked by the filter may wait long). Meanwhile the cheap parts are read again here, and the old "core", which
// counted any line of the posting (FACTS_VERSION 14), is kept only where it came from the title.
function currentFacts(job) {
  const { facts } = job;
  if (!facts || facts.version === FACTS_VERSION) return job;
  return { ...job, facts: { ...facts, roles: findRoles(job.title), level: findLevel(job.title), ...postingNeeds(job.title, job.text ?? ""),
    groups: facts.version >= 15 ? facts.groups ?? [] : (facts.groups ?? []).map((group) => ({ ...group, core: Boolean(group.core && group.inTitle) })) } };
}

export function evaluate(stored, profile) {
  const job = currentFacts(stored);
  const { facts } = job;
  // 0 for a title of a known kind that is another field; null when the title's kind is unknown ("AI Agent Engineer"),
  // which is "can't tell", not "another field" (a review, 16.12). The hiding rule keeps the plain score.
  const roleFound = profile.wanted.length ? roleScore(job.title, facts.roles, profile.wanted) : null;
  const role = roleFound === 0 && !facts.roles?.length ? null : roleFound;

  const extraFound = profile.extra.filter(({ regex }) => regex.test(job.text)).map(({ name }) => name);
  // A resume in the posting's language comes first; among those, the one whose skills fit best.
  // With no resume in that language, all of them compete.
  const language = languageOf(`${job.title}\n${job.text}`);
  const perResume = profile.resumes.map((resume, index) => {
    const statuses = groupStatus(facts.groups ?? [], resume.skills);
    return { index, name: resume.name, language: resume.language, statuses, share: shareOf(statuses) };
  });
  const sameLanguage = perResume.filter((resume) => resume.language === language);
  const candidates = sameLanguage.length ? sameLanguage : perResume;
  // Equal skills: the AI version of the resume for an AI/LLM job, the plain one for any other.
  const aiJob = /(?<![\p{L}])(?:AI|LLM|GenAI|ML|NLP)(?![\p{L}])|machine learning|בינה מלאכותית/iu.test(job.title) || (facts.groups ?? []).some(({ names }) => names.includes("LLM"));
  const fits = (resume) => profile.resumes[resume.index].ai === aiJob;
  // Still equal: the version marked as default in the settings, if one is.
  const before = (b, a) => b.share > a.share || (b.share === a.share && (fits(b) !== fits(a) ? fits(b) : b.index === profile.defaultResume));
  const strongest = (list) => list.reduce((a, b) => (before(b, a) ? b : a), list[0]);
  // The skills (and the fit) come from the version that shows the most of them: her versions hold the
  // same experience, and a skill one of them words differently ("microservice components") is still hers.
  const best = strongest(candidates);
  // The version to send: one whose headline names the job's kind (a Backend version for a Backend job,
  // the Full Stack one for Full Stack), else the strongest.
  // A title that names no kind of hers ("מפתח/ת תוכנה", "Software Developer"): the posting's skills decide.
  // Angular/React/HTML asked = Full Stack, server skills only = Backend, nothing of either = Full Stack, the
  // general one. Before (22.12.2026, Ness and Logica "מפתח/ת תוכנה" with .NET + Angular + React) a tie kept the
  // first version in the list, which happened to be Backend.
  const titleKind = (resume) => (facts.roles ?? []).find((name) => profile.resumes[resume.index].roles?.has(name)) ?? null;
  const families = new Set((facts.groups ?? []).flatMap(({ names }) => names.map(familyOf)));
  const front = families.has("frontend") || families.has("web");
  // An AI/LLM job keeps the AI version, as the tie-break above does.
  const postingKinds = [...(aiJob ? ["AI Development"] : []),
    ...(front ? ["Full Stack", "Frontend"] : families.has("backend") ? ["Backend"] : ["Full Stack"])];
  const skillsKind = (resume) => postingKinds.find((name) => profile.resumes[resume.index].roles?.has(name)) ?? null;
  const byTitle = candidates.filter(titleKind);
  const roleOf = byTitle.length ? titleKind : skillsKind;
  const ofRole = byTitle.length ? byTitle : candidates.filter(skillsKind);
  const send = ofRole.length ? strongest(ofRole) : best;

  const junior = belowLevel(facts, profile);
  const screening = judge({ title: job.title, facts, role, statuses: best?.statuses ?? [], profileYears: profile.years, leads: profile.leads,
    depth: best ? profile.resumes[best.index].depth : null, degree: profile.degree, actual: profile.skillActual ?? null });
  const place = scorePlace(facts, profile);
  const parts = { role, place, years: facts.years || null };
  const score = deckScore(screening, profile.minScore);

  const favourite = profile.companyPriority[job.companyKey] === "high";
  // The employer's reports; a staffing agency's are apart (lib/sheet-match.js) and don't add rank.
  const { sheet, agency, agencySheet } = sheetMatch(job);
  return {
    // score: where the card goes (decks, badge, automatic applying, see lib/recruiter.js deckScore);
    // fit: the one number shown, the share of the must requirements met (null when too little to judge).
    score,
    fit: screening.fit,
    minScore: profile.minScore, // for the AI's update (ai-panel.js withAi)
    rank: score + (favourite ? 10 : 0) + sheetBonus(sheet) + environmentBonus(job) - (junior ? BELOW_LEVEL_RANK : 0)
      - (PLACE_RANK[place] ?? 0) - (screening.verdict === "no" ? 20 : 0),
    favourite,
    belowLevel: junior,
    screen: screening,
    sheet,
    agencySheet: agencySheet.length ? { name: agency, rows: agencySheet } : null,
    // What employees report on the terms at the staffing or IT-services company (lib/terms.js); no rank.
    terms: termsFor([agency, job.facts?.gov?.agency, job.postedBy, job.company]),
    hidden: hiddenReason(job, profile, roleFound),
    parts,
    language,
    resume: send && { index: send.index, name: send.name, sameLanguage: send.language === language, role: roleOf(send),
      roleFrom: byTitle.length ? "title" : "requirements" },
    ...lists(best?.statuses ?? [], extraFound),
  };
}

/** What isn't in the fit and still matters to her: the kind of job, the years, the place, the level. */
export function explain(job, result, profile) {
  const { facts } = job;
  const { parts } = result;
  const sentences = [];
  const sought = profile.wantedFromResume ? "שבכותרת קורות החיים" : "שחיפשת";
  if (parts.role === 100) sentences.push(`התפקיד הוא מהסוג ${sought}.`);
  else if (parts.role === 80) sentences.push(`התפקיד מאותו תחום פיתוח ${sought}, אבל לא בדיוק אותו סוג.`);
  else if (parts.role === 0 && profile.wantedFromResume) sentences.push("התפקיד בתחום אחר מזה שבכותרת קורות החיים. אפשר לכתוב בהגדרות אילו תפקידים לחפש.");
  else if (parts.role === null && profile.wanted.length) sentences.push("סוג התפקיד בכותרת לא מוכר לתוסף, ולכן הוא נשפט לפי הדרישות בלבד.");

  const yours = profile.yearsFromDates ? " (לפי התאריכים בקורות החיים)" : profile.yearsFromResume ? " (לפי קורות החיים)" : "";
  if (facts.years) {
    if (profile.years === null || profile.years === undefined || profile.years === "") sentences.push(`נדרשות ${facts.years} שנות ניסיון.`);
    else sentences.push(`נדרשות ${facts.years} שנות ניסיון, ויש לך ${profile.years}${yours}.`);
  }
  if (result.belowLevel) sentences.push(`המשרה מיועדת למתחילים, מתחת לניסיון שלך (${profile.years} שנים), ולכן היא מופיעה אחרי משרות ברמה שלך.`);
  if (parts.place === 20) sentences.push("המיקום לא נמצא ברשימות שלך. זה לא משנה את אחוז ההתאמה, רק מוריד את המשרה בסדר.");
  if (parts.place === 55) sentences.push("לא צוינה עיר במודעה.");
  if (facts.hybrid && facts.officeDays !== null && !facts.cities.some((city) => profile.preferred.has(city)) && isVeryHybrid(facts, profile))
    sentences.push(facts.mostlyHome ? "לפי המודעה רוב השבוע מהבית, ולכן המשרה נחשבת מתאימה גם ממקום רחוק." : `המשרה היברידית עם ${facts.officeDays} ימים במשרד, ולכן נחשבת מתאימה גם ממקום רחוק.`);
  return sentences.join(" ");
}

export function placeLabel({ location, facts }) {
  if (!facts.cities.length) return location || "לא צוין מיקום";
  const regions = [...new Set(facts.cities.map(regionOf))];
  return facts.cities.length === 1 ? `${facts.cities[0]} (${regions[0]})` : facts.cities.join(", ");
}

export function hybridLabel({ facts }) {
  if (!facts.hybrid) return "";
  if (facts.mostlyHome) return "היברידי, רוב השבוע מהבית";
  return facts.officeDays === null ? "היברידי" : facts.officeDays === 1 ? "היברידי, יום אחד במשרד" : `היברידי, ${facts.officeDays} ימים במשרד`;
}

/** The card's notes on the way of working: from home and from where, hybrid, hours, freelance. */
export function workLabels(job) {
  const { facts } = job;
  const notes = [];
  if (!remoteHere(facts)) notes.push(hybridLabel(job));
  else if (facts.remoteScope === "europe") notes.push("מהבית מאירופה, לבדוק אם גם מישראל");
  else if (facts.remoteScope === "open" && !facts.cities.length) notes.push("מהבית, פתוחה גם לישראל");
  else notes.push("אפשר מהבית");
  if (facts.remote && facts.remoteScope === "other") notes.push(`מהבית רק מ-${facts.remoteFrom || "מדינה אחרת"}`);
  if (facts.hours) notes.push(`שעות: ${facts.hours}`);
  if (facts.contractor) notes.push("העסקה כפרילנסר (contractor)");
  return notes.filter(Boolean);
}

export const levelLabel = ({ facts }) => (facts.level === "regular" ? "" : LEVEL_NAMES[facts.level]);
