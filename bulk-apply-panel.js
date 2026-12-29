// "שליחה לכל המשרות המתאימות" (her request, 29.12.2026): a button under the "today" line. A click lists the saved
// jobs that match and that the extension can send to; she unticks what she doesn't want, and a second click sends.
// The sending itself runs in background.js (bulkApply in lib/auto-apply.js), so it goes on with the panel closed.
import { BULK_KEY, BULK_STOP_KEY, bulkPlan } from "./lib/auto-apply.js";

const box = document.getElementById("bulk-apply");
const STALE_MS = 4 * 60_000; // no step for this long: Chrome was closed, or the extension reloaded, in the middle

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.filter((child) => child !== null && child !== undefined && child !== ""));
  return node;
}

const button = (text, onclick, className = "") => el("button", { type: "button", className, onclick }, text);
const jobs = (count) => (count === 1 ? "משרה אחת" : `${count} משרות`);
const nameOf = (job) => [el("b", {}, el("bdi", {}, job.title)), ...(job.company ? [" (", el("bdi", {}, job.company), ")"] : [])];

let listOpen = false;
let staleTimer = null;

const progressNow = async () => (await chrome.storage.local.get(BULK_KEY))[BULK_KEY] ?? null;
const isRunning = (progress) => Boolean(progress?.running && Date.now() - progress.at < STALE_MS);

function summary({ sent, robot, other, running, stopped }) {
  const parts = [`נשלחו ${sent}`, robot && `${robot} מחכות שתסמני "אני לא רובוט"`, other && `${other} לא נשלחו`].filter(Boolean).join(", ");
  return `${running || stopped ? "השליחה נעצרה באמצע. " : "השליחה הסתיימה. "}${parts}.${robot || other ? " הפירוט ברשימות שמתחת לשורת \"היום\" ובהגדרות." : ""}`;
}

function drawStart(progress, note = "") {
  listOpen = false;
  box.replaceChildren(
    ...(note || progress ? [el("p", { className: "hint", role: "status" }, note || summary(progress))] : []),
    button("שליחה לכל המשרות המתאימות", showList),
  );
}

function drawRunning({ done, total, sent, robot, title }) {
  listOpen = false;
  const stop = button("עצירה", async () => {
    stop.disabled = true;
    stop.textContent = "נעצר אחרי המשרה הנוכחית";
    await chrome.storage.local.set({ [BULK_STOP_KEY]: true });
  });
  box.replaceChildren(
    el("p", { role: "status" }, `שולח: ${Math.min(done + 1, total)} מתוך ${total}. נשלחו ${sent}${robot ? `, מחכות לסימון ${robot}` : ""}.`),
    ...(title ? [el("p", { className: "hint", dir: "auto" }, title)] : []),
    stop,
  );
}

async function showList() {
  listOpen = true;
  box.replaceChildren(el("p", { role: "status" }, "בודק אילו משרות מתאימות…"));
  // Lets the line above appear before the check, which holds the panel for a moment.
  await new Promise((resolve) => setTimeout(resolve, 50));
  let plan;
  try {
    plan = await bulkPlan();
  } catch (error) {
    console.error(error);
    return drawStart(null, `הבדיקה נכשלה: ${error.message}`);
  }
  const { send, byHand, minScore, missing } = plan;
  if (missing) return drawStart(null, "כדי לשלוח צריך שם ואימייל ב\"פרטים להגשה\" וקורות חיים בהגדרות.");
  if (!send.length && !byHand.length) return drawStart(null, `אין כרגע משרות עם התאמה של ${minScore}% ומעלה שעוד לא טופלו.`);

  const boxes = new Map(send.map(({ job }) => [job.id, el("input", { type: "checkbox", checked: true })]));
  const chosen = () => send.filter(({ job }) => boxes.get(job.id).checked).map(({ job }) => job.id);
  const go = button("", async () => {
    const ids = chosen();
    go.disabled = true;
    listOpen = false;
    drawRunning({ done: 0, total: ids.length, sent: 0, robot: 0, title: "" });
    await chrome.runtime.sendMessage({ type: "bulk-apply", ids }).catch(() => {});
  }, "primary");
  const count = () => {
    const { length } = chosen();
    go.textContent = length ? `לשלוח ל${length === 1 ? "משרה אחת" : `-${length} משרות`}` : "לא נבחרו משרות";
    go.disabled = !length;
  };
  for (const input of boxes.values()) input.addEventListener("change", count);
  count();

  box.replaceChildren(
    ...(send.length ? [
      el("p", {}, `${jobs(send.length)} שהתוסף יכול לשלוח. אפשר להוריד סימון ממה שלא רוצים:`),
      el("ul", { className: "plain" }, ...send.map(({ job, score, robot }) => el("li", {},
        el("label", {}, boxes.get(job.id), el("span", {}, ...nameOf(job),
          el("span", { className: "hint" }, ` ${score}%${robot ? ". הטופס יתמלא ויחכה שתסמני \"אני לא רובוט\"" : ""}`)))))),
    ] : [el("p", {}, "אין כרגע משרות מתאימות באתרים שהתוסף יודע לשלוח בהם.")]),
    el("div", { className: "bulk-actions" }, send.length ? go : "", button(send.length ? "ביטול" : "סגירה", () => drawStart(null))),
    ...(byHand.length ? [el("details", { open: !send.length },
      el("summary", {}, `עוד ${jobs(byHand.length)} באתרים שהתוסף לא שולח בהם לבד`),
      el("ul", { className: "plain" }, ...byHand.map(({ job, score }) => el("li", {},
        ...nameOf(job), el("span", { className: "hint" }, ` ${score}% `),
        button("פתיחת המשרה", () => chrome.tabs.create({ url: job.applyUrl || job.url }))))))] : []),
  );
}

async function draw() {
  clearTimeout(staleTimer);
  const progress = await progressNow();
  if (isRunning(progress)) {
    drawRunning(progress);
    staleTimer = setTimeout(draw, STALE_MS);
  } else if (!listOpen) drawStart(progress);
}

chrome.storage.onChanged.addListener((changes) => {
  if (changes[BULK_KEY]) draw();
});
draw();
