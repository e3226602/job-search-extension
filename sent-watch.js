// After "מילוי הטופס", when the user sends the form herself (her request, 29.12.2026): follows the tab from the panel.
//   - she pressed the form's send button and the site then thanked her -> the job is tracked as applied, with an undo;
//   - she pressed it and it isn't clear what happened (the form left with no thanks, the tab closed, nothing changed),
//     or a thank-you shows though no press was seen -> asks "שלחת?";
//   - errors after the press -> not sent, keeps following.
// Nothing is pressed or filled here. Works while the panel is open. דרושים and AllJobs have their own (drushim-panel.js,
// alljobs-panel.js). The questions sit in #sent-ask, above every view, so they stay when the tab is switched.
import { autofill } from "./lib/autofill.js";
import { statesOf } from "./lib/apply-shared.js";
import { APPLIED_STATUSES, removeTrack, saveJobs, saveTrack } from "./lib/store.js";

const NOTE = "זוהה לבד אחרי ששלחת";
const NOTE_ASKED = "סומן אחרי \"שלחת?\"";
const ROUND_MS = 2000;
const LIMIT_MS = 30 * 60_000;
const RECENT_MS = 2 * 60_000; // a thank-you counts as the answer to a press this long after it
const STUCK_MS = 20_000; // pressed, and the form is still there with no error

const box = document.getElementById("sent-ask");
const watches = new Map(); // tab id -> the watch on it: { tabId, job, pressedAt, stopped }
const entries = new Map(); // job id -> its box on screen

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}
const button = (label, onclick, className = "") => el("button", { type: "button", className, onclick }, label);

/** Runs in every frame of the page: tells the panel when the user herself presses the form's send button. */
function listenForSend() {
  if (window.__myJobsListening) return;
  window.__myJobsListening = true;
  const SEND = /submit|send|apply|שליח|שלח|הגש|להגשה/i;
  const NOT_SEND = /cancel|back|save|draft|clear|reset|delete|remove|upload|attach|linked ?in|indeed|google|facebook|filter|search|ביטול|חזרה|שמיר|ניקוי|טיוטה|מחיק|הסר|העלא|צירוף|צרף|סינון|חיפוש/i;
  const tell = () => chrome.runtime.sendMessage({ type: "form-pressed" }).catch(() => {});
  const isApplication = (form) => Boolean(form?.querySelector?.("[data-my-jobs-send], input[type=file]"));
  document.addEventListener("click", (event) => {
    if (!event.isTrusted) return;
    const pressed = event.composedPath().find((node) => node.matches?.("button, input[type=submit], input[type=image], input[type=button], [role=button]"));
    if (!pressed) return;
    const text = (pressed.tagName === "INPUT" ? pressed.value : pressed.innerText || pressed.getAttribute("aria-label") || "").replace(/\s+/g, " ").trim();
    if (pressed.matches("[data-my-jobs-send]") || (text.length <= 40 && SEND.test(text) && !NOT_SEND.test(text))) tell();
  }, true);
  document.addEventListener("submit", (event) => event.isTrusted && isApplication(event.target) && tell(), true);
}
const listen = (tabId) => chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: listenForSend }).catch(() => {});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (message.type !== "form-pressed") return;
  const watch = watches.get(sender.tab?.id);
  if (watch) watch.pressedAt = Date.now();
});

const trackOf = async (id) => (await chrome.storage.local.get(`track:${id}`))[`track:${id}`];
const isApplied = (track) => Boolean(track && APPLIED_STATUSES.includes(track.status));

function drop(jobId) {
  entries.get(jobId)?.remove();
  entries.delete(jobId);
}

function show(jobId, className, ...children) {
  drop(jobId);
  const entry = el("div", { className: `notice ${className}` }, ...children);
  entries.set(jobId, entry);
  box.append(entry);
}

function changed() {
  chrome.runtime.sendMessage({ type: "badge" }).catch(() => {});
  window.dispatchEvent(new CustomEvent("tracks-changed"));
}

/** Tracks the job as applied, keeping what a saved job's track already holds. */
async function markApplied({ job, stored }, note) {
  const old = await trackOf(job.id);
  if (isApplied(old)) return drop(job.id);
  if (!stored) await saveJobs([job]);
  const gov = job.facts?.gov ?? {};
  await saveTrack(job.id, {
    ...old, status: "applied", time: Date.now(), note: old?.note || note,
    agency: old?.agency || (gov.agency ?? ""), tender: old?.tender || (gov.tender ?? ""), ministry: old?.ministry || (gov.ministry ?? ""),
  });
  const undo = async () => {
    // Not through saveTrack: it keeps the day of applying from the track before.
    if (old) await chrome.storage.local.set({ [`track:${job.id}`]: old });
    else await removeTrack(job.id);
    drop(job.id);
    changed();
  };
  show(job.id, "sent", el("span", {}, "המשרה ", el("bdi", {}, job.title), " סומנה כמשרה שהגשת אליה."), el("div", { className: "row" }, button("אישור", () => drop(job.id)), button("לא שלחתי", undo, "quiet")));
  changed();
}

function ask(found, why) {
  const { job } = found;
  show(job.id, "ask",
    el("b", {}, "שלחת? "), el("bdi", {}, job.title), job.company ? " · " : "", el("bdi", {}, job.company ?? ""), el("div", {}, why),
    el("div", { className: "row" },
      button("כן, שלחתי", async () => {
        stopFor(job.id);
        await markApplied(found, NOTE_ASKED);
      }, "primary"),
      button("לא", () => drop(job.id), "quiet")));
}

function stopFor(jobId) {
  for (const [tabId, watch] of watches) if (watch.job.id === jobId) {
    watch.stopped = true;
    watches.delete(tabId);
  }
}

/**
 * Follows a filled form until it is clear whether it was sent. `found`: { job, stored } as the panel read it;
 * `details`: what went into the form; `askNow`: the extension pressed the button and couldn't tell (a reason to show).
 */
export async function watchSent({ tabId, found, details, askNow = "" }) {
  const { job } = found;
  const earlier = watches.get(tabId);
  if (earlier) earlier.stopped = true;
  watches.delete(tabId);
  if (!job || isApplied(await trackOf(job.id))) return;
  drop(job.id);
  const watch = { tabId, job, pressedAt: askNow ? Date.now() : 0, stopped: false };
  watches.set(tabId, watch);
  await listen(tabId);
  const before = (await statesOf(tabId)).filter(({ result }) => result);
  const baseOf = (frame) => before.find((old) => old.frameId === frame.frameId && old.result.url === frame.result.url)?.result;
  let asked = Boolean(askNow);
  if (askNow) ask(found, askNow);
  const askOnce = (why) => {
    if (!asked) ask(found, why);
    asked = true;
  };
  const end = Date.now() + LIMIT_MS;
  let gone = 0;
  try {
    while (Date.now() < end) {
      await new Promise((resolve) => setTimeout(resolve, ROUND_MS));
      if (watch.stopped) return;
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (!tab) return watch.pressedAt ? askOnce("הלשונית נסגרה אחרי הלחיצה על השליחה.") : undefined;
      if (tab.status !== "complete") continue;
      if (isApplied(await trackOf(job.id))) return drop(job.id);
      await listen(tabId); // a page the form moved on to
      const now = (await statesOf(tabId)).filter(({ result }) => result);
      if (watch.stopped) return;
      const since = watch.pressedAt ? Date.now() - watch.pressedAt : Infinity;
      const formThere = now.some(({ result }) => result.sendThere);
      const thanked = now.some((frame) => !(formThere && !baseOf(frame)) && frame.result.thanks > (baseOf(frame)?.thanks ?? 0));
      if (thanked && since < RECENT_MS) return await markApplied(found, NOTE);
      if (formThere) {
        gone = 0;
        if (!watch.pressedAt || since < 3000) continue;
        const refused = now.some((frame) => frame.result.sendThere && (frame.result.invalid > 0 || frame.result.errors.some((line) => !baseOf(frame)?.errors.includes(line))));
        if (refused) watch.pressedAt = 0;
        else if (since > STUCK_MS) askOnce("הכפתור נלחץ, אבל הטופס עדיין בדף ולא הופיעה הודעת תודה.");
        continue;
      }
      // The button marked by the filling is gone: the form was sent, or only redrawn, or went on to its next step.
      const forms = await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: autofill, args: [details, null, false] }).catch(() => []);
      gone = forms.some(({ result }) => result?.score > 0 && result.files) ? 0 : gone + 1;
      if (gone < 3) continue;
      if (thanked) askOnce("בדף מופיעה הודעת תודה.");
      else if (watch.pressedAt) askOnce("הטופס כבר לא בדף, אבל לא הופיעה הודעה שהמועמדות התקבלה.");
    }
  } finally {
    if (watches.get(tabId) === watch) watches.delete(tabId);
  }
}

// Marked in another way meanwhile ("הגשתי" on the card): the question goes.
chrome.storage.onChanged.addListener((changes) => {
  for (const [jobId, entry] of entries) if (entry.classList.contains("ask") && isApplied(changes[`track:${jobId}`]?.newValue)) drop(jobId);
});
