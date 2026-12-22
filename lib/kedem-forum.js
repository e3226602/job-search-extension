// The "עבודה" forum of Kedem's high-tech community (kedemcenter.co.il/groups/hightech/forum/technology/work/),
// apart from Kedem's job board (jobs.kedemcenter.co.il). Members post jobs there as free text, among
// questions and talk: about one job a month. The community is public, and the site's BuddyBoss API
// answers without signing in. Read at most once a day (her decision, 15.12.2026), one GET without
// cookies. Applying is by a private message on the site (a Kedem account), an email in the text, or
// the company's own link: nothing is ever sent from here.
import { checkResponse } from "./filtered.js";
import { boardCompany } from "./job-boards.js";
import { applyEmails, jobTitle } from "./groups.js";
import { JOB_TITLE } from "./site-jobs.js";
import { htmlToText, tidy } from "./text.js";

const FORUM_ID = 937; // "עבודה" under "הייטק"
export const FORUM_URL = `https://kedemcenter.co.il/wp-json/buddyboss/v1/topics?parent=${FORUM_ID}&per_page=50&orderby=date&order=desc&_fields=id,date_gmt,title,content,link,sticky`;
// Once a day: an hour less, so that the 3-hour scan reads it every 24 hours and not every 27.
export const FORUM_EVERY_MS = 23 * 3_600_000;
export const FORUM_READ_KEY = "boardRead:board:kedem-forum";
const DAY = 86_400_000;
const FORUM_NOTE = 'מהפורום "עבודה" בקהילת ההייטק של קדם';
export const PRIVATE_NOTE = "הגשה: כמו שכתוב במודעה, או בהודעה פרטית לכותבת באתר קדם (צריך חשבון בקדם)";

const looksLikeTitle = new RegExp(JOB_TITLE, "iu");
// A question, or someone looking for work or for advice: not a job.
const NOT_A_JOB = /\?\s*$|^(?:איפה|מי\s|מישהי|משהי|משהיא|יש למישהי|יש מישהי|האם\s|מה\s|איך\s|חיפוש\s+(?:משרה|משרת|עבודה))|^(?:מחפשת|מחפשות|אשמח)\s+(?:עבודה|משרה|משרת|משהי|מישהי|משהיא|המלצ|עצ|לעזרה|חברות|למישהי)/;
// Someone writing that she is looking for work: "אני מחפשת עבודה", "מחפשת משרת פיתוח".
const SEEKER = /(?:^|[\s,.!:)])(?:אני\s+)?(?:מחפשת|מחפשות)\s+(?:משרת|משרה|משרות|עבודה|עבודות|מקום עבודה)/;
// Words of a company that hires, which the groups' detection doesn't know.
const HIRING = /מחפשים|מגייסים|מגייסות|מגייסת|מגייס|career|careers|\/jobs?\//i;
// Words of an offer whatever the job is called: "לשלוח דרכי קורות חיים", "אפשר לפנות אליי", "נפתח מכרז".
const OFFER = /(?:לשלוח|שלחו|שלחנה|תשלחו|תשלחנה|להעביר)[^.\n]{0,40}(?:קורות חיים|קו"ח|קו״ח|\bcv\b)|(?:אפשר|ניתן)\s+לפנות\s+אליי|נפתח\s+מכרז|משרות\s+פנויות|דרישות\s+חובה/i;
// A link that leads to the job itself on the company's site.
const JOB_LINK = /career|careers|jobs?|משרות|comeet|greenhouse|lever\.co|smartrecruiters|workday|ashbyhq|workable|bamboohr|breezy|recruitee|matrix|position/i;
// Sites that aren't the company's careers page.
const NOT_EMPLOYER = /(?:^|\.)(?:kedemcenter\.co\.il|mobilize\.io|linkedin\.com|whatsapp\.com|wa\.me|facebook\.com|youtube\.com|google\.com)$/i;

/** The links of a post's HTML, with the redirects of Mobilize ("links?url=") and LinkedIn unwrapped. */
export function forumLinks(html) {
  const links = [];
  for (const [, raw] of (html ?? "").matchAll(/href="([^"]+)"/g)) {
    let url = raw.replaceAll("&amp;", "&").replaceAll("&#038;", "&");
    for (let depth = 0; depth < 3; depth++) {
      let parsed;
      try {
        parsed = new URL(url);
      } catch {
        break;
      }
      const inner = /mobilize\.io$/.test(parsed.hostname) || /linkedin\.com$/.test(parsed.hostname) ? parsed.searchParams.get("url") : null;
      if (!inner) break;
      url = inner;
    }
    if (/^https?:\/\//.test(url) && !links.includes(url)) links.push(url);
  }
  return links;
}

/** The link to apply at the company's own site, or "". */
export function jobLink(links) {
  return links.find((url) => {
    try {
      const { hostname, pathname } = new URL(url);
      return !NOT_EMPLOYER.test(hostname) && JOB_LINK.test(`${hostname}${decodeURIComponent(pathname)}`);
    } catch {
      return false;
    }
  }) ?? "";
}

/** The post's title when it is a job, or "". */
export function forumTitle(subject, text) {
  const title = (subject ?? "").replace(/\s+/g, " ").trim();
  const head = `${title}\n${text.slice(0, 300)}`;
  if (!title || NOT_A_JOB.test(title) || SEEKER.test(head)) return "";
  const isJob = Boolean(jobTitle(title, text)) || (HIRING.test(`${title}\n${text}`) && looksLikeTitle.test(head)) || OFFER.test(text);
  return isJob ? title.slice(0, 150) : "";
}

/** A job from one topic of the forum's API, or null when the post isn't a job. */
export function forumJob(topic) {
  const html = topic.content?.rendered ?? "";
  // BuddyBoss adds its "helped you?" button to the end of every post.
  const text = tidy(htmlToText(html).replace(/\s*עזר לך\?\s*👍?\s*$/, ""));
  const subject = htmlToText(topic.title?.rendered ?? topic.title?.raw ?? "");
  const title = forumTitle(topic.title?.raw ?? subject, text);
  if (!title || topic.sticky) return null;
  const link = jobLink(forumLinks(html));
  const emails = applyEmails(text);
  return {
    id: `kedemforum:${topic.id}`,
    title,
    ...boardCompany("", `${title}\n${text}`),
    location: "",
    url: topic.link,
    // As on every board, applyUrl is the posting on the board; the company's own page is apart.
    applyUrl: topic.link,
    jobLink: link,
    postedAt: topic.date_gmt ? Date.parse(`${topic.date_gmt}Z`) || null : null,
    text,
    notes: [FORUM_NOTE, !link && !emails.length ? PRIVATE_NOTE : ""].filter(Boolean),
    applyEmails: emails,
  };
}

/**
 * The forum's recent jobs, for readBoard. Null (the stored jobs stay as they are) when it was
 * already read in the last day. A job older than the settings' maxAgeDays is left out, so it closes.
 */
export async function readKedemForum(settings) {
  const store = globalThis.chrome?.storage?.local;
  const now = Date.now();
  if (store) {
    const last = (await store.get(FORUM_READ_KEY))[FORUM_READ_KEY];
    if (last && now - last < FORUM_EVERY_MS) return null;
  }
  const response = await fetch(FORUM_URL, { credentials: "omit", signal: AbortSignal.timeout(30_000) });
  checkResponse(response, FORUM_URL);
  const topics = await response.json();
  if (!Array.isArray(topics)) throw new Error("פורום קדם: תשובה לא צפויה");
  const maxAge = (settings?.maxAgeDays ?? 60) * DAY;
  const jobs = topics.map(forumJob).filter((job) => job && now - (job.postedAt ?? now) <= maxAge);
  await store?.set({ [FORUM_READ_KEY]: now });
  return jobs;
}
