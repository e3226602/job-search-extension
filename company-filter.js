// Companies in the job cards (her request, 15.12.2026): a box above the cards that shows only the jobs
// of one company, and a "הסתרת" button on each card that hides every job of a company, from every
// source (its own site, the boards, an agency's posting). The hidden names are `settings.hiddenCompanies`;
// lib/matcher.js hides their jobs (so the badge and the new-job notice skip them too), and the settings
// screen lists them, each with a button that brings it back. Kept apart from panel.js, which several
// sessions edit; panel.js calls deckFilter, hideParts and renderHiddenCompanies.

import { sameName } from "./lib/company-names.js";
import { getSettings, saveSettings } from "./lib/store.js";

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== false && child !== ""));
  return node;
}
const button = (label, onclick, className = "quiet") => el("button", { type: "button", className, onclick }, label);

/** Every name a job goes by: the company, the employer behind a board, who posted it, the staffing agency. */
export const companyNames = (job) =>
  [job.company, job.facts?.employer, job.postedBy, job.facts?.gov?.agency].filter(Boolean);

/** Whether a card's job, in any of the places it was published, is of the company she typed. */
function groupMatches(group, query) {
  const text = query.trim().toLowerCase();
  if (!text) return true;
  // Also the same company in the other language ("אמדוקס" / "Amdocs").
  const names = group.members.flatMap(companyNames);
  if (names.some((name) => sameName(query.trim(), name))) return true;
  const all = names.join(" ").toLowerCase();
  return text.split(/\s+/).every((word) => all.includes(word));
}

/** The cards of a deck whose company fits the search box. */
export const deckFilter = (list, query) => (query.trim() ? list.filter(({ group }) => groupMatches(group, query)) : list);

async function setHidden(change) {
  const settings = await getSettings();
  await saveSettings({ ...settings, hiddenCompanies: change(settings.hiddenCompanies ?? []) });
}
const hide = (name) => setHidden((list) => (list.some((other) => sameName(other, name)) ? list : [...list, name]));
const unhide = (name) => setHidden((list) => list.filter((other) => other !== name));

/** After a change: the panel reads the settings again, and the icon's count follows. */
async function changed(refresh) {
  await refresh();
  chrome.runtime.sendMessage({ type: "badge" });
}

/** The names a card offers to hide: the company, and apart the agency or whoever posted it. */
function namesToHide(job) {
  const names = [];
  for (const name of [job.facts?.employer || job.company, job.postedBy, job.facts?.gov?.agency]) {
    if (name && !names.some((other) => other === name || sameName(other, name))) names.push(name);
  }
  return names;
}

/** "הסתרת X" under the card's buttons; after hiding, a line above the cards with "ביטול". */
export function hideParts(job, refresh) {
  const names = namesToHide(job);
  if (!names.length) return null;
  const status = document.getElementById("hide-status");
  const hideOne = async (name) => {
    await hide(name);
    status.replaceChildren(
      el("span", {}, `המשרות של `, el("bdi", {}, name), ` הוסתרו. אפשר להחזיר אותן בהגדרות, בחלק "חברות". `),
      button("ביטול", async () => {
        await unhide(name);
        status.replaceChildren();
        await changed(refresh);
      }));
    status.hidden = false;
    await changed(refresh);
  };
  return el("p", { className: "hide-company" },
    ...names.flatMap((name, index) => [
      index ? " · " : "",
      button(index ? `הסתרת ${name} (פרסמה)` : `הסתרת כל המשרות של ${name}`, () => hideOne(name)),
    ]));
}

/** The settings' list of hidden companies, each with a button that brings its jobs back. */
export async function renderHiddenCompanies(refresh) {
  const box = document.getElementById("hidden-companies");
  if (!box) return;
  const hidden = (await getSettings()).hiddenCompanies ?? [];
  box.replaceChildren(
    el("h3", {}, `חברות שהוסתרו מהתוצאות (${hidden.length})`),
    hidden.length
      ? el("ul", { className: "plain" },
        ...hidden.map((name) => el("li", { className: "row spread" },
          el("bdi", {}, name),
          button("החזרה", async () => {
            await unhide(name);
            await changed(refresh);
            await renderHiddenCompanies(refresh);
          }))))
      : el("p", { className: "hint" }, "אין. מסתירים חברה בכפתור \"הסתרת כל המשרות של...\" שבתחתית כרטיס המשרה."));
}
