// Which stored job the open page shows, for "בדיקת המשרה שבדף הפתוח" (panel.js).
import { titleSimilarity } from "./same-job.js";

const decoded = (url) => {
  try {
    return decodeURI(url).toLowerCase();
  } catch {
    return url.toLowerCase();
  }
};
const parsed = (url) => {
  try {
    return new URL(url);
  } catch {
    return null;
  }
};
const hostOf = (url) => parsed(url)?.hostname.replace(/^www\./, "").toLowerCase() ?? "";
/** Host and path, without "www.", a closing slash or a closing /apply. */
const pageOf = (url) => {
  const address = parsed(url);
  return address ? decoded(hostOf(url) + address.pathname).replace(/\/(?:apply|application)?\/?$/, "") : "";
};
/** A page inside a one-page site, "#/position/08023013" (the civil service's tenders). An ordinary "#apply" is none. */
const routeOf = (url) => parsed(url)?.hash.match(/^#[!/].*/)?.[0] ?? "";
/** The stored link's query is in the open address too: on AllJobs only "?JobID=" tells jobs apart. */
const sameQuery = (link, url) => {
  const open = parsed(url)?.searchParams;
  return routeOf(link) === routeOf(url) && [...(parsed(link)?.searchParams ?? [])].every(([key, value]) => open?.get(key) === value);
};
/** The job's own id stands in the address by itself, not as a part of a longer one (Comeet: "10.F6C" and "10.F6C-92.301"). */
const hasId = (address, id) => {
  const more = id.includes(".") ? /[a-z0-9.-]/ : /[a-z0-9]/;
  for (let at = address.indexOf(id); at >= 0; at = address.indexOf(id, at + 1)) {
    if (!/[a-z0-9]/.test(address[at - 1] ?? "") && !more.test(address[at + id.length] ?? "")) return true;
  }
  return false;
};

/**
 * The stored job of the open page, or null when it isn't stored.
 *   urls:   the tab's address, and the job's own address when the page tells another one (Indeed)
 *   titles: the job's title as read from the page, and the page's title; they decide when the address
 *           alone doesn't: a page listing many jobs, or a job number that appears on another site
 */
export function storedJobOf(urls, titles, jobs) {
  // The very same title first: "מנהל/ת מוצר" also stands inside "מנהל/ת מוצר Data & AI".
  const plain = (title) => (title ?? "").replace(/\s+/g, " ").trim().toLowerCase();
  const likeness = (job) => Math.max(0, ...titles.filter(Boolean).map((title) =>
    plain(title) === plain(job.title) ? 2 : job.title && plain(title).includes(plain(job.title)) ? 1 : titleSimilarity(title, job.title)));
  const sameId = [], sameAddress = [], maybe = [];
  // Read once: there are thousands of stored jobs, and most are on other sites.
  const open = urls.map((url) => ({ url, text: decoded(url), host: hostOf(url), page: pageOf(url) })).filter(({ host }) => host);
  for (const job of jobs.values()) {
    const [system, ...rest] = job.id.split(":");
    const id = rest.at(-1)?.toLowerCase() ?? "";
    const withId = system !== "site" && system !== "page" && id.length >= 5 ? open.filter(({ text }) => hasId(text, id)) : [];
    const links = [...new Set([job.url, job.applyUrl])].filter((link) => link && open.some(({ host }) => link.toLowerCase().includes(host)));
    if (withId.some(({ host }) => links.some((link) => hostOf(link) === host))) sameId.push(job);
    else if (open.some(({ url, page }) => links.some((link) => pageOf(link) === page && sameQuery(link, url)))) sameAddress.push(job);
    else if (withId.length || open.some(({ url, page }) => links.some((link) => pageOf(link) && page.startsWith(`${pageOf(link)}/`) && sameQuery(link, url)))) maybe.push(job);
  }
  // A job from a scan before one read earlier from this same page.
  const scanned = (list) => (list.some(({ companyKey }) => companyKey !== "page") ? list.filter(({ companyKey }) => companyKey !== "page") : list);
  const closest = (list) => {
    const [best] = list.map((job) => ({ job, score: likeness(job) })).sort((a, b) => b.score - a.score);
    return best?.score >= 0.8 ? best.job : null; // in doubt the job is added: better twice than the wrong card
  };
  if (sameId.length) return closest(sameId) ?? sameId[0];
  const here = scanned(sameAddress);
  return (here.length === 1 ? here[0] : closest(here)) ?? closest(maybe);
}
