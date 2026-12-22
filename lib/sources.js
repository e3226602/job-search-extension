import { checkResponse } from "./filtered.js";
import { isInIsrael } from "./places.js";
import { openFromIsrael, remoteScope } from "./remote.js";
import { htmlToText, tidy } from "./text.js";
// The careers sites of the staffing companies in the employment-terms sheet.
import { readAgency } from "./agency-sites.js";
// Haredi-sheet companies read from their own careers sites (lib/own-list.js).
import { readOwn } from "./own-sites.js";
// The Civil Service Commission's IT tenders.
import { readCivilService } from "./civil-service.js";

let offscreen = null;
/** Hands HTML to offscreen.html, which can parse it: the background worker can't. */
async function parseHtml(message) {
  offscreen ??= chrome.offscreen
    .createDocument({ url: "offscreen.html", reasons: ["DOM_PARSER"], justification: "קריאת משרות מדפי אתרים" })
    .catch((error) => {
      if (!/single offscreen/i.test(error.message)) throw error;
    });
  await offscreen;
  return chrome.runtime.sendMessage({ target: "offscreen", ...message });
}

async function fetchOk(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
  checkResponse(response, url);
  return response;
}
const fetchJson = async (url) => (await fetchOk(url)).json();
const time = (value) => (value ? new Date(value).getTime() : null);
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const XML_ENTITIES = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };
/** The text of an XML field: "&lt;p&gt;" back to "<p>", and CDATA unwrapped. */
const decodeXml = (text) =>
  text
    .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1")
    .replace(/&(lt|gt|amp|quot|apos);|&#(\d+);|&#x([\da-f]+);/gi, (all, name, dec, hex) => (name ? XML_ENTITIES[name.toLowerCase()] : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))));
/** Text that was read as Latin-1 although it is UTF-8 ("Â®" for "®"), mended; other text as it is. */
function mended(text) {
  if (!/[ÂÃâ][\u0080-ÿ]/.test(text)) return text;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(Uint8Array.from(text, (char) => char.charCodeAt(0)));
  } catch {
    return text;
  }
}
/** "Tel Aviv, Israel" from the place fields of a posting, each place once. */
const placesText = (...places) => [...new Set(places.flat(3).filter((place) => typeof place === "string" && place.trim()).map((place) => place.trim()))].join(", ");
/**
 * The places to show on the card: each once, without one that another includes ("Tel Aviv" beside
 * "Tel Aviv, Israel"); a posting open in many countries shows only its places in Israel and "remote".
 */
function shownPlaces(...places) {
  const parts = [...new Set(places.flat(3).filter((place) => typeof place === "string" && place.trim()).map((place) => place.trim()))];
  const kept = parts.filter((place) => !parts.some((other) => other !== place && other.toLowerCase().includes(place.toLowerCase())));
  if (kept.length <= 3) return kept.join(", ");
  const near = kept.filter((place) => isInIsrael(place) || /remote|anywhere|worldwide|מהבית/i.test(place));
  return (near.length ? near : kept.slice(0, 3)).join(", ");
}

/** Whether a posting is for Israel, from all its places joined: in Israel, or remote and open to Israel by the location alone ("Remote - EMEA", "Worldwide"; lib/remote.js). */
const forIsrael = (places) => isInIsrael(places) || openFromIsrael(places);

// ---------- Workday ----------
// Workday opens a company's job list only to a search sent as POST: the same request its own
// careers page sends. It is the only POST the extension makes, and only to .../wday/cxs/<tenant>/<site>/jobs;
// the details of each job are read with GET. The id is "<tenant>/<server>/<site>", e.g. "intel/wd1/External".
const WORKDAY_PAGE = 20; // Workday refuses more
const WORKDAY_MAX = 600;

function workdaySite(id) {
  const [tenant, server, site] = id.split("/");
  const host = `https://${tenant}.${server}.myworkdayjobs.com`;
  return { tenant, site, host, api: `${host}/wday/cxs/${tenant}/${site}` };
}

/**
 * Workday sometimes refuses a request when many companies are read at once (429, 5xx or no answer):
 * tries again after a pause, up to three times in all.
 */
async function workdayTry(read) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await read();
    } catch (error) {
      const passing = !/^\d{3} /.test(error.message) || /^(?:429|5\d\d) /.test(error.message);
      if (attempt === 3 || !passing) throw error;
      await pause(attempt * 4000);
    }
  }
}

const workdaySearch = (api, appliedFacets, offset) => workdayTry(() => workdayPage(api, appliedFacets, offset));

async function workdayPage(api, appliedFacets, offset) {
  const response = await fetch(`${api}/jobs`, {
    method: "POST",
    credentials: "omit",
    headers: { "content-type": "application/json", accept: "application/json" },
    body: JSON.stringify({ appliedFacets, limit: WORKDAY_PAGE, offset, searchText: "" }),
    signal: AbortSignal.timeout(30_000),
  });
  checkResponse(response, `${api}/jobs`);
  return response.json();
}

/**
 * The search filter for Israel, from the filters a Workday site offers: its country filter when it has one
 * ("Israel"), otherwise the places in Israel of the filter that lists the most of them. Null when none.
 */
export function workdayIsraelFacets(facets) {
  const found = [];
  const walk = (list, parent) => {
    for (const facet of list ?? []) {
      const param = facet.facetParameter ?? parent;
      for (const value of facet.values ?? []) {
        // Places can be grouped: { facetParameter: "locations", values: [...] } inside "locationMainGroup".
        if (value.values) walk([value], value.facetParameter ?? param);
        else if (value.id && isInIsrael(value.descriptor ?? "")) found.push({ param, value });
      }
    }
  };
  walk(facets);
  const country = found.find(({ value }) => /^\s*(?:israel|ישראל)(?:\s*\(\w+\))?\s*$/i.test(value.descriptor));
  if (country) return { [country.param]: [country.value.id] };
  const byParam = new Map();
  for (const { param, value } of found) byParam.set(param, [...(byParam.get(param) ?? []), value.id]);
  const [param, ids] = [...byParam].sort((a, b) => b[1].length - a[1].length)[0] ?? [];
  return param ? { [param]: ids } : null;
}

// Each reader returns the company's openings in Israel, in one common shape.
// `known` holds the ids already stored, so full details are fetched only for new jobs.
const READERS = {
  agency: readAgency,
  // A job's own page is read as an ordinary site's (jobPageText), in the offscreen document.
  own: (company, known) => readOwn(company, known, (html, base, title) => parseHtml({ mode: "page", html, base, title })),
  civilservice: readCivilService,
  async greenhouse({ id }) {
    const { jobs } = await fetchJson(`https://boards-api.greenhouse.io/v1/boards/${id}/jobs?content=true`);
    return jobs
      .filter((job) => forIsrael(job.location?.name ?? ""))
      .map((job) => ({
        id: `greenhouse:${job.id}`,
        title: job.title,
        company: job.company_name,
        location: job.location.name,
        hybrid: /hybrid/i.test(job.location.name),
        url: job.absolute_url,
        applyUrl: job.absolute_url,
        postedAt: time(job.first_published),
        text: htmlToText(job.content ?? ""),
      }));
  },

  async lever({ id }) {
    // "eu/<company>" is on Lever's European server (Mobileye).
    const [, eu, name] = id.match(/^(eu\/)?(.+)$/);
    const jobs = await fetchJson(`https://api.${eu ? "eu." : ""}lever.co/v0/postings/${name}?mode=json`);
    const placesOf = (job) => [job.categories.location, ...(job.categories.allLocations ?? [])].filter(Boolean);
    return jobs
      .filter((job) => job.country === "IL" || forIsrael(placesOf(job).join(", ")))
      .map((job) => ({
        id: `lever:${job.id}`,
        title: job.text,
        location: [...new Set(placesOf(job))].join(", "),
        remote: job.workplaceType === "remote",
        hybrid: job.workplaceType === "hybrid",
        url: job.hostedUrl,
        applyUrl: job.applyUrl,
        postedAt: time(job.createdAt),
        text: tidy(
          [job.descriptionPlain, ...job.lists.map((list) => `${list.text}\n${htmlToText(list.content)}`), job.additionalPlain]
            .filter(Boolean)
            .join("\n\n"),
        ),
      }));
  },

  async smartrecruiters({ id }, known) {
    const base = `https://api.smartrecruiters.com/v1/companies/${id}/postings`;
    const postings = [];
    for (let total = 1; postings.length < total; ) {
      const page = await fetchJson(`${base}?country=il&limit=100&offset=${postings.length}`);
      if (!page.content.length) break;
      postings.push(...page.content);
      total = page.totalFound;
    }
    const jobs = [];
    for (const posting of postings) {
      const job = {
        id: `smartrecruiters:${posting.id}`,
        title: posting.name,
        company: posting.company.name,
        location: posting.location.city ?? "",
        remote: posting.location.remote,
        hybrid: Boolean(posting.location.hybrid),
        postedAt: time(posting.releasedDate),
      };
      if (!known.has(job.id)) {
        const details = await fetchJson(`${base}/${posting.id}`);
        job.url = details.postingUrl;
        job.applyUrl = details.applyUrl;
        job.text = Object.values(details.jobAd.sections)
          .filter((section) => section.text)
          .map((section) => `${section.title}\n${htmlToText(section.text)}`)
          .join("\n\n");
      }
      jobs.push(job);
    }
    return jobs;
  },

  async comeet({ id }) {
    const html = await (await fetchOk(`https://www.comeet.com/jobs/${id}`)).text();
    const data = html.match(/COMPANY_POSITIONS_DATA\s*=\s*(\[.*?\]);\s*\n/s)?.[1];
    if (!data) throw new Error(`No positions data in comeet page ${id}`);
    return JSON.parse(data)
      .filter((job) => job.location?.country === "IL")
      .map((job) => ({
        id: `comeet:${job.uid}`,
        title: job.name,
        company: job.company_name,
        location: [job.location.city, job.location.name].filter(Boolean).join(", "),
        // Comeet also sets is_remote on hybrid jobs; workplace_type is the reliable field when it is filled in.
        remote: job.workplace_type ? job.workplace_type === "Remote" : Boolean(job.location.is_remote),
        hybrid: job.workplace_type === "Hybrid",
        url: job.url_comeet_hosted_page,
        applyUrl: job.url_comeet_hosted_page,
        // Comeet publishes only the last update, not the original date.
        updatedAt: time(job.time_updated),
        postedAt: null,
        text: (job.custom_fields?.details ?? [])
          .filter((field) => field.value)
          .map((field) => `${field.name}\n${htmlToText(field.value)}`)
          .join("\n\n"),
      }));
  },

  async workday({ id }, known) {
    const { tenant, site, host, api } = workdaySite(id);
    const facets = workdayIsraelFacets((await workdaySearch(api, {}, 0)).facets);
    if (!facets) return [];
    const postings = new Map();
    for (let offset = 0, total = 1; offset < Math.min(total, WORKDAY_MAX); offset += WORKDAY_PAGE) {
      await pause(300);
      const page = await workdaySearch(api, facets, offset);
      if (offset === 0) total = page.total; // later pages report 0
      if (!page.jobPostings?.length) break;
      for (const posting of page.jobPostings) if (posting.externalPath) postings.set(posting.externalPath, posting);
    }
    const jobs = [];
    for (const [path, posting] of postings) {
      const workplace = posting.remoteType ?? "";
      const job = {
        id: `workday:${tenant}:${path.split("/").pop()}`,
        title: posting.title,
        // "2 Locations" is replaced by the places themselves below, for a new job.
        location: /^\d+ locations?$/i.test(posting.locationsText ?? "") ? "" : posting.locationsText ?? "",
        remote: /remote/i.test(workplace),
        hybrid: /hybrid|flexible/i.test(workplace),
        url: `${host}/${site}${path}`,
        applyUrl: `${host}/${site}${path}`,
        postedAt: null,
      };
      if (!known.has(job.id)) {
        await pause(200);
        // A new job whose details do not come is left for the next scan, not the whole company.
        const info = await workdayTry(() => fetchJson(`${api}${path}`)).then((details) => details.jobPostingInfo, () => null);
        if (!info) continue;
        job.location = shownPlaces(info.location, info.additionalLocations ?? []) || job.location;
        job.remote ||= /remote/i.test(info.remoteType ?? "");
        job.hybrid ||= /hybrid|flexible/i.test(info.remoteType ?? "");
        job.url = job.applyUrl = info.externalUrl ?? job.url;
        job.postedAt = time(info.startDate);
        job.text = htmlToText(info.jobDescription ?? "");
      }
      jobs.push(job);
    }
    return jobs;
  },

  async ashby({ id }) {
    const { jobs } = await fetchJson(`https://api.ashbyhq.com/posting-api/job-board/${encodeURIComponent(id)}`);
    const placesOf = (job) =>
      placesText(job.location, job.address?.postalAddress?.addressCountry, (job.secondaryLocations ?? []).map((place) => [place.location, place.address?.postalAddress?.addressCountry]));
    return jobs
      .filter((job) => job.isListed !== false && forIsrael(placesOf(job)))
      .map((job) => ({
        id: `ashby:${job.id}`,
        title: job.title.trim(),
        location: shownPlaces(job.location, (job.secondaryLocations ?? []).map((place) => place.location)),
        // isRemote is also set on hybrid jobs; workplaceType tells them apart.
        remote: job.workplaceType ? job.workplaceType === "Remote" : Boolean(job.isRemote),
        hybrid: job.workplaceType === "Hybrid",
        url: job.jobUrl,
        applyUrl: job.applyUrl ?? job.jobUrl,
        postedAt: time(job.publishedAt),
        text: tidy(job.descriptionPlain ?? htmlToText(job.descriptionHtml ?? "")),
      }));
  },

  async workable({ id }) {
    const { jobs } = await fetchJson(`https://apply.workable.com/api/v1/widget/accounts/${id}?details=true`);
    const placesOf = (job) => placesText((job.locations ?? []).map((place) => [place.city, place.region, place.country]), job.city, job.state, job.country);
    return jobs
      .filter((job) => forIsrael(placesOf(job)))
      .map((job) => ({
        id: `workable:${job.shortcode}`,
        title: job.title,
        location: shownPlaces((job.locations ?? []).map((place) => placesText(place.city, place.country)), placesText(job.city, job.country)),
        remote: Boolean(job.telecommuting),
        hybrid: false,
        url: job.url,
        applyUrl: job.application_url ?? job.url,
        postedAt: time(job.published_on),
        text: htmlToText(job.description ?? ""),
      }));
  },

  async bamboohr({ id }, known) {
    const base = `https://${id}.bamboohr.com/careers`;
    const { result } = await fetchJson(`${base}/list`);
    const jobs = [];
    for (const opening of result) {
      const place = placesText(opening.location?.city, opening.location?.state, opening.atsLocation?.city, opening.atsLocation?.state, opening.atsLocation?.country);
      if (!forIsrael(place)) continue;
      // locationType: "0" in the office, "1" remote, "2" hybrid.
      const job = {
        id: `bamboohr:${id}:${opening.id}`,
        title: opening.jobOpeningName.trim(),
        location: place,
        remote: opening.locationType === "1" || opening.isRemote === true,
        hybrid: opening.locationType === "2",
        url: `${base}/${opening.id}`,
        applyUrl: `${base}/${opening.id}`,
        postedAt: null,
      };
      if (!known.has(job.id)) {
        const { jobOpening } = (await fetchJson(`${base}/${opening.id}/detail`)).result;
        job.postedAt = time(jobOpening.datePosted);
        job.text = htmlToText(jobOpening.description ?? "");
      }
      jobs.push(job);
    }
    return jobs;
  },

  async breezy({ id }, known) {
    const positions = await fetchJson(`https://${id}.breezy.hr/json`);
    const placesOf = (position) =>
      placesText(position.location?.name, position.location?.country?.name, (position.locations ?? []).map((place) => [place.name, place.country?.name]));
    const jobs = [];
    for (const position of positions.filter((position) => forIsrael(placesOf(position)))) {
      const job = {
        id: `breezy:${position.id}`,
        title: position.name,
        company: position.company?.name,
        location: shownPlaces(position.location?.name, (position.locations ?? []).map((place) => place.name)),
        remote: Boolean(position.location?.is_remote),
        hybrid: false,
        url: position.url,
        applyUrl: `${position.url}/apply`,
        postedAt: time(position.published_date),
      };
      if (!known.has(job.id)) {
        // The list has no description: the job's page carries it in its JobPosting data.
        const html = await (await fetchOk(position.url)).text();
        const posting = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>(.*?)<\/script>/gis)]
          .map(([, json]) => {
            try {
              return JSON.parse(json);
            } catch {
              return null;
            }
          })
          .find((data) => data?.["@type"] === "JobPosting");
        // Some pages have no such data: then the description block above the apply buttons.
        const block = html.match(/class="description"[^>]*>([\s\S]*?)<div class="apply-container"/)?.[1];
        job.text = htmlToText(posting?.description ?? block ?? "");
      }
      jobs.push(job);
    }
    return jobs;
  },

  async recruitee({ id }) {
    const { offers } = await fetchJson(`https://${id}.recruitee.com/api/offers/`);
    const placesOf = (offer) => placesText(offer.location, offer.city, offer.country, (offer.locations ?? []).map((place) => [place.name, place.city, place.country]));
    return offers
      .filter((offer) => offer.country_code === "IL" || (offer.locations ?? []).some((place) => place.country_code === "IL") || forIsrael(placesOf(offer)))
      .map((offer) => ({
        id: `recruitee:${offer.id}`,
        title: offer.title,
        company: offer.company_name,
        location: shownPlaces(offer.location, (offer.locations ?? []).map((place) => place.name)),
        remote: Boolean(offer.remote),
        hybrid: Boolean(offer.hybrid),
        url: offer.careers_url,
        applyUrl: offer.careers_apply_url ?? offer.careers_url,
        postedAt: time(offer.published_at),
        text: htmlToText([offer.description, offer.requirements].filter(Boolean).join("\n")),
      }));
  },

  // ---------- Remote jobs abroad (job boards of many companies: lib/boards.js BOARDS) ----------

  // We Work Remotely: the newest jobs of each category, in its RSS feed. Only those open to Israel
  // ("Anywhere in the World"); each stays until its expires_at, also after it leaves the feed.
  async weworkremotely() {
    const xml = await (await fetchOk("https://weworkremotely.com/remote-jobs.rss")).text();
    const field = (item, name) => decodeXml(item.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1] ?? "").trim();
    const jobs = [];
    for (const item of xml.split("<item>").slice(1)) {
      const region = field(item, "region");
      const places = placesText(region, field(item, "country"), field(item, "state"));
      if (!forIsrael(places)) continue;
      const [employer, ...title] = field(item, "title").split(": ");
      const url = field(item, "guid") || field(item, "link");
      jobs.push({
        id: `weworkremotely:${url.split("/").pop()}`,
        title: (title.join(": ") || employer).trim(),
        company: title.length ? employer.trim() : "",
        employer: title.length ? employer.trim() : "",
        location: places,
        remote: true,
        contractor: /contract/i.test(field(item, "type")),
        url,
        applyUrl: url,
        postedAt: time(field(item, "pubDate")),
        expiresAt: time(field(item, "expires_at")),
        text: htmlToText(field(item, "description")),
      });
    }
    return jobs;
  },

  // Remote OK: its newest 100 jobs. Its terms ask to link to the job there and name Remote OK, as the card does.
  async remoteok() {
    const entries = await fetchJson("https://remoteok.com/api");
    return entries
      .filter((entry) => entry.id && entry.position)
      .map((entry) => ({ entry, text: htmlToText(mended(entry.description ?? "")), location: mended(entry.location ?? "") }))
      // A place in the location decides ("Worldwide", not "Kuala Lumpur"); with none, the text.
      .filter(({ location, text }) => forIsrael(location) || (!location.trim() && remoteScope({ text }).scope === "open"))
      .map(({ entry, text, location }) => ({
        id: `remoteok:${entry.id}`,
        title: mended(entry.position).trim(),
        company: mended(entry.company ?? "").trim(),
        employer: mended(entry.company ?? "").trim(),
        location: location || "Remote",
        remote: true,
        url: entry.url,
        applyUrl: entry.apply_url || entry.url,
        postedAt: time(entry.date),
        text,
      }));
  },

  // An ordinary careers site. Null when the page builds its list with JavaScript:
  // such a site is read only while it is open in a tab (see background.js).
  async site({ id: url }, known) {
    const html = await (await fetchOk(url)).text();
    const listed = await parseHtml({ mode: "list", html, base: url });
    return listed.length ? siteJobs(url, listed, known) : null;
  },
};

/** Turns jobs found on a site's page into stored jobs, reading the page of each new one. */
export async function siteJobs(pageUrl, listed, known) {
  const jobs = [];
  for (const job of listed) {
    let text = job.text;
    if (!known.has(`site:${job.id}`) && job.url && text.length < 400) {
      try {
        const html = await (await fetchOk(job.url)).text();
        text = await parseHtml({ mode: "page", html, base: job.url, title: job.title });
      } catch (error) {
        console.warn(job.url, error);
      }
    }
    jobs.push({
      id: `site:${job.id}`,
      title: job.title,
      location: "",
      url: job.url ?? pageUrl,
      applyUrl: job.url ?? pageUrl,
      postedAt: null,
      text: tidy(text),
    });
  }
  return jobs;
}

export async function readCompany(company, known) {
  const jobs = await READERS[company.system](company, known);
  if (!jobs) return null;
  // A board of many companies (We Work Remotely) gives each job its employer.
  return jobs.map((job) => ({ ...job, company: job.employer || company.name || job.company, companyKey: company.key }));
}
