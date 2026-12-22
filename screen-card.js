// The card's "בעיני מגייס" box: the recruiter's screening of the job (lib/recruiter.js), in evaluate()'s
// result.screen (after the AI's check when there is one): one of five answers, the fit to the requirements, why,
// what to do, and how the number was made. Kept apart from panel.js, which other work edits.
import { rowsInWords } from "./lib/recruiter.js";

// [tone, the answer in the box, the short answer beside the title]
const VERDICTS = {
  yes: ["good", "מתאימה, להגיש כמו שזה", "מתאימה"],
  rewrite: ["mid", "טובה, להתאים קודם את קורות החיים", "להתאים קודם"],
  low: ["low", "סיכוי נמוך", "סיכוי נמוך"],
  no: ["low", "לא מתאימה", "לא מתאימה"],
  unknown: ["mid", "לא ידוע, צריך לקרוא את המודעה", "לא ידוע"],
};

function el(tag, props = {}, ...children) {
  // `dataset` can't be assigned whole (it has only a getter): its keys are copied into the element's.
  const { dataset, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  Object.assign(node.dataset, dataset);
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false && child !== ""));
  return node;
}

/** The fit as words: "התאמה לדרישות: 75%". It is a fit, not a chance of being called (her point, 16.12). */
export const fitWords = (screen) => (screen.fit === null ? "אין מספיק דרישות לחישוב אחוז" : `התאמה לדרישות: ${screen.fit}%`);

/** The box for one job's result, or null when there is no screening (no resume). */
export function screenBlock(result) {
  const screen = result?.screen;
  if (!screen) return null;
  const [tone, words] = VERDICTS[screen.verdict] ?? VERDICTS.unknown;
  // A "no" names its deciding reasons first; the other reasons after them.
  const why = [...screen.knock, ...screen.reasons];
  const tipsTitle = { rewrite: "מה לשנות בקורות החיים", yes: "כדי לחזק את ההגשה", unknown: "כדאי לבדוק" }[screen.verdict] ?? "אם בכל זאת מגישים";
  const rows = screen.fit === null ? [] : rowsInWords(screen);
  return el("div", { className: "screen", dataset: { tone } },
    el("div", { className: "screen-head" },
      el("b", {}, `בעיני מגייס: ${words}`),
      el("span", { className: "screen-chance", title: "החלק של דרישות החובה שבמודעה שקורות החיים עונים עליהן, לפי משקל. לא הסיכוי שיחזרו אלייך." }, fitWords(screen))),
    why.length ? el("ul", { className: "screen-why" }, ...why.slice(0, 6).map((text) => el("li", { dir: "auto" }, text))) : el("p", { className: "hint" }, "כל דרישות החובה שזוהו מופיעות בקורות החיים."),
    screen.tips.length ? [el("h3", { className: "sub" }, tipsTitle), el("ul", {}, ...screen.tips.map((text) => el("li", { dir: "auto" }, text)))] : null,
    rows.length ? el("details", { className: "screen-rows" },
      el("summary", {}, "איך חושב האחוז"),
      el("p", { className: "hint" }, "כל דרישת חובה שוקלת לפי סוגה: שפת תכנות 3, framework או פלטפורמה 2.5, תחום 2, כלי 1, שיטת עבודה או שפה מדוברת 0.5. יש = מלא, דומה = 60% (40% כשזה עיקר המשרה), חסר = 0. מיקום, היברידיות ורשימת החרדיות לא נכנסים לאחוז, רק לסדר הכרטיסים."),
      // Two columns, the requirement in its own direction, so "C#" and ".NET" don't turn around beside Hebrew.
      el("div", { className: "screen-table" }, ...rows.flatMap(({ label, note, points, status }) => [
        el("span", { dataset: { status } }, el("bdi", { dir: /[א-ת]/.test(label) ? "rtl" : "ltr" }, label), note ? ` (${note})` : ""),
        el("span", { className: "pts", dataset: { status } }, points)]))) : null);
}

/** The short answer beside the job's title, in place of the old score's words: "מגייס: מתאימה". */
export function screenTag(result) {
  const screen = result?.screen;
  if (!screen) return null;
  const [tone, , short] = VERDICTS[screen.verdict] ?? VERDICTS.unknown;
  return el("span", { className: "verdict", dataset: { tone }, title: "בעיני מגייס: הפירוט בהמשך הכרטיס" }, `מגייס: ${short}`);
}

/** The ring's tone and text for a result: the fit, or "?" when there is too little to judge. */
export function ringOf(result) {
  const fit = result?.screen ? result.screen.fit : result?.score;
  const tone = fit === null || fit === undefined ? "mid" : fit >= 70 ? "good" : fit >= 50 ? "mid" : "low";
  return { value: fit ?? 0, text: fit === null || fit === undefined ? "?" : String(fit), tone };
}
