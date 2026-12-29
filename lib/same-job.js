// Finds the same job published in several places: the company's site, job boards and staffing agencies.
// "same" postings become one card; "likely" ones are only pointed out, with the words "בסבירות גבוהה".
import { AGENCY_SITES } from "./agency-list.js";
import { AGENCIES } from "./government.js";
import { sameCompany } from "./boards.js";
import { requirementsOf } from "./requirements.js";

// Hebrew gender forms: "מפתח/ת", "מפתח.ת" and "מפתחת" are one word, and so are "אפליקטיבי/ת" and "אפליקטיבית".
const GENDER = /\s?[/.]\s?(?:ת|ית|ה|יות|ות|ים|ן|תית)(?![א-ת])/g;
const ENDING = /(?<=[א-ת]{3})(?:ית|ות|ים|י|ת|ה)$/;
const STOP = new Set(["דרוש", "דרושה", "דרושים", "דרושות", "של", "עם", "את", "או", "in", "the", "a", "an", "for", "and", "of", "to", "at", "or", "with", "il", "israel", "ישראל"]);
// Words in titles that tell who posted and how, not what the job is: "ONE מגייסת", "משרה בלעדית", "לארגון גדול".
const TITLE_NOISE = /^(?:מגייס|מגייסת|מגייסים|ארגון|לארגון|חבר|לחבר|חברת|לחברת|משר|בלעד|זמנ|גדול|מוביל|ממשלת|למשרד|משרד|one|וואן|matrix|מטריקס|למטריקס|תגבור|תיגבור|sqlink|אמן|ak|ih)$/;
// Reference numbers that agencies add to titles: "[IH 26229]", "(AK 27702)", "( AK)".
const CODE = /[[(][^\])]*(?:\d|\b(?:AK|IH)\b)[^\])]*[\])]/gi;
const words = (text) =>
  text
    .toLowerCase()
    .replace(GENDER, "")
    .replace(/[^\p{L}\p{N}+#]+/gu, " ")
    .split(" ")
    .filter((word) => word.length > 1 && !STOP.has(word))
    .map((word) => word.replace(ENDING, ""));
const titleWords = (title) => words(title.replace(CODE, " ")).filter((word) => !TITLE_NOISE.test(word));

// Worked out once for each version of a posting.
const cache = new Map();
function signature(job) {
  const id = `${job.id}|${job.text.length}|${job.title}`;
  if (!cache.has(id)) {
    const body = words(job.text).slice(0, 700);
    const shingles = new Set();
    for (let i = 0; i + 3 <= body.length; i++) shingles.add(body.slice(i, i + 3).join(" "));
    cache.set(id, { title: new Set(titleWords(job.title)), shingles, bag: new Set(body) });
  }
  return cache.get(id);
}

const dice = (a, b) => {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const item of a) if (b.has(item)) shared++;
  return (2 * shared) / (a.size + b.size);
};

/** How alike two job titles are, 0 to 1. */
export const titleSimilarity = (a, b) => dice(new Set(titleWords(a)), new Set(titleWords(b)));

/** How much of the shorter text the longer one holds, 0 to 1; null when either is too short to tell. */
function textOverlap(a, b) {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  if (small.size < 15) return null;
  let shared = 0;
  for (const item of small) if (large.has(item)) shared++;
  return shared / small.size;
}

/** Where a job comes from: one source never holds the same job twice. */
export function sourceOf(job) {
  if (job.companyKey !== "page") return job.companyKey;
  try {
    return new URL(job.url).hostname.replace(/^www\./, "");
  } catch {
    return job.url;
  }
}

/** 0: the company's own site, 1: a staffing agency, 2: a job board. The card shows the lowest. */
export function kindOf(job) {
  if (job.facts.board) return 2;
  if (job.facts.recruiter || AGENCIES.some(({ nameRegex, alsoEmployer }) => !alsoEmployer && nameRegex.test(job.company ?? ""))) return 1;
  return 0;
}

const employerOf = (job) => job.facts.employer ?? "";
const isGovernment = (job) => Boolean(job.facts.gov?.government || job.facts.gov?.agency);

/**
 * "same", "likely" or null, with a score for picking the best of several. Two staffing agencies, or an
 * agency and a government body, are the same job for sure only when both give the same tender number:
 * otherwise "likely" at most, since agencies copy postings for different positions.
 */
export function compare(a, b) {
  const byLines = sameTenderByRequirements(a, b);
  if (byLines) return byLines;
  const result = compareTexts(a, b);
  if (result?.verdict === "likely" && apart(a, b)) return null;
  if (result?.verdict !== "same") return result;
  const [ga, gb] = [a.facts.gov ?? {}, b.facts.gov ?? {}];
  const government = isGovernment(a) || isGovernment(b);
  const sameTender = ga.tender && ga.tender === gb.tender;
  if (government && ga.agency !== gb.agency && !sameTender) return { verdict: "likely", score: result.score };
  return result;
}

// A job board holds the postings of many companies and agencies: two of them may post the same job there
// (two agencies on one tender). Postings of one poster on one source are still never the same job.
const posterOf = (job) => job.postedBy || job.company || "";
const onePoster = (a, b) => !(a.facts.board && b.facts.board) || sameCompany(posterOf(a), posterOf(b)) !== false;

// A position's own number where two sources share one numbering: Jobify's "-emp" ids end in the number on the
// company's own site (116_1008611-emp = Elad 1008611, 8_80489-emp = Matrix 80489), and an agency read through
// its Drushim page keeps Drushim's code. A job page she opened or followed on an agency's site (.../jobs/22337/) has
// the number in its address. The same number is the same job; another number, another position.
const AGENCY_BY_HOST = new Map(AGENCY_SITES.filter(({ id }) => !id.includes("drushim.co.il")).map(({ id, name }) => [new URL(id).hostname, name]));
function ownNumber(job) {
  const company = posterOf(job);
  const emp = job.id.match(/^jobify:\d+_(\d+)-emp$/);
  if (emp) return { numbering: "site", number: emp[1], company };
  const opened = job.id.match(/^(?:page|site):https?:\/\/([^/]+)\/jobs\/(\d+)\/?$/);
  if (opened && AGENCY_BY_HOST.has(opened[1])) return { numbering: "site", number: opened[2], company: AGENCY_BY_HOST.get(opened[1]) };
  const number = job.id.match(/^[\w-]+:(\d+)$/)?.[1];
  if (!number) return null;
  if (job.companyKey === "board:drushim") return { numbering: "drushim", number, company };
  if (!job.companyKey?.startsWith("agency:")) return null;
  let host = "";
  try { host = new URL(job.url).hostname; } catch {}
  return { numbering: /(?:^|\.)drushim\.co\.il$/.test(host) ? "drushim" : "site", number, company };
}
/** Two different positions by their own numbers. */
const otherNumber = (na, nb) => Boolean(na && nb && na.numbering === nb.numbering && na.number !== nb.number && sameCompany(na.company, nb.company) === true);

function compareTexts(a, b) {
  if (sourceOf(a) === sourceOf(b) && onePoster(a, b)) return null;
  const [na, nb] = [ownNumber(a), ownNumber(b)];
  if (na && nb && na.numbering === nb.numbering && sameCompany(na.company, nb.company) === true) return na.number === nb.number ? { verdict: "same", score: 3 } : null;
  const [ga, gb] = [a.facts.gov ?? {}, b.facts.gov ?? {}];
  if (ga.ministry && gb.ministry && ga.ministry !== gb.ministry) return null;
  const [sa, sb] = [signature(a), signature(b)];
  const title = dice(sa.title, sb.title);
  if (ga.tender && gb.tender) return ga.tender === gb.tender && title >= 0.25 ? { verdict: "same", score: 2 + title } : null;
  if (title < 0.4) return null;
  const employers = sameCompany(employerOf(a), employerOf(b));
  if (employers === false) return null;
  const text = textOverlap(sa.shingles, sb.shingles);
  const score = title + (text ?? 0);
  // Copied text, or the same company with the same title.
  if (text !== null && text >= 0.6 && title >= 0.5) return { verdict: "same", score };
  if (employers && title >= 0.75 && (text === null || text >= 0.25)) return { verdict: "same", score };
  // One staffing agency posting a job on its own site and on a board: the same text is "same";
  // the same words in other sentences are "likely", since agencies write a new posting for each board.
  if (ga.agency && ga.agency === gb.agency && title >= 0.5) {
    if (text !== null && text >= 0.3) return { verdict: "same", score };
    const words = textOverlap(sa.bag, sb.bag);
    if (words !== null && words >= 0.3) return { verdict: "likely", score: title + words / 2 };
  }
  if (employers && title >= 0.9) return { verdict: "likely", score };
  // An agency and a board, or two agencies, with the employer hidden: a similar title and some shared text.
  if (title >= 0.6 && text !== null && text >= 0.3) return { verdict: "likely", score };
  if (isGovernment(a) && isGovernment(b) && title >= 0.7 && skillOverlap(a, b) >= 0.7 && (!a.facts.years || !b.facts.years || a.facts.years === b.facts.years)) return { verdict: "likely", score };
  return null;
}

// Kinds of position a title names. A "likely" pair whose titles name different kinds (a tester and a
// developer, a team lead and a developer, DevOps and Full Stack) is two positions, however alike the
// agency's wording. Front/back/full stack differ only when both titles say one.
const KINDS = [
  ["lead", /ראש צוות|ר"צ|מוביל\S* צוות|team ?lead|tech ?lead|\bmanager\b|מנהל/i],
  ["test", /בודק|\bqa\b|tester|\btesting\b|בדיקות/i],
  ["analyst", /מנתח|analyst|אנליסט/i],
  ["architect", /ארכיטקט|architect/i],
  ["devops", /devops|דבאופס/i],
  ["automation", /אוטומציה|automation/i],
  ["data", /\bdata\b|דאטה|\bbi\b|\bdba\b/i],
  ["mobile", /mobile|מובייל|\bios\b|android|אנדרואיד/i],
];
const STACKS = [["front", /front ?-?end|פרונט/i], ["back", /back ?-?end|בק ?-?אנד|בקאנד/i], ["full", /full ?-?stack|פול ?-?סט/i]];
const tagsOf = (list, title) => list.filter(([, re]) => re.test(title)).map(([tag]) => tag).join();
const levelOf = (title) => title.match(/רמה\s*([א-ט])['׳]?(?![א-ת])/)?.[1] ?? "";
function apart(a, b) {
  if (tagsOf(KINDS, a.title) !== tagsOf(KINDS, b.title)) return true;
  const [sa, sb] = [tagsOf(STACKS, a.title), tagsOf(STACKS, b.title)];
  if (sa && sb && sa !== sb) return true;
  const [la, lb] = [levelOf(a.title), levelOf(b.title)];
  if (la && lb && la !== lb) return true;
  const [ca, cb] = [a.facts.cities ?? [], b.facts.cities ?? []];
  return ca.length > 0 && cb.length > 0 && !ca.some((city) => cb.includes(city));
}

// One tender posted by two agencies with no tender number (her rule, 16.12.2026): agencies copy the ministry's
// requirements word for word, so nearly all requirement lines alike, in the same city, with the same years and
// the same kind of position, is one tender. A different tender number or ministry is never one; a line is
// "alike" when its words are (dice ≥ 0.8). Returns { verdict: "same", requirements: true } or null.
const reqCache = new Map();
function requirementLines(job) {
  const id = `${job.id}|${job.text.length}`;
  if (!reqCache.has(id)) {
    const { must, bonus } = requirementsOf(job.text);
    reqCache.set(id, [...must, ...bonus].map((line) => new Set(words(line))).filter((set) => set.size >= 2));
  }
  return reqCache.get(id);
}
const shareAlike = (from, to) => from.filter((line) => to.some((other) => dice(line, other) >= 0.8)).length / from.length;

export function sameTenderByRequirements(a, b) {
  if (!isGovernment(a) || !isGovernment(b)) return null;
  if (sourceOf(a) === sourceOf(b) && onePoster(a, b)) return null;
  const [ga, gb] = [a.facts.gov ?? {}, b.facts.gov ?? {}];
  if (ga.tender && gb.tender) return null; // compareTexts decides by the numbers
  if (ga.ministry && gb.ministry && ga.ministry !== gb.ministry) return null;
  const [na, nb] = [ownNumber(a), ownNumber(b)];
  if (otherNumber(na, nb)) return null;
  const [ca, cb] = [a.facts.cities ?? [], b.facts.cities ?? []];
  if (!ca.length || !cb.length || !ca.some((city) => cb.includes(city))) return null;
  if ((a.facts.years ?? 0) !== (b.facts.years ?? 0) || apart(a, b)) return null;
  const [la, lb] = [requirementLines(a), requirementLines(b)];
  if (la.length < 3 || lb.length < 3) return null;
  const [small, large] = la.length <= lb.length ? [la, lb] : [lb, la];
  const share = shareAlike(small, large);
  if (share < 0.8 || shareAlike(large, small) < 0.6) return null;
  return { verdict: "same", score: 2 + share, requirements: true };
}

function skillOverlap(a, b) {
  const names = (job) => new Set(job.facts.groups.filter(({ weight }) => weight > 1).flatMap(({ names }) => names));
  const [x, y] = [names(a), names(b)];
  return x.size >= 3 && y.size >= 3 ? dice(x, y) : 0;
}

/**
 * The jobs as groups: [{ primary, members, likely }]. `members` are the same job in several places,
 * at most one from each source; `primary` is the one to show, the company's own site first.
 * `likely` holds jobs of other groups that are very likely the same.
 */
export function groupJobs(jobs) {
  const list = [...jobs].filter((job) => job.facts?.version);
  const sigs = list.map(signature);
  // Compare only jobs that share a title word, and leave out words shared by very many jobs.
  const byWord = new Map();
  list.forEach((job, index) => {
    for (const word of sigs[index].title) byWord.has(word) ? byWord.get(word).push(index) : byWord.set(word, [index]);
  });
  const byTender = new Map();
  list.forEach((job, index) => {
    const tender = job.facts.gov?.tender;
    if (tender) byTender.has(tender) ? byTender.get(tender).push(index) : byTender.set(tender, [index]);
  });
  const pairs = new Map();
  const consider = (indexes) => {
    for (let i = 0; i < indexes.length; i++)
      for (let j = i + 1; j < indexes.length; j++) {
        const [x, y] = indexes[i] < indexes[j] ? [indexes[i], indexes[j]] : [indexes[j], indexes[i]];
        const key = `${x}|${y}`;
        if (pairs.has(key)) continue;
        pairs.set(key, compare(list[x], list[y]));
      }
  };
  // Government postings in one city: two agencies may title one tender in other words (sameTenderByRequirements).
  const byCity = new Map();
  list.forEach((job, index) => {
    if (isGovernment(job)) for (const city of job.facts.cities ?? []) byCity.has(city) ? byCity.get(city).push(index) : byCity.set(city, [index]);
  });
  for (const indexes of byWord.values()) if (indexes.length <= 300) consider(indexes);
  for (const indexes of byTender.values()) consider(indexes);
  for (const indexes of byCity.values()) if (indexes.length <= 400) consider(indexes);

  // Join the surest pairs first; a group never takes two jobs from one source.
  const group = list.map((_, index) => index);
  const find = (index) => (group[index] === index ? index : (group[index] = find(group[index])));
  const sources = list.map((job) => new Set([sourceOf(job)]));
  // Nor two positions with different numbers, joined through a third posting that has only a title
  // (Logica 22337 and 22420, both "מפתח/ת תוכנה", through duallin).
  const numbers = list.map((job) => [ownNumber(job)].filter(Boolean));
  const clash = (gx, gy) => numbers[gx].some((na) => numbers[gy].some((nb) => otherNumber(na, nb)));
  const found = [...pairs].filter(([, result]) => result).map(([key, result]) => [...key.split("|").map(Number), result]);
  found.sort((a, b) => (a[2].verdict === b[2].verdict ? b[2].score - a[2].score : a[2].verdict === "same" ? -1 : 1));
  const likelyPairs = [];
  const byRequirements = []; // joined as one tender by alike requirements only: the card says so
  for (const [x, y, { verdict, requirements }] of found) {
    const [gx, gy] = [find(x), find(y)];
    if (gx === gy) continue;
    if (verdict === "same" && ![...sources[gy]].some((source) => sources[gx].has(source)) && !clash(gx, gy)) {
      group[gy] = gx;
      sources[gy].forEach((source) => sources[gx].add(source));
      numbers[gx].push(...numbers[gy]);
      if (requirements) byRequirements.push(x);
    } else likelyPairs.push([x, y]);
  }

  const groups = new Map();
  list.forEach((job, index) => {
    const root = find(index);
    if (!groups.has(root)) groups.set(root, { members: [], likely: [] });
    groups.get(root).members.push(job);
  });
  for (const [x, y] of likelyPairs) {
    const [gx, gy] = [groups.get(find(x)), groups.get(find(y))];
    if (gx === gy) continue;
    if (!gx.likely.includes(list[y])) gx.likely.push(list[y]);
    if (!gy.likely.includes(list[x])) gy.likely.push(list[x]);
  }
  const open = (job) => (job.closed ? 1 : 0);
  for (const entry of groups.values()) {
    entry.members.sort((a, b) => open(a) - open(b) || kindOf(a) - kindOf(b) || (b.foundAt ?? 0) - (a.foundAt ?? 0));
    entry.primary = entry.members[0];
  }
  for (const index of byRequirements) groups.get(find(index)).byRequirements = true;
  return [...groups.values()];
}
