// A small bar chart of this week's applications, one bar a day (Sunday to Saturday), for the panel and
// the dashboard. Plain HTML; styles in week-chart.css. Each bar has its number above it and a tooltip.
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

const cvs = (count) => (count === 1 ? "קורות חיים אחד" : `${count} קורות חיים`);

/** days = weekCounts(...) from lib/today.js. */
export function weekChart(days) {
  const max = Math.max(1, ...days.map((day) => day.count));
  const total = days.reduce((sum, day) => sum + day.count, 0);
  const said = days.filter((day) => !day.future).map((day) => `${day.name} ${day.date}: ${day.count}`).join(", ");
  const bars = days.map((day) => {
    const tip = day.future ? `יום ${day.name} ${day.date}` : `יום ${day.name} ${day.date}${day.today ? " (היום)" : ""}: ${cvs(day.count)}`;
    return el("div", { className: "week-day", title: tip },
      el("span", { className: "week-stack" },
        el("span", { className: "week-value" }, day.future || !day.count ? "" : String(day.count)),
        el("span", { className: "week-bar", style: `--h: ${day.future ? 0 : day.count / max}` })),
      el("span", { className: "week-name" }, day.name),
      el("span", { className: "week-date" }, day.date));
  });
  for (const [index, day] of days.entries()) {
    if (day.today) bars[index].dataset.today = "true";
    if (day.future) bars[index].dataset.future = "true";
  }
  return el("figure", { className: "week-chart" },
    el("figcaption", {}, "השבוע: ", el("b", {}, total === 0 ? "עוד לא נשלחו קורות חיים" : cvs(total))),
    el("div", { className: "week-bars", role: "img", ariaLabel: `קורות חיים שנשלחו השבוע לפי יום: ${said}` }, ...bars));
}
