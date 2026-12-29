import { boardOf, careersOf, filteredAddress, jobFromPage, linkedinJob, sameCompany, searchLink } from "./lib/boards.js";
import { ringOf, screenBlock, screenTag } from "./screen-card.js"; // "בעיני מגייס": the fit and one of five answers (lib/recruiter.js)
import { companyFromLink } from "./lib/companies.js";
import { readResume } from "./lib/files.js";
import { GOV_LINKS } from "./lib/government.js";
import { FACTS_VERSION, daysSince, evaluate, explain, extractFacts, levelLabel, placeLabel, prepareProfile, workLabels } from "./lib/matcher.js";
import { readPage } from "./lib/page-reader.js";
import { storedJobOf } from "./lib/open-page.js";
import { parsePlaces } from "./lib/places.js";
import { LEVEL_NAMES } from "./lib/roles.js";
import { sheetParts } from "./sheet-panel.js";
import { BOARD_SOURCES } from "./lib/job-boards.js";
import { INDEED_SOURCE } from "./lib/indeed-scan.js";
import { DUALLIN_SOURCE } from "./lib/duallin-scan.js";
import { groupSources, parseGroups } from "./lib/groups.js";
import { applyEmailLine } from "./group-card.js";
import { askAccess, fillChecked } from "./autofill-panel.js";
import { aiChecks, aiParts, prepareAhead, withAi } from "./ai-panel.js";
import { callParts, fillRequirements, trackMatches } from "./calls-panel.js";
import { deckFilter, hideParts, renderHiddenCompanies } from "./company-filter.js";
import { peopleParts } from "./duallin-people.js";
import { groupJobs, kindOf, titleSimilarity } from "./lib/same-job.js";
import { inTab, setOrderContext, sortCards } from "./lib/order.js";
import { currentTab, renderSourceTabs, sourceParts } from "./source-tabs.js";
import { cardFilter, filtersOn, renderCardFilters, maybeShown } from "./deck-filters.js";
import { findSkills } from "./lib/skills.js";
import {
  APPLIED_STATUSES, getAddedCompanies, getCompanies, getJobsAndTracks, getOffered, getResumes, getScan, getSettings,
  removeJobs, removeTrack, saveAddedCompanies, saveJobs, saveOffered, saveResumes, saveSettings, saveTrack,
} from "./lib/store.js";
import { splitList, tidy } from "./lib/text.js";

const $ = (id) => document.getElementById(id);
const MAYBE_RANGE = 20; // points below the minimum score that are still "worth a look"
const FOLLOW_UP_DAYS = 7;

const STATUSES = {
  saved: "נשמרה",
  applied: "הוגשה",
  interview: "בתהליך ראיונות",
  offer: "התקבלה הצעה",
  rejected: "נדחתה",
};

let settings, resumes, profile, jobs, tracks, companies;
let groups = [];
let groupOf = new Map(); // job id -> its group (see lib/same-job.js)
let deck = "strong";
let decks = { strong: [], maybe: [] };
let shownId = null; // the job on the card, so a refresh doesn't move the user
const unsaved = new Map(); // job id -> a track from a card button, until it is in storage (decide)
let saving = Promise.resolve();
let aiByJob = new Map(); // job id -> the AI's check of it, which lowers the score for missing requirements (ai-panel.js)

function el(tag, props = {}, ...children) {
  const { dataset, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  Object.assign(node.dataset, dataset);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== ""));
  return node;
}
const button = (label, onclick, className = "") => el("button", { type: "button", className, onclick }, label);
const tone = (score) => (score >= 70 ? "good" : score >= 50 ? "mid" : "low");
const VERDICT = { good: "התאמה גבוהה", mid: "התאמה חלקית", low: "התאמה נמוכה" };
const dayLabel = (time) => {
  const days = daysSince(time);
  return days === 0 ? "היום" : days === 1 ? "אתמול" : `לפני ${days} ימים`;
};

// ---------- Data ----------

async function load() {
  [settings, resumes, { jobs, tracks }, companies] = await Promise.all([getSettings(), getResumes(), getJobsAndTracks(), getCompanies()]);
  for (const [id, track] of unsaved) tracks.set(id, track); // card buttons still being saved (decide)
  profile = prepareProfile(settings, resumes);
  // Jobs checked from open pages aren't read again by the scan, so their facts are renewed here.
  const stale = [...jobs.values()].filter((job) => job.companyKey === "page" && job.facts?.version !== FACTS_VERSION);
  for (const job of stale) jobs.set(job.id, { ...job, facts: extractFacts(job) });
  if (stale.length) await saveJobs(stale.map(({ id }) => jobs.get(id)));
  groups = groupJobs(jobs.values());
  setOrderContext(jobs.values(), companies); // "not on the agency's site", as the card's "where" part says (lib/order.js)
  groupOf = new Map(groups.flatMap((group) => group.members.map((job) => [job.id, group])));
  aiByJob = await aiChecks(groups.map((group) => group.primary), resumes, Number(settings.years) || 0);
  buildDecks();
  // The card of a checked page stays while it is on screen, also when a scan that ended would have hidden it.
  if (isPageCard() && groupOf.has(shownId) && !pageEntry("strong") && !pageEntry("maybe")) decks[deck].unshift(entryOf(groupOf.get(shownId)));
}

const trackedIn = (group) => group.members.filter((job) => tracks.has(job.id));

function buildDecks() {
  decks = { strong: [], maybe: [], visible: 0 };
  if (!resumes.length) return;
  // One card for each job, however many places published it.
  for (const group of groups) {
    const job = group.primary;
    if (job.closed) continue;
    const result = withAi(evaluate(job, profile), aiByJob.get(job.id));
    if (result.hidden) continue;
    decks.visible++;
    if (trackedIn(group).length) continue;
    if (result.score >= settings.minScore) decks.strong.push({ job, result, group });
    else if (result.score >= settings.minScore - MAYBE_RANGE) decks.maybe.push({ job, result, group });
  }
  // The Haredi sheet's companies, this week before older, own sites before agencies before boards, then match (lib/order.js).
  for (const list of [decks.strong, decks.maybe]) sortCards(list, settings.minScore);
}

// The cards on screen: one deck, the company search (company-filter.js) and the source tab (source-tabs.js).
// Also the date and score filters (deck-filters.js).
// A card the AI explanation moved to another deck (`leaving`) stays only while it is the open card.
// The card of a checked page shows whatever the filters say: the user asked about it.
const shownCards = (name) => {
  const list = inTab(cardFilter(deckFilter(decks[name].filter((entry) => !entry.leaving || entry.group.members.some(({ id }) => id === shownId)), $("deck-search").value)), currentTab());
  const checked = isPageCard() ? pageEntry(name) : null;
  return checked && !list.includes(checked) ? [checked, ...list] : list;
};
// "שווה הצצה" only when ticked in the filters box (her request, 16.12), or while a card checked from an open page is there.
let pageGroup = null; // the card of "בדיקת המשרה שבדף הפתוח" (showGroup)
let pageNote = ""; // what was done with the checked page, above its card
const isPageCard = () => Boolean(pageGroup?.members.some(({ id }) => id === shownId));
const pageEntry = (name) => decks[name].find(({ group }) => group.members.some(({ id }) => id === shownId));
const entryOf = (group) => ({ job: group.primary, result: withAi(evaluate(group.primary, profile), aiByJob.get(group.primary.id)), group });
const maybeOpen = () => maybeShown() || (deck === "maybe" && isPageCard());

async function refresh() {
  await load();
  renderJobs();
  renderTracking();
}

// ---------- Jobs ----------

async function renderScan() {
  const scan = await getScan();
  $("scan").disabled = Boolean(scan?.running);
  if (!scan) $("scan-status").textContent = "";
  else if (scan.running) $("scan-status").textContent = `מחפש משרות: ${scan.done} מתוך ${scan.total} חברות`;
  else {
    const failed = scan.failed.length ? ` אתרים שלא הצלחתי לבדוק הפעם: ${scan.failed.join(", ")}.` : "";
    const time = new Date(scan.finishedAt).toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" });
    $("scan-status").textContent = `${groups.filter(({ primary }) => !primary.closed).length} משרות בישראל${resumes.length ? `, ${decks.visible} מהן לפי ההגדרות שלך` : ""}. נבדק ${dayLabel(scan.finishedAt)} ב-${time}.${failed}`;
  }
  showFiltered(scan && !scan.running ? scan.filtered : []);
}

function hostOf(url) {
  try {
    return new URL(url).hostname;
  } catch {
    return url;
  }
}

/** The sources a content filter stopped, folded under the scan's line: each address and its companies. */
function showFiltered(list = []) {
  let box = $("filtered-status");
  if (!list?.length) return box?.remove();
  if (!box) {
    box = document.createElement("details");
    box.id = "filtered-status";
    box.className = "hint";
    box.dir = "rtl";
    $("scan-status").closest(".row").after(box);
  }
  const hosts = new Map();
  for (const { name, url } of list) hosts.set(hostOf(url), [...(hosts.get(hostOf(url)) ?? []), name]);
  const open = box.open;
  const summary = document.createElement("summary");
  summary.textContent = `${hosts.size} אתרים חסומים בסינון האינטרנט (${list.length} חברות)`;
  const items = document.createElement("ul");
  for (const [host, names] of hosts) {
    const item = document.createElement("li");
    const address = document.createElement("bdi");
    address.textContent = host;
    item.append(address, ` – ${[...new Set(names)].sort((a, b) => a.localeCompare(b)).join(", ")}`);
    items.append(item);
  }
  const copy = document.createElement("button");
  copy.type = "button";
  copy.className = "quiet";
  copy.textContent = "העתקת הכתובות לבקשה מהסינון";
  copy.onclick = async () => {
    await navigator.clipboard.writeText([...hosts.keys()].join("\n"));
    copy.textContent = "הועתק";
  };
  box.replaceChildren(summary, items, copy);
  box.open = open;
}

function renderJobs() {
  $("setup").hidden = resumes.length > 0;
  $("browser").hidden = resumes.length === 0;
  renderScan();

  const labels = { strong: "התאמות", maybe: "שווה הצצה" };
  if (deck === "maybe" && !maybeOpen()) deck = "strong";
  for (const tab of document.querySelectorAll("[data-deck]")) {
    const name = tab.dataset.deck;
    tab.hidden = name === "maybe" && !maybeOpen();
    tab.textContent = `${labels[name]} (${shownCards(name).length})`;
    tab.setAttribute("aria-pressed", String(name === deck));
  }

  const query = $("deck-search").value.trim(); // only one company's jobs (company-filter.js)
  renderCardFilters(renderJobs);
  renderSourceTabs(cardFilter(deckFilter(decks[deck], query)), renderJobs);
  const list = shownCards(deck);
  let index = list.findIndex(({ group }) => group.members.some(({ id }) => id === shownId));
  if (index < 0) index = 0;
  $("empty").hidden = list.length > 0;
  $("empty").textContent =
    query ? `אין ברשימה הזו משרות של "${query}".` : filtersOn() ? "אין ברשימה הזו משרות שעוברות את הסינון לפי תאריך והתאמה." : currentTab() !== "all" ? "אין ברשימה הזו משרות מהמקור הזה. אפשר לבחור \"הכל\" או מקור אחר." : deck === "strong" ? (maybeOpen() ? "אין כרגע התאמות חדשות. אפשר לבדוק ב\"שווה הצצה\" או להרחיב את ההגדרות." : "אין כרגע התאמות חדשות. אפשר לסמן בסינון \"להציג גם 'שווה הצצה'\" או להרחיב את ההגדרות.") : "אין כרגע משרות ברשימה הזו.";
  $("pager").hidden = !list.length;
  $("position").textContent = list.length ? `${index + 1} מתוך ${list.length}` : "";
  $("previous").disabled = index === 0;
  $("next").disabled = index >= list.length - 1;
  $("previous").onclick = () => show(list[index - 1].job.id);
  $("next").onclick = () => show(list[index + 1].job.id);

  shownId = list[index]?.job.id ?? null;
  showPageNote();
  $("card").replaceChildren(...(list.length ? jobCard(list[index]) : []));
  // The AI explanations of the next cards of "התאמות", written while she reads this one (ai-panel.js).
  prepareAhead(deck === "strong" ? list.slice(index + 1) : shownCards("strong"), resumes);
}

function show(id) {
  shownId = id;
  renderJobs();
  toCard();
}

// After moving to another job: show the new card's top right under the arrows, which stay on screen,
// instead of jumping to the top of the panel. Nothing moves when the card's top is already in view.
// `jump`: also when the card is further down (a checked page: the button is far from the card).
function toCard(jump = false) {
  if ($("pager").hidden) return window.scrollTo(0, 0);
  // Where the arrows stand once they stick under the menu (panel.css #pager).
  const below = jump ? document.querySelector("nav").offsetHeight + $("pager").offsetHeight + 10 : $("pager").getBoundingClientRect().bottom + 10;
  const top = ($("page-found").hidden ? $("card") : $("page-found")).getBoundingClientRect().top;
  if (top < below || jump) window.scrollBy(0, top - below);
}

function jobCard({ job, result, group }) {
  const posted = job.postedAt ? `פורסמה ${dayLabel(job.postedAt)}` : job.updatedAt ? `עודכנה ${dayLabel(job.updatedAt)}` : "";
  const facts = [placeLabel(job), ...workLabels(job), result.belowLevel ? "למתחילים, מתחת לניסיון שלך" : levelLabel(job), posted];
  const list = (title, items) => (items.length ? el("div", {}, el("h3", {}, title), el("p", { dir: "auto" }, items.join(", "))) : null);

  const ring = ringOf(result); // the fit to the requirements, the one number (screen-card.js)
  const target = applyTarget(job);
  const sheet = sheetParts(result); // "ברשימת החרדיות": the employer's reports, and apart the staffing agency's (sheet-panel.js)
  const source = sourceParts(group); // "אתר דרושים: AllJobs", "חברת כח אדם: מטריקס (מכרז)" (source-tabs.js)

  return [
    el("div", { className: "job-head" },
      // A ring filled to the fit (--v, panel.css).
      el("div", { className: "score", dataset: { tone: ring.tone }, style: `--v: ${ring.value}`, title: "התאמה לדרישות החובה שבמודעה" }, ring.text, el("small", {}, "% התאמה")),
      el("div", {},
        el("h1", { dir: "auto" }, job.title),
        el("p", { className: "company", dir: "auto" }, companyLine(job)),
        screenTag(result) ?? el("span", { className: "verdict", dataset: { tone: tone(result.score) } }, VERDICT[tone(result.score)]),
        result.favourite ? el("span", { className: "star" }, "★ חברה מועדפת") : null,
        sheet.badge)),
    el("div", { className: "chips" }, source[0], ...facts.filter(Boolean).map((fact) => el("span", { className: "chip" }, fact))),
    source[1], // an agency's ad that is not on the agency's own site (source-tabs.js)
    // What a job board tells about the job besides its text: "חרדיות: רוב/כל החברה", "דרישת חובה בהגשה: ...".
    job.notes?.length ? el("div", { className: "chips" }, ...job.notes.map((note) => el("span", { className: "chip note", dir: "auto" }, note))) : null,
    applyEmailLine(job), // an address to apply by, from a Google Groups posting (group-card.js)
    trackedNotice(group),
    governmentLine(group),
    likelyGovernmentLine(group),
    ...sameTenderWarning(group),
    whereBlock(group, target),
    likelySameBlock(group),
    sheet.details,
    screenBlock(result),
    el("p", {}, explain(job, result, profile)),
    el("p", { className: "ai-score", hidden: !result.ai }, result.ai ?? ""), // the AI's missing requirements (ai-panel.js)
    resumes.length > 1 ? el("p", { className: "facts" }, resumeAdvice(result)) : null,
    list("מה מתאים", result.matched),
    list("קרוב למה שיש לך", result.close),
    list("חסר מדרישות החובה", result.missing),
    list("יתרון שלא נמצא", result.bonusMissing),
    aiParts(job, resumes[result.resume?.index ?? 0]), // the posting's requirements and the AI's explanation (ai-panel.js)
    el("details", {}, el("summary", {}, "נוסח המשרה המלא"), el("p", { className: "posting", dir: "auto" }, job.text)),
    copyLetterButton(job, result),
    el("div", { className: "actions" },
      target.href ? openButton(job, target) : null,
      button("הגשתי", () => decide(job.id, "applied")),
      button("שמירה", () => decide(job.id, "saved")),
      button("דילוג", () => decide(job.id, "skipped"))),
    peopleParts(job), // "מי עובדת ב-X? (duallin)": members at the company, to connect or ask (duallin-people.js)
    hideParts(job, refresh), // "הסתרת כל המשרות של..." (company-filter.js)
  ].filter(Boolean);
}

/** The card's main button. autofill-panel.js opens it, finds the job on the page and fills the form. */
function openButton(job, target) {
  const link = el("a", { className: "button primary", href: target.href, target: "_blank", rel: "noreferrer" }, target.label);
  link.dataset.jobId = (target.sure && target.similar?.id) || job.id;
  if (target.find) link.dataset.find = target.find;
  return link;
}

function companyLine(job) {
  if (job.postedBy && !job.facts.employer) return `${job.postedBy} (פרסם את המודעה; שם החברה עצמה לא מופיע בה)`;
  if (!job.company) return "שם החברה לא מופיע במודעה";
  return job.postedBy ? `${job.company} · פרסם: ${job.postedBy}` : job.company;
}

function resumeAdvice(result) {
  const language = result.language === "he" ? "בעברית" : "באנגלית";
  const why = result.resume.sameLanguage ? `המודעה כתובה ${language}` : `המודעה כתובה ${language}, ואין קורות חיים ${language}`;
  // The version was chosen by the job's kind (lib/matcher.js): say so.
  const role = !result.resume.role ? "" : result.resume.roleFrom === "requirements"
    ? `, ולפי הדרישות התפקיד הוא ${result.resume.role}` : `, והתפקיד הוא ${result.resume.role}`;
  return `מומלץ להגיש עם: ${result.resume.name} (${why}${role})`;
}

// ---------- Where the job was published ----------

/** A short name for where a posting was published: a job board, a staffing agency or the company's site. */
function placeName(job) {
  if (job.facts.board) return job.postedBy ? `${job.facts.board} (פרסם: ${job.postedBy})` : job.facts.board;
  if (kindOf(job) === 1) return job.facts.gov?.agency || job.company;
  return `האתר של ${job.company}`;
}

/** A link to a posting; none to a site that NetFree blocks. */
function placeLink(job) {
  const name = `${placeName(job)}${job.closed ? " (ירדה מהאתר)" : ""}`;
  if (boardOf(job.url)?.blocked) return el("span", {}, `${name}, חסום בנטפרי`);
  return el("a", { href: job.url, target: "_blank", rel: "noreferrer" }, name);
}

/** Whether a job's address is a page listing many jobs (ONE's careers page), and not the job's own page. */
const onListPage = (job) => Boolean(job.applyUrl) && [...jobs.values()].some((other) => other !== job && other.applyUrl === job.applyUrl);

/** The open job on the company's site whose title is closest to this one: { job, score }, or null. */
function similarOnSite(job, companyKey) {
  let best = null;
  for (const other of jobs.values()) {
    if (other.companyKey !== companyKey || other.closed || other.goneAt || boardOf(other.url)) continue;
    const score = titleSimilarity(job.title, other.title);
    if (!best || score > best.score) best = { job: other, score };
  }
  return best && best.score >= 0.5 ? best : null;
}

/**
 * Where the main button leads: always to the job itself, never to a site's start page.
 * A job from a job board leads to the same job on the company's own site when it is found there,
 * else to the posting on the board. The company's careers site, or a search, is a second link.
 * `find`: the title to open on a page that lists many jobs.
 */
function applyTarget(job) {
  const board = boardOf(job.url);
  if (!board) return { href: job.applyUrl, label: "לעמוד המשרה", find: onListPage(job) ? job.title : "" };
  const boardLink = board.blocked ? null : job.url;
  // A forum post that links to the job on the company's own site (lib/kedem-forum.js): that link.
  if (job.jobLink) return { href: job.jobLink, label: "לעמוד המשרה באתר החברה", board, boardLink, direct: true };
  // דרושים gives some jobs the address of the job on the company's own site.
  if (job.applyUrl && job.applyUrl !== job.url && /^https?:/.test(job.applyUrl) && !boardOf(job.applyUrl))
    return { href: job.applyUrl, label: "לעמוד המשרה באתר החברה", board, boardLink, direct: true };
  const employer = job.facts.employer;
  // A staffing agency that hides the employer: its own careers site, where it may carry the same job.
  const careers = careersOf(employer, companies) ?? (!employer && job.facts.gov?.agency ? careersOf(job.facts.gov.agency, companies) : null);
  const similar = careers?.read && careers.key ? similarOnSite(job, careers.key) : null;
  if (similar && similar.score >= 0.75)
    return { href: similar.job.applyUrl, label: `למשרה באתר של ${careers.name}`, board, boardLink, careers, employer, similar: similar.job, sure: true,
      find: onListPage(similar.job) ? similar.job.title : "" };
  const elsewhere = careers
    ? { href: careers.url, label: `לאתר המשרות של ${careers.name}` }
    : employer ? { href: searchLink(job.title, employer), label: `חיפוש המשרה באתר של ${employer}` } : null;
  if (boardLink) return { href: boardLink, label: `למשרה ב-${board.name}`, board, boardLink: null, careers, employer, elsewhere, similar: similar?.job };
  // A board that the filter blocks (LinkedIn): the company's site is all there is.
  return { href: elsewhere?.href ?? null, label: elsewhere?.label ?? "", board, boardLink: null, careers, employer, blocked: true };
}

function whereBlock(group, target) {
  const blocks = [];
  if (target.board) {
    const { careers, employer, board, boardLink, elsewhere, similar } = target;
    const from = `המודעה מ-${board.name}`;
    const text = target.direct
      ? `${from}, עם קישור למשרה באתר החברה.`
      : target.sure
        ? `${from}. באתר של ${careers.name} נמצאה משרה בשם "${similar.title}", כנראה אותה משרה, והכפתור פותח אותה.`
        : target.blocked
          ? `${from}, שחסום בסינון, ולכן הכפתור פותח את האתר של החברה.`
          : similar
            ? `${from}, והכפתור פותח אותה שם. באתר של ${careers.name} יש משרה בשם דומה, אבל לא בטוח שזו אותה משרה:`
            : careers?.read
              ? `${from}, והכפתור פותח אותה שם. באתר המשרות של ${careers.name}, שהתוסף בודק, לא נמצאה משרה דומה.`
              : careers
                ? `${from}, והכפתור פותח אותה שם. את אתר המשרות של ${careers.name} התוסף לא קורא.`
                : employer
                  ? `${from}, והכפתור פותח אותה שם. התוסף לא מכיר את אתר המשרות של ${employer}.`
                  : `${from}, ושם החברה לא מופיע בה. הכפתור פותח את המודעה שם.`;
    const link = (href, label) => el("a", { href, target: "_blank", rel: "noreferrer" }, label);
    blocks.push(el("p", { className: "hint", dir: "auto" }, text, " ",
      similar && !target.sure ? link(similar.applyUrl, similar.title) : null,
      similar && !target.sure ? " · " : null,
      elsewhere && !target.sure ? link(elsewhere.href, elsewhere.label) : null,
      boardLink ? link(boardLink, `למודעה ב-${board.name}`) : null));
  }
  const others = group.members.filter((member) => member !== group.primary);
  if (others.length)
    blocks.push(el("div", { className: "also" },
      el("h3", {}, `אותה משרה פורסמה גם ${others.length === 1 ? "במקום נוסף" : `ב-${others.length} מקומות נוספים`}:`),
      el("ul", { className: "plain" }, ...others.map((other) => el("li", { dir: "auto" }, placeLink(other))))));
  return blocks.length ? el("div", {}, ...blocks) : null;
}

/** Postings that are very likely the same job, though not certainly. */
function likelySameBlock(group) {
  if (!group.likely.length) return null;
  const count = group.likely.length === 1 ? "מודעה נוספת" : `${group.likely.length} מודעות נוספות`;
  return el("details", { className: "also" },
    el("summary", {}, `בסבירות גבוהה זו אותה משרה כמו ${count}`),
    el("ul", { className: "plain" }, ...group.likely.map((other) => el("li", { dir: "auto" }, placeLink(other), ` · ${other.title}`))),
    el("p", { className: "hint" }, "הכותרת והנוסח דומים מאוד, אבל אין במודעות פרט שמוכיח שזו אותה משרה, כמו מספר מכרז."));
}

/** When the job is already in tracking, for example after checking it again from another site. */
function trackedNotice(group) {
  const tracked = trackedIn(group).filter(({ id }) => tracks.get(id).status !== "skipped");
  if (!tracked.length) return null;
  const track = tracks.get(tracked[0].id);
  return el("p", { className: "notice" }, `המשרה הזו כבר במעקב: ${STATUSES[track.status]} ${dayLabel(track.time)}, דרך ${placeName(tracked[0])}.`);
}

// ---------- Government ----------

/** The government details of a job: those typed in tracking win over those read from the posting. */
function govOf(job) {
  const read = job.facts.gov ?? { ministry: "", tender: "", agency: "", government: false };
  const track = tracks.get(job.id) ?? {};
  return {
    ministry: track.ministry ?? read.ministry,
    tender: track.tender ?? read.tender,
    agency: track.agency ?? read.agency,
    government: read.government || Boolean(track.ministry || track.tender),
  };
}

/** What the postings of one job state outright. */
function groupGov(group) {
  const all = group.members.map(govOf);
  const first = (key) => all.map((gov) => gov[key]).find(Boolean) ?? "";
  return {
    ministry: first("ministry"),
    tender: first("tender"),
    agencies: [...new Set(all.map(({ agency }) => agency).filter(Boolean))],
    government: all.some(({ government }) => government),
  };
}

/** Ministry, tender number and staffing agency, as the postings state them. */
function governmentLine(group) {
  const { ministry, tender, agencies, government } = groupGov(group);
  const items = [
    ministry || (government ? "גוף ממשלתי (לא צוין איזה)" : ""),
    tender && `מכרז ${tender}`,
    agencies.length && `${agencies.length > 1 ? "חברות כוח אדם" : "חברת כוח אדם"}: ${agencies.join(", ")}`,
    // A Civil Service tender's last day to apply (lib/civil-service.js).
    group.members.some((job) => job.deadline) && `הגשה עד ${new Date(Math.min(...group.members.map((job) => job.deadline).filter(Boolean))).toLocaleDateString("he-IL")}`,
  ].filter(Boolean);
  if (!items.length) return null;
  return el("p", { className: "gov", dir: "auto" }, `${group.members.length > 1 ? "לפי המודעות" : "לפי המודעה"}: ${items.join(" · ")}`);
}

/**
 * A ministry or tender that the postings don't state but that is very likely: a very similar
 * posting of another agency states it, or the work described belongs to one ministry.
 */
function likelyGuesses(group) {
  const said = groupGov(group);
  if (!said.government && !said.agencies.length) return [];
  const guesses = [];
  let { ministry, tender } = said;
  for (const other of group.likely) {
    const theirs = groupGov(groupOf.get(other.id));
    const found = [];
    if (!ministry && theirs.ministry) found.push((ministry = theirs.ministry));
    if (!tender && theirs.tender) found.push(`מכרז ${(tender = theirs.tender)}`);
    if (found.length) guesses.push({ what: found.join(", "), why: `לפי מודעה דומה מאוד של ${placeName(other)}`, job: other, tender: theirs.tender });
  }
  const hint = !ministry && group.members.map((job) => job.facts.gov?.likelyMinistry).find(Boolean);
  if (hint) guesses.push({ what: hint.name, why: `לפי תיאור העבודה במודעה: ${hint.because.slice(0, 3).join(", ")}` });
  return guesses;
}

function likelyGovernmentLine(group) {
  const guesses = likelyGuesses(group);
  if (!guesses.length) return null;
  return el("p", { className: "gov likely", dir: "auto" },
    el("b", {}, "בסבירות גבוהה: "),
    ...guesses.flatMap(({ what, why, job }, index) => [
      index ? "; " : "",
      `${what} (${why}`,
      job && !boardOf(job.url)?.blocked ? [", ", el("a", { href: job.url, target: "_blank", rel: "noreferrer" }, "למודעה")] : [],
      ")",
    ].flat()),
    el("span", { className: "hint" }, ". לא כתוב במודעה עצמה."));
}

/** Applications outside this job's group to the same tender, or to a job that is very likely the same. */
function earlierApplications(group) {
  const applied = (job) => {
    const track = tracks.get(job.id);
    return track && track.status !== "skipped" && track.status !== "saved" ? track : null;
  };
  const inGroup = new Set(group.members.map(({ id }) => id));
  const { tender } = groupGov(group);
  const likelyTenders = new Set(likelyGuesses(group).map((guess) => guess.tender).filter(Boolean));
  const sure = tender ? [...jobs.values()].filter((job) => !inGroup.has(job.id) && applied(job) && govOf(job).tender === tender) : [];
  const likely = [
    ...group.likely.flatMap((other) => groupOf.get(other.id).members),
    ...[...jobs.values()].filter((job) => likelyTenders.has(govOf(job).tender)),
  ].filter((job, index, all) => !inGroup.has(job.id) && applied(job) && !sure.includes(job) && all.indexOf(job) === index);
  const describe = (job) => ({ job, track: applied(job) });
  return { tender, sure: sure.map(describe), likely: likely.map(describe) };
}

function sameTenderWarning(group) {
  const { tender, sure, likely } = earlierApplications(group);
  const line = ({ job, track }) => `דרך ${placeName(job)}, ${dayLabel(track.time)} (${STATUSES[track.status]})`;
  return [
    sure.length ? el("p", { className: "notice warn" }, `כבר הגשת למכרז ${tender}: ${sure.map(line).join("; ")}.`) : null,
    likely.length ? el("p", { className: "notice warn" }, `בסבירות גבוהה כבר הגשת למשרה הזו: ${likely.map(line).join("; ")}.`) : null,
  ];
}

function copyLetterButton(job, result) {
  const copy = button("העתקת בקשה למכתב מקדים", async () => {
    await navigator.clipboard.writeText(
      `כתוב לי מכתב מקדים קצר (עד 200 מילים) למשרה הבאה, בשפה שבה היא כתובה. יש להסתמך רק על מה שמופיע בקורות החיים, בלי להמציא ניסיון או נתונים.\n\n--- המשרה: ${job.title}, ${job.company} ---\n${job.text}\n\n--- קורות החיים ---\n${resumes[result.resume.index].text}`,
    );
    copy.textContent = "הועתק. אפשר להדביק בצ'אט של Claude";
  }, "quiet");
  return el("p", { style: "margin-top:14px" }, copy);
}

async function decide(id, status) {
  // An application is never undone from a card (shown again after checking its page): only in "מעקב".
  const old = tracks.get(id);
  if (old && APPLIED_STATUSES.includes(old.status)) {
    $("card").querySelector(".blocked")?.remove();
    $("card").prepend(el("p", { className: "notice warn blocked", role: "alert" },
      `כבר הגשת למשרה הזו (${STATUSES[old.status]}), ולכן הכפתורים בכרטיס לא משנים אותה. את הסטטוס משנים במסך "מעקב".`));
    return;
  }
  // Move on to the following job, like turning a page.
  const list = shownCards(deck);
  const index = list.findIndex(({ job }) => job.id === id);
  shownId = (list[index + 1] ?? list[index - 1])?.job.id ?? null;
  // What any of the postings of this job states, so tracking keeps the tender even when this one doesn't say it.
  const { ministry, tender } = groupGov(groupOf.get(id));
  const track = { status, time: Date.now(), note: "", agency: govOf(jobs.get(id)).agency, tender, ministry };
  // The next card shows at once (her request, 16.12): the job leaves the decks here, and saving and the
  // full reload follow behind, one save after another; until saved, load() keeps the track from `unsaved`.
  unsaved.set(id, track);
  tracks.set(id, track);
  for (const name of ["strong", "maybe"]) decks[name] = decks[name].filter(({ group }) => !group.members.some((job) => job.id === id));
  renderJobs();
  toCard();
  saving = saving
    .then(() => saveTrack(id, track))
    .then(async () => {
      unsaved.delete(id);
      if (unsaved.size) return;
      chrome.runtime.sendMessage({ type: "badge" });
      // The card on screen is not drawn again, so an AI explanation she started on it goes on.
      await load();
      renderTracking();
    })
    .catch(async (error) => {
      unsaved.delete(id);
      await refresh(); // the job comes back to the cards, with the notice above
      $("card").prepend(el("p", { className: "notice warn", role: "alert" }, `השמירה של "${jobs.get(id)?.title ?? id}" נכשלה (${error.message}). כדאי ללחוץ שוב על הכפתור בכרטיס שלה.`));
    });
}

function showPageNote() {
  $("page-found").textContent = pageNote;
  $("page-found").hidden = !pageNote || !isPageCard();
}

/** Reads the job of the tab. Null without access to it. */
async function readTab(tab) {
  try {
    const [{ result: page }] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: readPage });
    if (page.text.length >= 200 || page.posting) return page;
    // The job may be in a frame of its own, as Greenhouse and Comeet are on companies' sites.
    const frames = await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, func: readPage }).catch(() => []);
    const [inner] = frames.map(({ result }) => result).filter((result) => result?.text.length >= 200).sort((a, b) => b.text.length - a.text.length);
    return inner ? { ...inner, url: page.url, site: page.site } : page;
  } catch {
    return null;
  }
}

/**
 * "בדיקת המשרה שבדף הפתוח" (her request, 20.12.2026): goes to the job's card; a job that isn't stored is read
 * from the page and added first. Then fills the page's form and attaches the resume the card recommends.
 * Never sends, also with "שליחה אוטומטית" on.
 */
async function checkPage() {
  const fail = (message) => {
    $("page-error").textContent = message;
    $("page-error").hidden = false;
  };
  $("page-error").hidden = true;
  if (!resumes?.length) return fail("קודם צריך לטעון קורות חיים בהגדרות.");
  const asking = askAccess(); // before anything is awaited: Chrome allows asking only right on the click
  $("check-page").disabled = true;
  try {
    await asking;
    await checkTab(fail);
  } finally {
    $("check-page").disabled = false;
  }
}

async function checkTab(fail) {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  // A page the content filter blocked needs no reading: the address tells the job.
  const blocked = tab?.url && filteredAddress(tab.url) ? { url: tab.url, text: "", title: "", pageTitle: "" } : null;
  const read = tab ? (await readTab(tab)) ?? blocked : null;
  const addresses = [...new Set([tab?.url, read?.url].filter(Boolean).map((url) => filteredAddress(url) ?? url))];
  const stored = storedJobOf(addresses, read ? [read.posting?.title, read.title, read.pageTitle] : [tab?.title], jobs);
  if (!read && !stored) return fail("אין גישה לדף הזה. צריך לאשר לתוסף גישה לאתר, או ללחוץ על סמל התוסף כשדף המשרה פתוח, ואז לנסות שוב.");
  // A job first read from this very page is read again, for what changed in it.
  const again = stored?.companyKey === "page" && read?.url === stored.url && read.text.length >= 200;
  if (stored && !again) return openChecked(tab, stored.id, true);
  const page = read;
  // The filter's page in place of LinkedIn (in place, or a block page with the address in it):
  // the address may still tell the job and the company.
  const filtered = filteredAddress(page.url);
  const address = filtered ?? page.url;
  if ((filtered || boardOf(address)?.blocked) && !page.posting) {
    if (!linkedinJob(address)) {
      const site = boardOf(address)?.name === "LinkedIn" ? "לינקדאין חסום" : "האתר הזה חסום";
      fail(`${site} בסינון, ולכן אי אפשר לקרוא את המשרה, ובכתובת שלה אין את שם המשרה. אפשר לכתוב את שם המשרה ושם החברה בתיבה שנפתחה למטה.`);
      $("lookup").value = "";
      $("lookup-result").replaceChildren();
      $("lookup-box").open = true;
      $("lookup").focus();
      return;
    }
    $("lookup").value = address;
    $("lookup-box").open = true;
    lookup();
    $("lookup-box").scrollIntoView({ block: "start" });
    return;
  }
  if (page.text.length < 200) {
    fail("המשרה לא נמצאת אצלך, ואין בדף מספיק טקסט כדי להוסיף אותה. אפשר לפתוח את דף המשרה עצמה, או לסמן את נוסח המשרה, ולנסות שוב.");
    return fillChecked(tab, null, () => {}); // a page with only the form is still filled
  }

  const job = jobFromPage({ ...page, text: tidy(page.text) });
  job.foundAt = stored?.foundAt ?? job.foundAt;
  job.facts = extractFacts(job);
  await saveJobs([job]);
  await openChecked(tab, job.id, Boolean(stored));
}

/** Shows the card of the checked page's job, and fills the page's form unless she already applied. */
async function openChecked(tab, id, known) {
  // A skipped job shows again; one the user saved or applied to stays in tracking.
  if (tracks.get(id)?.status === "skipped") await removeTrack(id);
  await load();
  const group = groupOf.get(id);
  // Added now, and joined to a card that was already here from another site.
  const found = known || group.members.length > 1 ? "המשרה כבר הייתה אצלך, וזה הכרטיס שלה." : "המשרה לא הייתה אצלך, ונוספה עכשיו.";
  const applied = group.members.some((job) => APPLIED_STATUSES.includes(tracks.get(job.id)?.status));
  showGroup(group, `${found} ${applied ? "כבר הגשת אליה, ולכן הטופס שבדף לא מולא. אפשר למלא בכל זאת ב\"מילוי הטופס\"." : "ממלא את הטופס שבדף…"}`);
  if (applied) return;
  await fillChecked(tab, group.primary.id, (summary) => {
    if (pageGroup !== group) return; // another page was checked meanwhile
    pageNote = `${found} ${summary}`;
    // The report grew above the card: the card stays where it was on the screen.
    const at = $("card").getBoundingClientRect().bottom;
    showPageNote();
    window.scrollBy(0, $("card").getBoundingClientRect().bottom - at);
  });
}

/** Shows a job's card, even when the filters would have hidden it: the user asked about it. */
function showGroup(group, note = "") {
  const entry = entryOf(group);
  deck = entry.result.score >= settings.minScore ? "strong" : "maybe";
  if (!decks[deck].some((other) => other.group === group)) decks[deck].unshift(entry);
  pageGroup = group;
  pageNote = note;
  show(group.primary.id);
  toCard(true);
}

/** "title, company", "title at company" or "title ב-company". */
function splitWanted(value) {
  const parts = value.split(/\s*,\s*|\s+at\s+|\s+ב-\s*|\s+[-–|·]\s+/i).map((part) => part.trim()).filter(Boolean);
  return parts.length >= 2 ? { title: parts.slice(0, -1).join(" "), employer: parts.at(-1) } : null;
}

/** A job seen where it can't be opened, like LinkedIn under NetFree: finds it on the company's own site. */
function lookup() {
  const out = $("lookup-result");
  const value = $("lookup").value.trim();
  const wanted = linkedinJob(value) ?? (/^https?:/.test(value) ? null : splitWanted(value));
  if (!wanted) {
    out.replaceChildren(el("p", { className: "error" }, "צריך קישור למשרה בלינקדאין (שכתוב בו at, למשל .../jobs/view/backend-developer-at-wix-123), או שם משרה ושם חברה מופרדים בפסיק."));
    return;
  }
  const { title, employer } = wanted;
  const matches = groups
    .filter(({ primary, members }) => !primary.closed && members.some((job) => kindOf(job) !== 2 && sameCompany(job.facts.employer || job.company, employer)))
    .map((group) => ({ group, similarity: titleSimilarity(title, group.primary.title) }))
    .filter(({ similarity }) => similarity >= 0.4)
    .sort((a, b) => b.similarity - a.similarity)
    .slice(0, 5);
  const careers = careersOf(employer, companies);
  const link = (href, label) => el("a", { href, target: "_blank", rel: "noreferrer" }, label);
  out.replaceChildren(
    el("p", { dir: "auto" }, el("b", {}, title), ` · ${employer}`),
    matches.length
      ? el("ul", { className: "plain" }, ...matches.map(({ group }) =>
          el("li", { dir: "auto" }, link(group.primary.applyUrl, group.primary.title), ` · ${placeName(group.primary)} `, button("לכרטיס", () => showGroup(group), "quiet"))))
      : el("p", { className: "hint" }, careers?.read ? `באתר של ${careers.name} לא נמצאה משרה בשם דומה בבדיקה האחרונה.` : "המשרה לא נמצאה בין המשרות שהתוסף אסף."),
    el("p", {}, careers ? link(careers.url, `לאתר המשרות של ${careers.name}`) : link(searchLink(title, employer), `חיפוש המשרה באתר של ${employer}`)));
}

/** Opens the window that asks whether to follow the site in the open tab. */
async function followPage() {
  $("page-error").hidden = true;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.url || !/^https?:/.test(tab.url)) {
    $("page-error").textContent = "צריך לפתוח קודם את דף המשרות של האתר.";
    $("page-error").hidden = false;
    return;
  }
  // Asked by hand, so an earlier "not this site" no longer holds.
  const offered = await getOffered();
  delete offered[new URL(tab.url).hostname];
  await saveOffered(offered);
  const query = new URLSearchParams({ url: tab.url, tab: String(tab.id), title: tab.title ?? "" });
  await chrome.windows.create({ url: `follow.html?${query}`, type: "popup", width: 440, height: 360, focused: true });
}

// ---------- Tracking ----------

function renderTracking() {
  const entries = [...tracks]
    // A job gone from storage is shown from the copy kept in its track (lib/store.js).
    .filter(([id, track]) => track.status !== "skipped" && (jobs.has(id) || track.job))
    .map(([id, track]) => ({ job: jobs.get(id) ?? track.job, track }))
    .sort((a, b) => b.track.time - a.track.time);
  $("tracking-empty").hidden = entries.length > 0;
  // Search by company, title, note or call (calls-panel.js); found applications open their requirements.
  const query = $("tracking-search").value;
  const shown = entries.filter((entry) => trackMatches(entry, query));
  $("tracking-search-wrap").hidden = entries.length === 0;
  $("tracking-found").textContent = !query.trim() ? "" : shown.length ? `נמצאו ${shown.length}` : `לא נמצאה הגשה ל"${query.trim()}"`;
  $("tracking").replaceChildren(
    ...Object.entries(STATUSES).flatMap(([status, label]) => {
      const group = shown.filter(({ track }) => track.status === status);
      return group.length ? [el("h2", {}, `${label} (${group.length})`), ...group.map((entry) => trackRow(entry, Boolean(query.trim())))] : [];
    }),
  );
  fillRequirements(jobs, tracks).then((saved) => saved && refresh());
}
$("tracking-search").oninput = renderTracking;
$("deck-search").oninput = renderJobs;

function trackRow({ job, track }, searching = false) {
  const update = async (changes) => {
    await saveTrack(job.id, { ...track, ...changes });
    await refresh();
  };
  const select = el("select", { ariaLabel: "מצב", onchange: () => update({ status: select.value, time: Date.now() }) },
    ...Object.entries(STATUSES).map(([value, label]) => el("option", { value }, label)));
  select.value = track.status;
  const waiting = track.status === "applied" && daysSince(track.time) >= FOLLOW_UP_DAYS;
  return el("div", { className: "track" },
    el("p", { className: "title", dir: "auto" }, job.title),
    el("p", { className: "hint" }, [job.company, placeLabel(job), dayLabel(track.time), job.closed ? "המשרה ירדה מהאתר" : ""].filter(Boolean).join(" · ")),
    waiting ? el("p", { className: "remind" }, `עברו ${daysSince(track.time)} ימים מההגשה. כדאי לבדוק מה קורה.`) : null,
    ...otherApplications(job),
    alsoPublished(job),
    el("div", { className: "row" }, select,
      el("a", { href: job.url, target: "_blank", rel: "noreferrer" }, "למשרה"),
      button("הסרה מהמעקב", async () => {
        await removeTrack(job.id);
        await refresh();
      }, "quiet")),
    ...callParts(job, track, update, { searching }), // requirements, calls and "חזרו אליי" (calls-panel.js)
    governmentFields(job),
    el("input", { value: track.note, placeholder: "הערה", ariaLabel: "הערה", onchange: (event) => update({ note: event.target.value }) }));
}

/** Other applications to the same job: in its group, to the same tender, or very likely the same. */
function otherApplications(job) {
  const group = groupOf.get(job.id);
  if (!group) return [];
  const applied = ({ id }) => id !== job.id && tracks.has(id) && !["skipped", "saved"].includes(tracks.get(id).status);
  const { sure, likely } = earlierApplications(group);
  const same = [...group.members.filter(applied), ...sure.map((entry) => entry.job)];
  return [
    same.length ? el("p", { className: "remind" }, `הגשה נוספת לאותה משרה: ${same.map(placeName).join(", ")}`) : null,
    likely.length ? el("p", { className: "remind" }, `בסבירות גבוהה הגשה נוספת לאותה משרה: ${likely.map((entry) => placeName(entry.job)).join(", ")}`) : null,
  ];
}

function alsoPublished(job) {
  const others = groupOf.get(job.id)?.members.filter((member) => member !== job) ?? [];
  return others.length ? el("p", { className: "hint", dir: "auto" }, "פורסמה גם ב: ", ...others.flatMap((other, index) => [index ? ", " : "", placeLink(other)])) : null;
}

/** Staffing agency, tender number and ministry of an application. Filled in from the posting, and editable. */
function governmentFields(job) {
  const values = govOf(job);
  const describe = () =>
    [values.ministry, values.tender && `מכרז ${values.tender}`, values.agency && `דרך ${values.agency}`].filter(Boolean).join(" · ") ||
    "חברת כוח אדם, מכרז ומשרד";
  const summary = el("summary", { dir: "auto" }, describe());
  // Saved without drawing the list again, so the open fields stay open while typing.
  const save = async (key, value) => {
    values[key] = value;
    const track = { ...tracks.get(job.id), [key]: value };
    tracks.set(job.id, track);
    await saveTrack(job.id, track);
    summary.textContent = describe();
  };
  const fields = [
    ["agency", "חברת כוח אדם"],
    ["tender", "מספר מכרז"],
    ["ministry", "משרד"],
  ].map(([key, label]) =>
    el("label", {}, label, el("input", { value: values[key], dir: "auto", onchange: (event) => save(key, event.target.value.trim()) })));
  return el("details", { className: "gov-fields" }, summary, el("div", { className: "fields" }, ...fields));
}

// ---------- Settings ----------

const TEXT_FIELDS = ["titles", "extraSkills", "placesPreferred", "placesPossible", "placesExcluded", "blockedWords"];
const NUMBER_FIELDS = ["years", "hybridDays", "maxAgeDays", "minScore"];
let companyPriority = {};

async function renderSettings() {
  await ready; // the settings view can be opened before the panel's first load has finished
  for (const id of [...TEXT_FIELDS, ...NUMBER_FIELDS]) $(id).value = settings[id] ?? "";
  $("groups").value = settings.groups ?? ""; // one group per line, not a comma list
  $("remoteOk").checked = settings.remoteOk;
  $("levels").replaceChildren(
    ...Object.entries(LEVEL_NAMES).map(([value, label]) =>
      el("label", {}, el("input", { type: "checkbox", value, checked: settings.levels.includes(value) }), label)),
  );
  companyPriority = { ...settings.companyPriority };
  showUnknownPlaces();
  renderResumes();
  await renderCompanies();
  await renderHiddenCompanies(refresh);
}

/** The skills recognized in a resume, each with a ✕ that takes it off (in every version), and the ones taken off. */
function skillParts(resume) {
  const found = findSkills(resume.text);
  if (!found.length) return [el("p", { className: "hint" }, "לא זוהו כישורים מוכרים. אפשר להוסיף אותם ב\"כישורים נוספים\"")];
  const removed = new Set(settings.removedSkills);
  const off = found.filter((name) => removed.has(name));
  const chip = (name, isOff) => el("button", { type: "button", className: isOff ? "chip skill off" : "chip skill", dataset: { skill: name },
    title: isOff ? "החזרה" : "הסרה: לא ייספר בהתאמה", ariaLabel: `${isOff ? "החזרה" : "הסרה"}: ${name}`, onclick: () => setSkillRemoved(name, !isOff) },
    el("bdi", {}, name), isOff ? " ↩" : " ✕");
  return [
    el("p", { className: "hint" }, "זוהו (לחיצה על ✕ מסירה כישור שלא עבדת בו):"),
    el("div", { className: "chips" }, ...found.filter((name) => !removed.has(name)).map((name) => chip(name, false))),
    ...(off.length ? [el("p", { className: "hint" }, "הוסרו, ולא נספרים בהתאמה (לחיצה מחזירה):"), el("div", { className: "chips" }, ...off.map((name) => chip(name, true)))] : []),
  ];
}

async function setSkillRemoved(name, remove) {
  const saved = await getSettings();
  const others = saved.removedSkills.filter((other) => other !== name);
  await saveSettings({ ...saved, removedSkills: remove ? [...others, name] : others });
  await refresh();
  renderResumes();
  chrome.runtime.sendMessage({ type: "badge" });
}

function renderResumes() {
  $("resumes").replaceChildren(
    ...resumes.map((resume, index) =>
      el("li", {},
        el("div", {}, el("b", { dir: "auto" }, resume.name), ...skillParts(resume)),
        el("div", { className: "row" },
          // The version sent when nothing decides: no job read on the page, or versions that fit equally (lib/matcher.js).
          button(resume.isDefault ? "✓ ברירת מחדל" : "ברירת מחדל", async () => {
            await saveResumes(resumes.map((other, i) => ({ ...other, isDefault: i === index && !resume.isDefault })));
            await refresh();
            renderResumes();
          }, resume.isDefault ? "" : "quiet"),
          button("הסרה", async () => {
            await saveResumes(resumes.filter((_, i) => i !== index));
            await refresh();
            renderResumes();
          }, "quiet")))),
  );
}

async function addResume() {
  const files = [...$("file").files];
  $("file").value = ""; // so that picking the same file again still fires
  if (!files.length) return;
  // Several files can be picked at once (e.g. every version after a resume update).
  // A file named like a version already here replaces it.
  const loaded = [];
  const failed = [];
  for (const file of files) {
    $("resume-status").textContent = files.length > 1 ? `קורא את ${file.name}…` : "קורא את הקובץ…";
    try {
      loaded.push(await readResume(file));
    } catch (error) {
      console.error(error);
      failed.push(`${file.name}: ${/[֐-׿]/.test(error.message) ? error.message : "לא הצלחתי לקרוא את הקובץ. אפשר לנסות קובץ Word או טקסט."}`);
    }
  }
  if (loaded.length) {
    const names = new Set(loaded.map(({ name }) => name));
    // A new file of the default version stays the default.
    const wasDefault = new Set(resumes.filter(({ isDefault }) => isDefault).map(({ name }) => name));
    for (const resume of loaded) if (wasDefault.has(resume.name)) resume.isDefault = true;
    await saveResumes([...resumes.filter(({ name }) => !names.has(name)), ...loaded.filter((resume, i) => !loaded.slice(i + 1).some(({ name }) => name === resume.name))]);
    await refresh();
    renderResumes();
  }
  const done = loaded.length === 1 ? "הקובץ נטען." : loaded.length ? `${loaded.length} קבצים נטענו.` : "";
  $("resume-status").textContent = [done && `${done} כדאי לוודא שהכישורים זוהו נכון, ולהסיר ב-✕ את מה שלא עבדת בו.`, ...failed].filter(Boolean).join(" ");
}

async function renderCompanies() {
  const filter = $("company-filter").value.trim().toLowerCase();
  // Job boards come first, so the scan of one can be turned off like a company.
  const companies = [...BOARD_SOURCES, INDEED_SOURCE, DUALLIN_SOURCE, ...groupSources(settings.groups), ...(await getCompanies())].filter(({ name }) => name.toLowerCase().includes(filter));
  const added = await getAddedCompanies();
  $("companies").replaceChildren(
    ...companies.map(({ key, name }) => {
      const remove = added.some((company) => company.key === key)
        ? button("הסרה", async () => {
            await saveAddedCompanies((await getAddedCompanies()).filter((company) => company.key !== key));
            // Its jobs go too, except those in tracking.
            const untracked = [...jobs.values()].filter((job) => job.companyKey === key && !tracks.has(job.id));
            await removeJobs(untracked.map(({ id }) => id));
            await refresh();
            await renderCompanies();
            chrome.runtime.sendMessage({ type: "badge" });
          }, "quiet")
        : null;
      const select = el("select", { ariaLabel: `עדיפות: ${name}`, onchange: () => {
        if (select.value) companyPriority[key] = select.value;
        else delete companyPriority[key];
      } }, el("option", { value: "" }, "רגיל"), el("option", { value: "high" }, "מועדפת"), el("option", { value: "off" }, "לא לחפש"));
      select.value = companyPriority[key] ?? "";
      return el("li", {}, el("span", { dir: "auto" }, name), el("div", { className: "row" }, remove, select));
    }),
  );
}

async function addCompany() {
  const company = companyFromLink($("company-link").value.trim());
  const status = $("company-status");
  if (!company) {
    status.textContent = "הקישור לא מוכר. צריך קישור לדף משרות באחת המערכות שכתובות למטה.";
    return;
  }
  if ((await getCompanies()).some(({ key }) => key.toLowerCase() === company.key.toLowerCase())) {
    status.textContent = "החברה כבר ברשימה.";
    return;
  }
  await saveAddedCompanies([...(await getAddedCompanies()), company]);
  $("company-link").value = "";
  status.textContent = `${company.name} נוספה, והחיפוש התחיל.`;
  await renderCompanies();
  chrome.runtime.sendMessage({ type: "scan" });
}

function showUnknownPlaces() {
  const unknown = ["placesPreferred", "placesPossible", "placesExcluded"].flatMap((id) => parsePlaces($(id).value).unknown);
  $("places-unknown").hidden = !unknown.length;
  $("places-unknown").textContent = `מקומות שלא זוהו ולא ישפיעו על החיפוש: ${unknown.join(", ")}`;
}

async function submitSettings(event) {
  event.preventDefault();
  const number = (id) => ($(id).value === "" ? null : Number($(id).value));
  await saveSettings({
    ...settings,
    ...Object.fromEntries(TEXT_FIELDS.map((id) => [id, splitList($(id).value).join(", ")])),
    ...Object.fromEntries(NUMBER_FIELDS.map((id) => [id, number(id)])),
    groups: $("groups").value.split("\n").map((line) => line.trim()).filter(Boolean).join("\n"),
    remoteOk: $("remoteOk").checked,
    levels: [...$("levels").querySelectorAll("input:checked")].map(({ value }) => value),
    companyPriority,
  });
  showUnknownPlaces();
  await refresh();
  await renderCompanies(); // the groups are in the list too
  chrome.runtime.sendMessage({ type: "badge" });
  const { unknown } = parseGroups(settings.groups);
  $("settings-status").textContent = `נשמר. ${decks.strong.length} התאמות, ועוד ${decks.maybe.length} ששווה הצצה.`
    + (unknown.length ? ` שורות שאינן כתובת של קבוצה ולא ייקראו: ${unknown.join(", ")}` : "");
}

// ---------- Wiring ----------

function showView(name) {
  for (const tab of document.querySelectorAll("nav button")) {
    const active = tab.dataset.view === name;
    if (active) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
    $(`view-${tab.dataset.view}`).hidden = !active;
  }
  if (name === "settings") {
    $("settings-status").textContent = "";
    renderSettings();
  }
  window.scrollTo(0, 0);
}

for (const tab of document.querySelectorAll("nav button")) tab.onclick = () => showView(tab.dataset.view);
// The job arrows stick right under the menu, whatever its height (panel.css #pager).
new ResizeObserver(([{ target }]) => document.body.style.setProperty("--nav-h", `${target.offsetHeight}px`)).observe(document.querySelector("nav"));
for (const tab of document.querySelectorAll("[data-deck]")) {
  tab.onclick = () => {
    deck = tab.dataset.deck;
    show(null);
  };
}
$("go-settings").onclick = () => showView("settings");
$("scan").onclick = async () => {
  // If the background worker failed to start (e.g. files changed while Chrome loaded them),
  // sendMessage rejects and the click would otherwise do nothing at all.
  const stuck = "החיפוש לא התחיל: חלק הרקע של התוסף לא פועל. יש לפתוח את chrome://extensions וללחוץ על החץ העגול (רענון) בכרטיס של התוסף. לא להסיר אותו, כי הסרה מוחקת את הנתונים.";
  $("scan-status").textContent = "מתחיל לחפש...";
  const started = Date.now();
  chrome.runtime.sendMessage({ type: "scan" }).catch(() => {});
  // A running scan writes its progress at once; nothing new after 5 seconds means it never started.
  setTimeout(async () => {
    const scan = await getScan();
    if (!scan?.running && !(scan?.finishedAt > started)) $("scan-status").textContent = stuck;
  }, 5000);
};
$("check-page").onclick = checkPage;
$("follow-page").onclick = followPage;
$("lookup-go").onclick = lookup;
$("lookup").onkeydown = (event) => event.key === "Enter" && lookup();
$("gov-sites").append(...GOV_LINKS.map(([name, url]) => el("li", {}, el("a", { href: url, target: "_blank", rel: "noreferrer" }, name))));
$("settings").onsubmit = submitSettings;
$("pick-file").onclick = () => $("file").click();
$("file").onchange = addResume;
$("company-filter").oninput = renderCompanies;
$("add-company").onclick = addCompany;
// The dashboard of applications opens in a tab; an open one is brought to the front.
$("open-dashboard").onclick = async () => {
  const url = chrome.runtime.getURL("dashboard.html");
  const [open] = await chrome.tabs.query({ url });
  if (open) await Promise.all([chrome.tabs.update(open.id, { active: true }), chrome.windows.update(open.windowId, { focused: true })]);
  else await chrome.tabs.create({ url });
};

// A form sent automatically (autofill-panel.js) puts its job in tracking.
window.addEventListener("tracks-changed", refresh);
window.addEventListener("sheet-changed", refresh); // a newer copy of the Haredi workplaces sheet (sheet-panel.js)
window.addEventListener("experience-changed", refresh); // years per skill written under the resumes (experience-panel.js)
window.addEventListener("jobs-changed", refresh); // jobs added from an open Indeed page (indeed-panel.js)
// An AI explanation that finished (ai-panel.js): the score with it on the open card. The card stays on screen
// while she reads it; one that fell under the minimum leaves "התאמות" when she moves on (her report, 16.12).
window.addEventListener("ai-checked", async ({ detail: id }) => {
  const entry = [...decks.strong, ...decks.maybe].find(({ job }) => job.id === id);
  if (!entry) return;
  const checks = await aiChecks([entry.job], resumes, Number(settings.years) || 0);
  aiByJob.set(id, checks.get(id));
  entry.result = withAi(evaluate(entry.job, profile), checks.get(id));
  if (decks.strong.includes(entry) && entry.result.score < settings.minScore) {
    entry.leaving = true;
    if (entry.result.score >= settings.minScore - MAYBE_RANGE) {
      decks.maybe.push({ job: entry.job, result: entry.result, group: entry.group });
      sortCards(decks.maybe, settings.minScore);
    }
  }
  if (shownId !== id) return;
  const { ai } = entry.result;
  const shown = ringOf(entry.result);
  const ring = $("card").querySelector(".score");
  const verdict = $("card").querySelector(".verdict");
  const box = $("card").querySelector(".screen");
  const line = $("card").querySelector(".ai-score");
  if (ring) Object.assign(ring.dataset, { tone: shown.tone }), ring.style.setProperty("--v", shown.value), (ring.firstChild.textContent = shown.text);
  if (verdict) verdict.replaceWith(screenTag(entry.result) ?? verdict);
  if (box) box.replaceWith(screenBlock(entry.result) ?? box);
  if (line) Object.assign(line, { hidden: !ai, textContent: ai ?? "" });
});
chrome.storage.onChanged.addListener(async ({ scan }) => {
  if (!scan?.newValue) return;
  // New jobs appear when the scan ends, so the card doesn't jump while reading.
  if (scan.newValue.running) renderScan();
  else await refresh();
});

const ready = refresh(); // renderSettings waits for it
