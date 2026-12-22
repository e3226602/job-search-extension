// More filters above the cards (her request, 16.12.2026): by publication date (today / 3 days / a week /
// two weeks) and by fit to the requirements (a slider: "from 90 and up", the number on the card's ring). Both are kept in localStorage, so they stay after the
// panel closes. Kept out of panel.js, which other sessions edit; panel.js calls cardFilter and renderCardFilters.
// The date is the card's earliest date in any place it was published (cardTime in lib/order.js), like the order.
import { cardTime } from "./lib/order.js";

const DAYS_KEY = "deckDays";
const SCORE_KEY = "deckMinScore";
const MAYBE_KEY = "deckShowMaybe";
const DAY_CHOICES = [
  [0, "כל התאריכים"],
  [1, "היום"],
  [3, "3 ימים אחרונים"],
  [7, "שבוע אחרון"],
  [14, "שבועיים אחרונים"],
];

const days = () => {
  const value = Number(localStorage.getItem(DAYS_KEY));
  return DAY_CHOICES.some(([choice]) => choice === value) ? value : 0;
};
const minScore = () => Math.min(100, Math.max(0, Number(localStorage.getItem(SCORE_KEY)) || 0));

/** Midnight that opens the period: "היום" = since this midnight, "3 ימים" = today and the two days before. */
function periodStart(count) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - (count - 1));
  return start.getTime();
}

/** The cards [{ job, result, group }] that pass the date and fit filters. A card with no date passes only "כל התאריכים";
 * a card whose fit can't be told ("?" on the ring) passes only "כל אחוזי ההתאמה". */
export function cardFilter(list) {
  const count = days();
  const score = minScore();
  if (!count && !score) return list;
  const since = count ? periodStart(count) : 0;
  return list.filter(({ result, group }) => (result.fit ?? 0) >= score && (!count || cardTime(group) >= since));
}

/** Whether the "שווה הצצה" deck shows (her request, 16.12): off by default, only "התאמות" are gone through. */
export const maybeShown = () => localStorage.getItem(MAYBE_KEY) === "1";

/** Whether a filter is on, for the empty-deck message. */
export const filtersOn = () => Boolean(days() || minScore());

/** Draws the folded "סינון לפי תאריך והתאמה" box once; `changed` redraws the cards. */
export function renderCardFilters(changed) {
  if (document.getElementById("card-filters")) return updateSummary();
  const anchor = document.getElementById("deck-search");
  if (!anchor) return;

  const box = document.createElement("details");
  box.id = "card-filters";
  box.open = localStorage.getItem("deckFiltersOpen") === "1";
  box.ontoggle = () => localStorage.setItem("deckFiltersOpen", box.open ? "1" : "0");
  const summary = document.createElement("summary");

  const dateLabel = document.createElement("label");
  dateLabel.textContent = "תאריך פרסום";
  const date = document.createElement("select");
  date.id = "card-days";
  for (const [value, text] of DAY_CHOICES) date.append(new Option(text, String(value), false, value === days()));
  date.onchange = () => {
    localStorage.setItem(DAYS_KEY, date.value);
    changed();
  };
  dateLabel.htmlFor = date.id;

  const scoreLabel = document.createElement("label");
  scoreLabel.htmlFor = "card-score";
  const slider = document.createElement("input");
  Object.assign(slider, { type: "range", id: "card-score", min: "0", max: "100", step: "5", value: String(minScore()) });
  slider.setAttribute("aria-label", "אחוז התאמה מינימלי");
  const value = document.createElement("output");
  value.htmlFor = slider.id;
  const showValue = () => {
    value.textContent = Number(slider.value) ? `${slider.value}% ומעלה` : "כל אחוזי ההתאמה";
  };
  scoreLabel.append("התאמה: ", value);
  // While dragging only the number moves; the cards follow when the slider is let go (or by keyboard).
  slider.oninput = showValue;
  slider.onchange = () => {
    localStorage.setItem(SCORE_KEY, slider.value);
    changed();
  };
  showValue();

  const maybeLabel = document.createElement("label");
  maybeLabel.className = "filter-row";
  const maybe = document.createElement("input");
  Object.assign(maybe, { type: "checkbox", id: "card-maybe", checked: maybeShown() });
  maybe.onchange = () => {
    localStorage.setItem(MAYBE_KEY, maybe.checked ? "1" : "0");
    changed();
  };
  maybeLabel.append(maybe, " להציג גם \"שווה הצצה\" (משרות מעט מתחת לאחוז ההתאמה המינימלי)");

  const clear = document.createElement("button");
  clear.type = "button";
  clear.className = "quiet";
  clear.textContent = "ניקוי הסינון";
  clear.onclick = () => {
    localStorage.removeItem(DAYS_KEY);
    localStorage.removeItem(SCORE_KEY);
    date.value = "0";
    slider.value = "0";
    showValue();
    changed();
  };

  const dateRow = document.createElement("div");
  dateRow.className = "filter-row";
  dateRow.append(dateLabel, date);
  const scoreRow = document.createElement("div");
  scoreRow.className = "filter-row";
  scoreRow.append(scoreLabel, slider);
  box.append(summary, dateRow, scoreRow, maybeLabel, clear);
  anchor.after(box);
  updateSummary();
}

/** The box's title says what is on, so a folded box doesn't hide a filter. */
function updateSummary() {
  const summary = document.querySelector("#card-filters summary");
  if (!summary) return;
  const parts = [];
  if (days()) parts.push(DAY_CHOICES.find(([choice]) => choice === days())[1]);
  if (minScore()) parts.push(`התאמה ${minScore()}% ומעלה`);
  if (maybeShown()) parts.push("כולל שווה הצצה");
  summary.textContent = parts.length ? `סינון: ${parts.join(" · ")}` : "סינון לפי תאריך והתאמה";
  summary.classList.toggle("on", parts.length > 0);
}
