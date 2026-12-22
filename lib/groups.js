// Google Groups of job postings that the user belongs to, listed in the settings ("groups", see
// groupSources). The background scan reads them with the user's own Google sign-in (the first
// user's decision, 15.12.2026): GET only, a few pages each scan, so nothing is ever posted, answered or marked.
// Each conversation's first message goes through the job detection of site-jobs.js; a message that
// isn't a job is remembered as seen and not read again. A weekly digest ("משרות השבוע", 17-26
// numbered jobs in one message) becomes one job per number, each with its own way to apply.
// Group jobs merge with the same job from other sources through groupJobs, like any board's.
import { checkResponse } from "./filtered.js";
import { boardCompany } from "./job-boards.js";
import { findCities } from "./places.js";
import { JOB_TITLE } from "./site-jobs.js";
import { tidy } from "./text.js";

// A group's address as the browser shows it: groups.google.com/u/1/g/<name>. "/u/N/" is the Google
// account in Chrome that belongs to the group (Google numbers the signed-in accounts from 0); without it, 0.
const GROUP_ADDRESS = /(?:https?:\/\/)?groups\.google\.com\/(?:u\/(\d+)\/)?(?:g\/|forum\/#!forum\/)([\w.-]+)\S*/i;
const BARE_NAME = /^()([\w.-]+)$/;

/**
 * The groups of the settings' "groups" text: one per line, the group's address and, before it,
 * a name to show (or the bare name of the group alone). `unknown` = lines that are no group's address.
 */
export function parseGroups(text = "") {
  const sources = [];
  const unknown = [];
  for (const line of String(text).split("\n").map((part) => part.trim()).filter(Boolean)) {
    const match = line.match(GROUP_ADDRESS) ?? line.match(BARE_NAME);
    if (!match) {
      unknown.push(line);
      continue;
    }
    const [, account, slug] = match;
    const name = line.replace(match[0], "").replace(/^[\s|:–-]+|[\s|:–-]+$/g, "") || slug;
    if (!sources.some((source) => source.slug.toLowerCase() === slug.toLowerCase()))
      sources.push({ key: `group:${slug}`, name, slug, account: Number(account ?? 0), group: true });
  }
  return { sources, unknown };
}
export const groupSources = (text) => parseGroups(text).sources;
// Conversations read in one scan, and the pause between two of them.
export const GROUP_MAX_NEW = 30;
export const GROUP_PAUSE_MS = [1500, 3000];
// A conversation whose stored jobs an older version made is read again once, and its jobs replaced:
// 2 splits digests and keeps links; 3 skips words Google made links of ("ASP.NET") and columns without a subject.
export const GROUP_VERSION = 3;
// The conversations already read, apart for each group, since both are read at once. (Version 2 started
// this list, to judge every conversation again; since then only the old-version ones are read again.)
const seenKey = (source) => `groupSeen2:${source.key}`;
const OLD_SEEN_KEYS = (source) => [`groupSeen:${source.key}`];
const SEEN_DAYS = 120;
const DAY = 86_400_000;

export const groupUrl = (source, threadId = "") => `https://groups.google.com/u/${source.account ?? 0}/g/${source.slug}${threadId ? `/c/${threadId}` : ""}`;

// ---------- Is it a job, and what is it called ----------

const looksLikeTitle = new RegExp(JOB_TITLE, "iu");
// Words that a job posting has and a question or a thank-you doesn't.
const JOB_WORDS = /קו"ח|קו״ח|קורות חיים|\bcv\b|resume|משרה|משרות|דרוש|דרושה|דרושים|מגייס|גיוס|הגשת מועמדות|לשליחת|דרישות|ניסיון|requirements|experience|position|hiring|apply/i;
// A way to apply: a posting has one, a question or an article doesn't.
const APPLY_CUE = /להגשה|להגשת|להגיש|קו"ח|קו״ח|קורות\s+חיים\s+(?:ל|ב|למייל|במייל)|שלחו\s+(?:את\s+)?(?:קו|קורות)|לשליחת|לפנות|פנו\s|פנייה|בפרטי|apply|send (?:your |a |us )?(?:cv|resume)|@[A-Za-z0-9-]+\.[a-z]|https?:\/\/(?!groups\.google\.)|\b0\d{1,2}-?\d{7}\b/i;
// Not a posting: a column, a guide or a question ("שואלת עבור חברה", "ממוצע שכר...?").
// Opening words of a column, a question or thanks: whole words ("טיפ", not "טיפול").
const NOT_A_JOB_START = /^(?:מדור|כתבה|המדריך|מדריך|טיפ|טיפים|שאלה|סקר|תודה)(?=$|[\s|:,.!-])/;
const NOT_A_JOB_SUBJECT = new RegExp(`${NOT_A_JOB_START.source}|\\?\\s*(?:\\||$)`);
const QUESTION = /שואלת|אשמח לעצות|אשמח לעזרה|אשמח לשמוע|מישהי (?:יודעת|מכירה|עבדה|יכולה)|יש למישהי|מה דעתכן|ממוצע שכר|כמה (?:מקבלים|משלמים)/;
// A subject that says nothing about the job: the title is then looked for in the message.
const VAGUE_SUBJECT = /^(?:משרה|משרות|משרה חדשה|משרות חדשות|דרושים|דרושות|דרוש\/ה|הזדמנות|job|jobs|new job|hiring|we'?re hiring)[\s!.:,-]*$/i;
const SUBJECT_PREFIX = /^(?:\s*(?:re|fw|fwd|הע|השב)\s*:\s*|\s*\[[^\]]*\]\s*)+/i;

const cleanTitle = (text) =>
  text.replace(SUBJECT_PREFIX, "").replace(/^(?:משרה|משרה חדשה|דרושה?|דרושים|דרושות)\s*[:\-–]\s*/, "").replace(/[!*]+/g, "").replace(/\s+/g, " ").trim();

/** The job's title, or "" when the message is not a job posting. */
export function jobTitle(subject, text) {
  const clean = cleanTitle(subject ?? "");
  // Without a subject (the live page doesn't always give it), the message's first line, which repeats it.
  const firstLine = cleanTitle(text.split("\n").find((line) => line.trim()) ?? "");
  if (NOT_A_JOB_SUBJECT.test(clean) || NOT_A_JOB_START.test(firstLine)) return "";
  if (!JOB_WORDS.test(`${subject}\n${text}`) || !APPLY_CUE.test(text)) return "";
  if (QUESTION.test(`${clean}\n${text.slice(0, 400)}`) && !/להגשה|להגשת|קו"ח|קו״ח|@/.test(text)) return "";
  if (clean && !VAGUE_SUBJECT.test(clean) && looksLikeTitle.test(clean)) return clean.slice(0, 150);
  // A title in the first lines of the message: "דרושה מפתחת Full Stack לחברת...".
  const line = text.split("\n").slice(0, 12).map(cleanTitle).find((candidate) => candidate.length >= 6 && candidate.length <= 120 && looksLikeTitle.test(candidate));
  return line ?? "";
}

// ---------- The message ----------

// Google adds this to every message that also went out by email.
const FOOTER = /\n-- ?\n(?:You received this message|קיבלת את ההודעה)[\s\S]*$|\n(?:You received this message because you are subscribed|קיבלת את ההודעה הזו מפני)[\s\S]*$/;
const QUOTE = /\n(?:On .{5,80} wrote:|ב-.{5,80} כתב(?:ה)?:)\n[\s\S]*$/;
/** The message's own text, without Google's footer and earlier messages quoted below it. */
export const messageText = (text) => tidy(text.replace(FOOTER, "").replace(QUOTE, ""));

const EMAIL = /[A-Za-z0-9._%+-]*(?:\.\.\.|…)?@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
/**
 * The addresses to apply by: [{ address, short }]. `short`: Google shortened it ("jobs...@gmail.com").
 * It does so for every member of these groups, so the full address is only in the group's email.
 */
export function applyEmails(text, mailto = []) {
  const found = new Map();
  for (const raw of [...mailto, ...(text.match(EMAIL) ?? [])]) {
    const address = raw.replace(/^[._-]+|[.]+$/g, "").toLowerCase();
    const [user, host] = address.split("@");
    if (!user || !host || /googlegroups\.com$/.test(host) || /\.(?:png|jpe?g|gif)$/.test(host)) continue;
    const short = /\.\.\.|…/.test(user);
    // A full address replaces its shortened form.
    if (short && [...found.values()].some((other) => !other.short && other.address.endsWith(`@${host}`) && other.address.startsWith(user.replace(/\.*(?:\.\.\.|…)$/, "")))) continue;
    for (const [key, other] of found) if (other.short && !short && key.endsWith(`@${host}`) && address.startsWith(other.address.split(/\.*(?:\.\.\.|…)/)[0])) found.delete(key);
    found.set(address, { address, short });
  }
  return [...found.values()].slice(0, 3);
}

/** A word Google made a link of: "ASP.NET", "Node.js" (its text is the bare host, no path, no www). */
const wordLink = ({ href, text = "" }) => {
  try {
    const url = new URL(href);
    return url.pathname === "/" && !url.search && text.trim().toLowerCase() === url.hostname && !/^www\./.test(url.hostname);
  } catch {
    return false;
  }
};
/** Where to apply among a digest job's links: the last real one, as its apply line ends it. */
const bestLink = (links) => links.filter((link) => !wordLink(link)).map(({ href }) => applyLink(href)).filter(Boolean).at(-1) ?? null;

/** A link from a message: Google's redirect opened, and none to the group itself or to an address. */
export function applyLink(href) {
  try {
    let url = new URL(href);
    if (/(?:^|\.)google\.com$/.test(url.hostname) && url.pathname === "/url") url = new URL(url.searchParams.get("q") ?? url.searchParams.get("url"));
    if (!/^https?:$/.test(url.protocol) || /^groups\.google\./.test(url.hostname)) return null;
    return url.href;
  } catch {
    return null;
  }
}

/** "Dec 9, 2026, 12:19:37 AM" -> a time; "10:01 AM" (today's messages) -> today at that time; else null. */
export function groupDate(text, now = Date.now()) {
  const clean = (text ?? "").replace(/\s*\(.*\)\s*$/, "").replace(/[  ]/g, " ").trim();
  const timeOnly = clean.match(/^(\d{1,2}):(\d{2})(?::\d{2})?\s*([AP]M)$/i);
  if (timeOnly) {
    const day = new Date(now);
    const hours = (Number(timeOnly[1]) % 12) + (/p/i.test(timeOnly[3]) ? 12 : 0);
    return new Date(day.getFullYear(), day.getMonth(), day.getDate(), hours, Number(timeOnly[2])).getTime();
  }
  const time = Date.parse(clean);
  return Number.isNaN(time) ? null : time;
}

// ---------- A digest: many numbered jobs in one message ----------

const ITEM = /^(\d{1,2})\s*[.)]\s+(\S.{3,})$/;
// The line that tells how to apply to one job of the digest; it ends the job's lines.
const APPLY_LINE = /^(?:להגשה|להגשת|להגיש|הגשה|לפרטים|לשליחת|שליחת קו|קו"ח|קו״ח|apply|to apply)/i;
const EXPERIENCE_PART = /ניסיון|שנות|שנים|ג[׳']וניור|junior|senior|סטודנט|התמחות/i;
const REMOTE_PART = /מהבית|היברידי|hybrid|remote/i;
const REGION_PART = /^(?:אזור|מרכז|צפון|דרום|שרון|שפלה|גוש דן|השפלה|השרון)/;

/**
 * The jobs of a digest: [{ number, title, company, location, text, from, to }], `from`/`to` being the
 * job's place in the text. Empty when the message isn't one: at least 3 lines numbered 1, 2, 3...
 */
export function digestItems(text) {
  const lines = [];
  let offset = 0;
  for (const line of text.split("\n")) {
    lines.push({ line, from: offset, to: offset + line.length });
    offset += line.length + 1;
  }
  const starts = [];
  lines.forEach(({ line }, index) => {
    const match = line.match(ITEM);
    // The first number must look like a job title; the rest may be in English ("GRC Analyst").
    if (match && Number(match[1]) === starts.length + 1 && (starts.length > 0 || looksLikeTitle.test(match[2]))) starts.push(index);
  });
  if (starts.length < 3) return [];
  return starts.map((start, k) => {
    const end = starts[k + 1] ?? lines.length;
    const apply = lines.slice(start + 1, end).findIndex(({ line }) => APPLY_LINE.test(line.trim()));
    // Without an apply line, the title and the two lines after it: what follows is a section heading or the end.
    const last = apply >= 0 ? start + 1 + apply : Math.min(end, start + 3) - 1;
    const [, number, head] = lines[start].line.match(ITEM);
    const parts = head.split(/\s+\|\s+/).map((part) => part.trim()).filter(Boolean);
    let company = "";
    const places = [];
    for (const part of parts.slice(1)) {
      if (part.includes(" · ")) {
        const [name, place] = part.split(" · ");
        company = name.trim();
        places.push(place.trim());
      } else if (!EXPERIENCE_PART.test(part) && !REMOTE_PART.test(part)) {
        // "משרד ממשלתי בירושלים" -> ירושלים; "אזור המרכז" stays as written.
        const cities = findCities(part);
        if (cities.length) places.push(...cities);
        else if (REGION_PART.test(part)) places.push(part);
      }
    }
    return {
      number: Number(number),
      title: parts[0].replace(/[!*]+/g, "").trim(),
      company,
      location: places.join(", "),
      text: lines.slice(start, last + 1).map(({ line }) => line).join("\n"),
      from: lines[start].from,
      to: lines[last].to,
    };
  });
}

// ---------- From a conversation page to jobs ----------

/** What every job of a conversation shares. */
function base(source, threadId, first) {
  const url = groupUrl(source, threadId);
  return { url, applyUrl: url, postedAt: groupDate(first.date), groupVersion: GROUP_VERSION, threadId };
}

/**
 * The jobs in a conversation page (readGroupPage): one for a posting, one for each number of a
 * digest, none for anything else. Only the first message counts: the rest are replies.
 */
export function jobsFromThread(page, source, threadId, subject = "") {
  const first = page.messages[0];
  if (!first) return [];
  const text = messageText(first.text);
  const links = (first.links ?? []).filter(({ at }) => at !== undefined && at < text.length);
  const items = digestItems(text);
  if (items.length) {
    const digest = cleanTitle(page.title || subject).slice(0, 80);
    return items.map((item) => {
      const inside = links.filter(({ at }) => at >= item.from && at <= item.to);
      const mailto = inside.filter(({ href }) => /^mailto:/i.test(href)).map(({ href }) => href.slice(7).split("?")[0]);
      const link = bestLink(inside);
      const who = boardCompany("", item.text);
      return {
        ...base(source, threadId, first),
        id: `${source.key}:${threadId}:${item.number}`,
        title: item.title,
        ...(item.company ? { company: item.company, employer: item.company, postedBy: "" } : who),
        location: item.location,
        ...(link ? { jobLink: link } : {}),
        text: item.text,
        notes: [`מהקבוצה "${source.name}"`, `משרה ${item.number} מתוך ${items.length} בדיוור${digest ? ` "${digest}"` : ""}`],
        applyEmails: applyEmails(item.text, mailto),
      };
    });
  }
  const title = jobTitle(page.title || subject, text);
  if (!title) return [];
  const mailto = links.filter(({ href }) => /^mailto:/i.test(href)).map(({ href }) => href.slice(7).split("?")[0]);
  const link = links.filter((link) => !wordLink(link)).map(({ href }) => applyLink(href)).find(Boolean);
  return [{
    ...base(source, threadId, first),
    id: `${source.key}:${threadId}`,
    title,
    ...boardCompany("", text),
    location: "",
    ...(link ? { jobLink: link } : {}),
    text,
    notes: [`מהקבוצה "${source.name}"`],
    applyEmails: applyEmails(text, mailto.length ? mailto : first.mailto ?? []),
  }];
}

// ---------- Reading in the background ----------

let offscreen = null;
async function parse(html) {
  offscreen ??= chrome.offscreen
    .createDocument({ url: "offscreen.html", reasons: ["DOM_PARSER"], justification: "קריאת משרות מדפי אתרים" })
    .catch((error) => {
      if (!/single offscreen/i.test(error.message)) throw error;
    });
  await offscreen;
  return chrome.runtime.sendMessage({ target: "offscreen", mode: "group", html });
}

/** A page of the group, with the user's Google sign-in. English, so that the dates and words are known. */
async function fetchPage(url) {
  const response = await fetch(`${url}?hl=en`, { credentials: "include", signal: AbortSignal.timeout(30_000) });
  checkResponse(response, url);
  // Not signed in at all: Google sends the sign-in page.
  if (/accounts\.google\.com/.test(new URL(response.url).hostname)) throw new Error("לא מחוברת לחשבון Google");
  return response.text();
}

const pause = () => new Promise((resolve) => setTimeout(resolve, GROUP_PAUSE_MS[0] + Math.random() * (GROUP_PAUSE_MS[1] - GROUP_PAUSE_MS[0])));

/**
 * The group's jobs for updateCompany: the ones stored and still recent, plus the new conversations
 * that are jobs. A conversation that fell off the first page is not gone from the group, so a job
 * closes only when it is older than the settings' maxAgeDays. A job from an older version of the
 * reading is left out, so updateCompany drops it, and its conversation is read again here.
 * Throws when Google refuses the account.
 */
export async function readGroup(source, stored, settings) {
  const list = await parse(await fetchPage(groupUrl(source)));
  if (list.denied || !list.threads.length) {
    await saveStatus(source, list.denied ? "denied" : "empty");
    throw new Error(list.denied ? `אין הרשאה: צריך להיות מחובר/ת ב-Chrome לחשבון Google שחבר בקבוצה (חשבון ${source.account ?? 0} לפי הכתובת)` : "לא נמצאו שיחות בדף הקבוצה");
  }
  const seenBefore = (await chrome.storage.local.get(seenKey(source)))[seenKey(source)] ?? {};
  const now = Date.now();
  const seen = Object.fromEntries(Object.entries(seenBefore).filter(([, time]) => now - time < SEEN_DAYS * DAY));
  const current = [...stored.values()].filter((job) => job.groupVersion === GROUP_VERSION);
  const done = new Set(current.map(({ threadId }) => threadId));
  // Version 1 stored no threadId: "group:<group name>:<thread>".
  const again = new Set([...stored.values()].filter((job) => job.groupVersion !== GROUP_VERSION).map((job) => job.threadId ?? job.id.slice(source.key.length + 1).split(":")[0]));
  const fresh = list.threads.filter(({ id }) => !done.has(id) && (!seen[id] || again.has(id))).slice(0, GROUP_MAX_NEW);
  const found = [];
  try {
    for (const [index, thread] of fresh.entries()) {
      if (index) await pause();
      const page = await parse(await fetchPage(groupUrl(source, thread.id)));
      if (page.denied) break;
      found.push(...jobsFromThread(page, source, thread.id, thread.subject));
      seen[thread.id] = now;
    }
  } finally {
    await chrome.storage.local.set({ [seenKey(source)]: seen });
    await chrome.storage.local.remove(OLD_SEEN_KEYS(source));
  }
  await saveStatus(source, "ok");
  // updateCompany keeps a stored job's content when its id comes again. For an old version's job it gets
  // the new one, marked closed, which makes it save it as it does a job that came back (no new notice).
  for (const job of found) {
    const was = stored.get(job.id);
    if (was && was.groupVersion !== GROUP_VERSION) stored.set(job.id, { ...job, companyKey: source.key, foundAt: was.foundAt, closed: true });
  }
  const maxAge = (settings?.maxAgeDays ?? 60) * DAY;
  const recent = (job) => now - (job.postedAt ?? job.foundAt ?? now) <= maxAge;
  return [...current.filter(recent), ...found.filter(recent)].map((job) => ({ ...job, companyKey: source.key }));
}

/** The last reading of a group, for the panel (group-card.js): "groupStatus:<key>" = { state, time }; state "ok", "denied" or "empty". */
export const statusKey = (source) => `groupStatus:${source.key}`;
const saveStatus = (source, state) => chrome.storage.local.set({ [statusKey(source)]: { state, time: Date.now() } });
