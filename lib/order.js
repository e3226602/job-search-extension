// Where a card comes from, and the order of the cards (her plan, 16.12.2026):
//   1. a company of the Haredi workplaces sheet first, also when a staffing agency or a job board posted it;
//   2. then the score, in both parts (her word, 16.12; it replaced "this week first, then source, then rank");
//   3. a tie: the company's own site and the community sources (Kedem, Google groups, duallin), then the staffing
//      agencies, then the job boards; then this week's jobs before older ones; then the rank.
// A tender posted on a job board is a real position: it counts as a staffing agency's. An agency's posting
// without a tender that is not on the agency's own site (which the extension reads) stays a job board's, with
// "לא נמצאה באתר של X": agencies post such ads to collect resumes.
import { AGENCY_SITES } from "./agency-list.js";
import { boardOf, careersOf, sameCompany } from "./boards.js";
import { isAgencyName } from "./government.js";
import { daysSince } from "./matcher.js";
import { titleSimilarity } from "./same-job.js";

export const SOURCE_TABS = [
  ["all", "הכל"],
  ["company", "אתרי חברות"],
  ["community", "קהילה"],
  ["agency", "חברות כח אדם"],
  ["board", "אתרי דרושים"],
];
const TIER = { company: 0, community: 0, agency: 1, board: 2 };
// A sheet company's job comes first only from this many points under the minimum score ("שווה הצצה" near the line).
export const SHEET_NEAR = 10;
const COMMUNITY_KEYS = new Set(["board:kedem", "board:kedem-forum", "board:duallin"]);
const COMMUNITY_BOARDS = /קדם|duallin/i; // a page checked from an open tab of one of them
// Staffing agencies whose own sites are read: ONE is a "site" in lib/companies.js.
const READ_AGENCIES = [...AGENCY_SITES.flatMap(({ name, aliases }) => [name, ...aliases]), "ONE", "וואן"];
const agencyIsRead = (name) => READ_AGENCIES.some((other) => sameCompany(name, other) === true);

/** The staffing agency that posted a job, as far as it says: "" when none. */
function agencyOf(job) {
  const gov = job.facts?.gov ?? {};
  if (gov.agency) return gov.agency;
  if (job.facts?.recruiter && job.postedBy) return job.postedBy;
  // An agency whose site is read, by any of its names: "א.מ.ן מחשבים בע"מ" on Jobify is Aman.
  const named = [job.postedBy, job.company].find((name) => name && agencyIsRead(name));
  if (named) return named;
  if (job.facts?.board) return "";
  return isAgencyName(job.company ?? "", job.text?.slice(0, 1200) ?? "") ? job.company : "";
}

/**
 * One posting's kind: { kind: company | community | agency | board, board, agency, tender, notOnSite }.
 * `notOnSite`: an agency whose site is read, and the posting (no tender) was not found there.
 */
export function postingSource(job) {
  const key = job.companyKey ?? "";
  const board = job.facts?.board ?? "";
  const gov = job.facts?.gov ?? {};
  const tender = Boolean(gov.tender || gov.ministry || gov.government);
  if (key.startsWith("group:") || COMMUNITY_KEYS.has(key) || (key === "page" && COMMUNITY_BOARDS.test(board)))
    return { kind: "community", board: board || (key.startsWith("group:") ? "קבוצה" : ""), agency: "", tender };
  if (key.startsWith("civilservice:")) return { kind: "company", board: "", agency: "", tender };
  const agency = agencyOf(job);
  if (key.startsWith("agency:")) return { kind: "agency", board: "", agency: agency || job.company, tender };
  if (board) {
    if (agency && tender) return { kind: "agency", board, agency, tender };
    if (agency && onSite(job, agency) === false) return { kind: "board", board, agency, tender, notOnSite: agency };
    if (agency) return { kind: "agency", board, agency, tender };
    return { kind: "board", board, agency: "", tender };
  }
  return agency ? { kind: "agency", board: "", agency, tender } : { kind: "company", board: "", agency: "", tender };
}

// The jobs and companies the panel holds, so that "not on the agency's site" asks what the card's "where"
// part asks (panel.js applyTarget): the agency's careers site is read, and no open job there has a like title.
let context = null;
const onSiteCache = new Map();
/** Called by the panel after loading: every stored job and the companies (getCompanies). */
export function setOrderContext(jobs, companies) {
  const titles = new Map();
  for (const job of jobs) {
    if (job.closed || job.goneAt || boardOf(job.url)) continue;
    titles.has(job.companyKey) ? titles.get(job.companyKey).push(job.title) : titles.set(job.companyKey, [job.title]);
  }
  context = { titles, companies };
  onSiteCache.clear();
}
/** true: the agency's site has a job with a like title; false: its site is read and has none; null: can't tell. */
function onSite(job, agency) {
  if (!context) return agencyIsRead(agency) ? false : null;
  const key = `${job.id}|${agency}`;
  if (!onSiteCache.has(key)) {
    const careers = careersOf(agency, context.companies);
    onSiteCache.set(key, careers?.read && careers.key ? (context.titles.get(careers.key) ?? []).some((title) => titleSimilarity(job.title, title) >= 0.5) : null);
  }
  return onSiteCache.get(key);
}

/** A card's kind: the best of the places that published it. */
export function groupSource(group) {
  const all = group.members.map(postingSource);
  return all.reduce((a, b) => (TIER[b.kind] < TIER[a.kind] ? b : a));
}

/** The earliest day any of the card's places gives: a job board's re-posted ad doesn't make the job new. */
export function cardTime(group) {
  const times = group.members.map((job) => job.postedAt ?? job.updatedAt ?? job.foundAt).filter(Boolean);
  return times.length ? Math.min(...times) : 0;
}

/**
 * Sorts a deck's cards [{ job, result, group }] in place. The sheet comes first only for a job near or above the minimum score (her word, 16.12).
 * Then the score alone decides, in the sheet's part and in the rest (her word, 16.12: an older 89 came 11th, after this week's 70s).
 */
export function sortCards(cards, minScore = 0) {
  const keys = new Map(cards.map((card) => {
    const time = cardTime(card.group);
    return [card, {
      sheet: card.result.sheet?.length && card.result.score >= minScore - SHEET_NEAR ? 0 : 1,
      week: daysSince(time) <= 7 ? 0 : 1,
      tier: TIER[groupSource(card.group).kind],
      score: card.result.score,
      rank: card.result.rank,
      time,
    }];
  }));
  return cards.sort((a, b) => {
    const [x, y] = [keys.get(a), keys.get(b)];
    if (x.sheet !== y.sheet) return x.sheet - y.sheet;
    // The score decides in both parts (her word, 16.12); source, week and rank only break a tie.
    return y.score - x.score || x.tier - y.tier || x.week - y.week || y.rank - x.rank || y.time - x.time;
  });
}

/** The cards of one source tab. */
export const inTab = (cards, tab) => (tab === "all" ? cards : cards.filter(({ group }) => groupSource(group).kind === tab));

/** The card's line about its source: "אתר דרושים: AllJobs", "חברת כח אדם: מטריקס (מכרז, דרך דרושים)". */
export function sourceLabel(group) {
  const source = groupSource(group);
  const via = source.board ? `, דרך ${source.board}` : "";
  if (source.kind === "community") return `קהילה: ${source.board || "קדם"}`;
  if (source.kind === "agency") return `חברת כח אדם: ${source.agency}${source.tender ? ` (מכרז${via})` : via ? ` (${via.slice(2)})` : ""}`;
  if (source.kind === "board") return `אתר דרושים: ${source.board}`;
  return "אתר החברה";
}

/** "לא נמצאה באתר של X": an agency's ad, no tender, and the agency's own site (which is read) doesn't have it. */
export function sourceNote(group) {
  const { notOnSite } = groupSource(group);
  return notOnSite ? `המודעה של ${notOnSite} לא נמצאה באתר שלה. ייתכן שזו מודעה כללית לאיסוף קורות חיים` : "";
}
