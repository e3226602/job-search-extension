// The row of source tabs above the cards: הכל · אתרי חברות · קהילה · חברות כח אדם · אתרי דרושים, each with
// its count (her plan, 16.12.2026). The chosen tab is kept in localStorage. Kept out of panel.js, which other
// sessions edit; panel.js calls currentTab, renderSourceTabs and sourceParts. The kinds are in lib/order.js.
import { SOURCE_TABS, inTab, sourceLabel, sourceNote } from "./lib/order.js";

const KEY = "sourceTab";
export const currentTab = () => (SOURCE_TABS.some(([name]) => name === localStorage.getItem(KEY)) ? localStorage.getItem(KEY) : "all");

/** Draws the tabs for a deck's cards (already filtered by the company search); `changed` redraws the cards. */
export function renderSourceTabs(cards, changed) {
  const row = document.getElementById("source-tabs");
  if (!row) return;
  const tab = currentTab();
  row.replaceChildren(...SOURCE_TABS.map(([name, label]) => {
    const count = inTab(cards, name).length;
    const button = document.createElement("button");
    button.type = "button";
    button.textContent = `${label} (${count})`;
    button.setAttribute("aria-pressed", String(name === tab));
    button.onclick = () => {
      localStorage.setItem(KEY, name);
      changed();
    };
    return button;
  }));
}

/**
 * The card's source line, and a note: an agency's ad that is not on its site, or postings joined as one tender
 * by alike requirements, without a tender number (lib/same-job.js).
 */
export function sourceParts(group) {
  const agencies = [...new Set(group.members.map((job) => job.facts?.gov?.agency || job.postedBy || job.company).filter(Boolean))];
  const note = group.byRequirements ? `כנראה אותו מכרז (דרישות זהות), פורסם על ידי: ${agencies.join(", ")}` : sourceNote(group);
  const chip = Object.assign(document.createElement("span"), { className: "chip source", textContent: sourceLabel(group) });
  return [chip, note ? Object.assign(document.createElement("p"), { className: "notice", textContent: note }) : null];
}
