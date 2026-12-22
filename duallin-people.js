// "מי עובדת ב-X ב-duallin" on each job card (her request, 15.12.2026): duallin is a network like LinkedIn,
// so the card offers the members who work at the job's company, each with a link to her profile (where she
// can press "connect") and to a message, plus a short message to copy. The extension never connects or
// writes by itself: it only reads (GET, with her sign-in, inside a duallin tab) and opens pages for her.
// Read only when she opens the box, kept for a week per company. Kept apart from panel.js.
import { DUALLIN_API, DUALLIN_ORIGINS, isDuallin } from "./lib/duallin.js";
import { sameName } from "./lib/company-names.js";

const SITE = "https://www.duallin.com";
const KEEP_MS = 7 * 86_400_000;
const SHOW = 8;
const cacheKey = (name) => `duallinPeople:${name.toLowerCase().trim()}`;

export const profileUrl = (uuid) => `${SITE}/profile/${encodeURIComponent(uuid)}`;
export const messageUrl = (uuid) => `${SITE}/innercircle/messages?partnerId=${encodeURIComponent(uuid)}`;
/** The site's own people search, filtered to the company (the "requests" tab of /innercircle). */
export const companyPeopleUrl = (company, past = false) =>
  `${SITE}/innercircle/requests?${new URLSearchParams({ company: company.key, companyName: company.name, ...(past ? { past: "1" } : {}) })}`;

// ---------- Inside a duallin tab (chrome.scripting: self-contained) ----------

/**
 * GETs one path of duallin's API with her sign-in, waiting up to 15 s for the site to renew it.
 * Returns { state: "ok" | "login" | "filtered" | "error", data }.
 */
export async function duallinGet(api, path) {
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const session = () => {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!/^sb-.*-auth-token$/.test(key ?? "")) continue;
      try {
        let value = localStorage.getItem(key) ?? "";
        if (value.startsWith("base64-")) value = atob(value.slice(7));
        const data = JSON.parse(value);
        const found = data?.access_token ? data : data?.currentSession ?? data?.session ?? null;
        if (found?.access_token) return found;
      } catch {}
    }
    return null;
  };
  let token = "";
  for (const end = Date.now() + 15_000; Date.now() < end; await sleep(500)) {
    const found = session();
    if (found && (!found.expires_at || found.expires_at * 1000 > Date.now() + 30_000)) {
      token = found.access_token;
      break;
    }
  }
  if (!token) return { state: "login", data: null };
  try {
    const response = await fetch(`${api}${path}`, { method: "GET", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" } });
    if (response.status === 418) return { state: "filtered", data: null };
    if (response.status === 401 || response.status === 403) return { state: "login", data: null };
    if (!response.ok) return { state: "error", data: null };
    return { state: "ok", data: await response.json().catch(() => null) };
  } catch {
    return { state: "error", data: null };
  }
}

// ---------- From the site's data ----------

const clean = (text) => String(text ?? "").replace(/\s+/g, " ").trim();

/** The company in duallin's list closest to the job's company name, or null. */
export function pickCompany(companies, name) {
  const list = (companies ?? []).filter((company) => company?.key && company?.name);
  return list.find((company) => clean(company.name).toLowerCase() === clean(name).toLowerCase()) ?? list.find((company) => sameName(company.name, name)) ?? null;
}

/** A member as the card shows her. */
export function person(user) {
  const uuid = clean(user?.uuid ?? user?.id ?? user?.user_id);
  if (!uuid) return null;
  const name = clean(`${user.first_name ?? ""} ${user.last_name ?? ""}`) || clean(user.name ?? user.full_name);
  return {
    uuid,
    name: name || "חברה ב-duallin",
    first: clean(user.first_name) || name.split(" ")[0] || "",
    headline: clean(user.headline ?? user.current_title ?? user.title),
    recruiter: Boolean(user.is_recruiter || /recruit|גיוס|מגייסת|HR\b|משאבי אנוש/i.test(`${user.role ?? ""} ${user.headline ?? ""}`)),
  };
}

/** A short message she can copy into duallin: polite, in her voice, about this job. */
export const draftMessage = (who, job, company) =>
  `שלום${who.first ? ` ${who.first}` : ""}, ראיתי ב-duallin שאת עובדת ב-${company}. ` +
  `אני מתעניינת במשרת "${job.title}" אצלכם, ואשמח לשמוע ממך קצת על העבודה שם` +
  `${who.recruiter ? ", ואם אפשר להגיש דרכך" : ", ואם יש אפשרות להעביר דרכך קורות חיים"}. תודה רבה!`;

// ---------- Reading, through a duallin tab ----------

/** A tab of duallin to read in: an open one, or a new one in the background (closed afterwards). */
async function withDuallinTab(work) {
  const [open] = await chrome.tabs.query({ url: "https://www.duallin.com/*" });
  if (open && open.status === "complete") return work(open.id);
  const tab = await chrome.tabs.create({ url: `${SITE}/innercircle/requests`, active: false });
  try {
    await new Promise((resolve) => {
      const timer = setTimeout(done, 45_000);
      function done() {
        clearTimeout(timer);
        chrome.tabs.onUpdated.removeListener(update);
        resolve();
      }
      function update(id, change) {
        if (id === tab.id && change.status === "complete") done();
      }
      chrome.tabs.onUpdated.addListener(update);
    });
    const current = await chrome.tabs.get(tab.id).catch(() => null);
    if (!current || !isDuallin(current.url ?? "")) return { state: /netfree|etrog/i.test(current?.url ?? "") ? "filtered" : "login" };
    return await work(tab.id);
  } finally {
    chrome.tabs.remove(tab.id).catch(() => {});
  }
}

const run = async (tabId, path) => (await chrome.scripting.executeScript({ target: { tabId }, func: duallinGet, args: [DUALLIN_API, path] }))[0]?.result ?? { state: "error" };

/**
 * The members who work (or, when none does now, worked) at the company: { state, company, people, past, time }.
 * Stored for a week; `fresh` reads again.
 */
export async function peopleAt(name, { fresh = false } = {}) {
  const key = cacheKey(name);
  const kept = (await chrome.storage.local.get(key))[key];
  if (!fresh && kept && Date.now() - kept.time < KEEP_MS) return kept;
  if (!(await chrome.permissions.contains({ origins: DUALLIN_ORIGINS }))) return { state: "permission" };
  const result = await withDuallinTab(async (tabId) => {
    const found = await run(tabId, `/connections/companies?${new URLSearchParams({ scope: "all", q: name })}`);
    if (found.state !== "ok") return { state: found.state };
    const company = pickCompany(found.data?.companies ?? found.data?.data ?? [], name);
    if (!company) return { state: "ok", company: null, people: [], past: false };
    const past = Number(company.current_count) === 0;
    const query = new URLSearchParams({ page: "1", company: company.key, ...(past ? { company_scope: "any" } : {}) });
    const users = await run(tabId, `/profile?${query}`);
    if (users.state !== "ok") return { state: users.state };
    const list = users.data?.users ?? users.data?.data ?? (Array.isArray(users.data) ? users.data : []);
    return { state: "ok", company: { key: company.key, name: company.name, count: company.current_count ?? null }, people: list.map(person).filter(Boolean), past };
  });
  const value = { ...result, time: Date.now() };
  if (value.state === "ok") await chrome.storage.local.set({ [key]: value });
  return value;
}

// ---------- On the card ----------

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false && child !== ""));
  return node;
}
const link = (href, text) => el("a", { href, target: "_blank", rel: "noreferrer" }, text);

function render(box, job, name, value) {
  const body = box.querySelector(".duallin-people-body");
  if (value.state === "permission") {
    const allow = el("button", { type: "button", className: "quiet" }, "אישור גישה ל-duallin");
    allow.onclick = async () => (await chrome.permissions.request({ origins: DUALLIN_ORIGINS })) && load(box, job, name, true);
    return body.replaceChildren(el("p", { className: "hint" }, "כדי לראות מי עובדת בחברה, התוסף צריך גישה ל-duallin (רק לקריאה). "), allow);
  }
  if (value.state === "login") return body.replaceChildren(el("p", { className: "hint" }, "לא היית מחוברת ל-duallin. ", link(`${SITE}/login`, "לכניסה"), ", ואז לפתוח את התיבה שוב."));
  if (value.state === "filtered") return body.replaceChildren(el("p", { className: "hint" }, "הסינון חסם את duallin."));
  if (value.state !== "ok") return body.replaceChildren(el("p", { className: "hint" }, "לא הצלחתי לקרוא מ-duallin. אפשר לנסות שוב מאוחר יותר."));
  if (!value.company || !value.people.length)
    return body.replaceChildren(el("p", { className: "hint" }, `לא מצאתי ב-duallin חברות שעובדות ב-${name}.`));
  const people = value.people.slice(0, SHOW).map((who) => {
    const copy = el("button", { type: "button", className: "quiet" }, "העתקת הודעה");
    copy.onclick = async () => {
      await navigator.clipboard.writeText(draftMessage(who, job, value.company.name));
      copy.textContent = "הועתקה ✓";
    };
    copy.style.cssText = "padding: 0 .5em; font-size: inherit";
    return el("li", { style: "margin-bottom: .6em" },
      el("div", {},
        el("strong", {}, link(profileUrl(who.uuid), el("bdi", {}, who.name))),
        who.recruiter ? " (מגייסת)" : null,
        who.headline ? el("span", { className: "hint" }, " – ", el("bdi", {}, who.headline)) : null),
      el("div", { className: "hint", style: "display: flex; flex-wrap: wrap; gap: .25em .9em; align-items: center" },
        link(profileUrl(who.uuid), "לפרופיל (שם אפשר להתחבר)"), link(messageUrl(who.uuid), "שליחת הודעה"), copy));
  });
  body.replaceChildren(
    el("p", { className: "hint" }, value.past ? `אף אחת לא עובדת שם עכשיו. עבדו שם בעבר:` : `עובדות עכשיו ב-${value.company.name}:`),
    el("ul", { className: "duallin-people", style: "padding-inline-start: 1.2em; margin: .4em 0" }, ...people),
    el("p", {}, link(companyPeopleUrl(value.company, value.past), `לכל ${value.past ? "מי שעבדה" : "העובדות"} ב-${value.company.name} ב-duallin`)),
    el("p", { className: "hint" }, "התוסף רק פותח את הדפים. ההתחברות וההודעה נשלחות רק כשאת לוחצת באתר."),
  );
}

async function load(box, job, name, fresh = false) {
  box.querySelector(".duallin-people-body").replaceChildren(el("p", { className: "hint" }, "קוראת מ-duallin…"));
  render(box, job, name, await peopleAt(name, { fresh }).catch(() => ({ state: "error" })));
}

/** The box on a job card: closed until she opens it; nothing is read before that. */
export function peopleParts(job) {
  const name = job.facts?.employer || (job.postedBy ? "" : job.company) || "";
  if (!name || name.length < 2) return null;
  const box = el("details", { className: "duallin-people-box" }, el("summary", {}, "ב-duallin: מי עובדת ב-", el("bdi", {}, name), "?"), el("div", { className: "duallin-people-body" }));
  box.addEventListener("toggle", () => box.open && !box.dataset.read && ((box.dataset.read = "1"), load(box, job, name)));
  // Already read this week: say how many in the summary, so it is offered without a click.
  chrome.storage.local.get(cacheKey(name)).then((stored) => {
    const kept = stored[cacheKey(name)];
    if (kept?.state === "ok" && kept.people?.length && Date.now() - kept.time < KEEP_MS)
      box.querySelector("summary").replaceChildren(`ב-duallin: ${kept.people.length}${kept.people.length >= 10 ? "+" : ""} ${kept.past ? "עבדו" : "עובדות"} ב-`, el("bdi", {}, name));
  });
  return box;
}
