// "הניסיון שלך לפי קורות החיים", under the resumes in the settings (her idea, 22.12.2026; a form, not a chat): the
// years a recruiter will count per language/framework/platform, a "בפועל" number to correct each (settings.skillActual,
// which the fit then uses, lib/recruiter.js depthOf), and questions made by rules about what the resume leaves out
// (lib/experience.js). The answers stay on this computer (`experienceAnswers`). From an answer, and only on a click,
// Chrome's built-in model (Gemini Nano, local) can suggest a resume line to copy; nothing is written into any file.
// Kept out of panel.js, which other sessions edit; the panel refreshes on "experience-changed".
import { getResumes, getSettings, saveSettings } from "./lib/store.js";
import { experienceQuestions, experienceRows, linePrompt } from "./lib/experience.js";
import { yearsInWords } from "./lib/depth.js";
import { removedSkills } from "./lib/skills.js";

const ANSWERS = "experienceAnswers"; // { [question id]: { text, at, line?: { en, he } } }
const LANGUAGES = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
const TO_ENGLISH = { sourceLanguage: "he", targetLanguage: "en" };
const TO_HEBREW = { sourceLanguage: "en", targetLanguage: "he" };

const box = document.getElementById("experience");

function el(tag, props = {}, ...children) {
  const { dataset, ...rest } = props;
  const node = Object.assign(document.createElement(tag), rest);
  if (dataset) Object.assign(node.dataset, dataset);
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false && child !== ""));
  return node;
}
const bdi = (text) => el("bdi", { dir: /[א-ת]/.test(text) ? "rtl" : "ltr" }, text);

const readAnswers = async () => (await chrome.storage.local.get(ANSWERS))[ANSWERS] ?? {};
async function saveAnswer(id, change) {
  const answers = await readAnswers();
  const next = { ...answers[id], ...change, at: Date.now() };
  if (!next.text?.trim() && !next.line) delete answers[id];
  else answers[id] = next;
  await chrome.storage.local.set({ [ANSWERS]: answers });
}

let written = null; // the years this box saved last, so its own save doesn't redraw it
async function saveActual(skill, value) {
  const settings = await getSettings();
  const actual = { ...settings.skillActual };
  if (value === null) delete actual[skill];
  else actual[skill] = value;
  written = JSON.stringify(actual);
  await saveSettings({ ...settings, skillActual: actual });
  window.dispatchEvent(new Event("experience-changed")); // the panel scores again with the new years
}

// ---------- The table ----------

function resumeCell(row) {
  if (row.years) return el("span", { title: `בעבודות: ${row.where.join(" · ")}` }, yearsInWords(row.years));
  return el("span", { className: "exp-thin" }, row.basic ? "מסומן כבסיסי" : "רק ברשימת הכישורים");
}

function actualCell(row) {
  const input = el("input", { type: "number", min: 0, max: 50, step: 0.5, className: "exp-actual", value: row.actual ?? "",
    placeholder: "—", ariaLabel: `${row.skill}: שנים בפועל` });
  // Enter would send the whole settings form, with the panel's older copy of these years.
  // (A block: an on-handler that returns false blocks the key.)
  input.onkeydown = (event) => {
    if (event.key === "Enter") event.preventDefault(), input.blur();
  };
  const warn = el("small", { className: "exp-warn" });
  const showWarn = (value) => {
    warn.textContent = value !== null && value > row.years + 0.5 ? `מגייס יראה רק ${row.years ? yearsInWords(row.years) : "שם ברשימה"}` : "";
  };
  showWarn(row.actual);
  input.onchange = async () => {
    const value = input.value === "" ? null : Math.max(0, Math.min(50, Number(input.value)));
    if (value !== null && Number.isNaN(value)) return;
    showWarn(value);
    await saveActual(row.skill, value);
    status(value === null ? `${row.skill}: חזר למה שבקורות החיים.` : `${row.skill}: נשמר. אחוז ההתאמה יחושב לפי ${value} שנים.`);
  };
  return el("span", { className: "exp-actual-cell" }, input, warn);
}

function table(rows) {
  return el("div", { className: "exp-table", role: "table" },
    el("span", { className: "exp-head", role: "columnheader" }, "כלי"),
    el("span", { className: "exp-head", role: "columnheader" }, "לפי קורות החיים"),
    el("span", { className: "exp-head", role: "columnheader" }, "בפועל (שנים)"),
    ...rows.flatMap((row) => [el("span", { role: "cell" }, bdi(row.skill)), el("span", { role: "cell" }, resumeCell(row)), el("span", { role: "cell" }, actualCell(row))]));
}

// ---------- The questions ----------

let modelReady = null; // a promise of "available" or another state, asked once per open panel
const modelState = () => (modelReady ??= "LanguageModel" in self ? LanguageModel.availability(LANGUAGES).catch(() => "unavailable") : Promise.resolve("unavailable"));
const translatorState = async (pair) => ("Translator" in self ? Translator.availability(pair).catch(() => "unavailable") : "unavailable");

/** One resume line from one answer, by the local model; never downloads anything. { en, he } or null (the answer says no). */
async function draftLine(question, answer) {
  if ((await modelState()) !== "available") throw new Error("מודל ה-AI של Chrome עוד לא מוכן במחשב הזה. אפשר להפעיל אותו מ\"הסבר AI\" בכרטיס של משרה.");
  let [q, a] = [question, answer];
  if (/[א-ת]/.test(answer)) {
    if ((await translatorState(TO_ENGLISH)) !== "available") throw new Error("התרגום מעברית של Chrome עוד לא מוכן. אפשר לכתוב את התשובה באנגלית.");
    const toEnglish = await Translator.create(TO_ENGLISH);
    try { [q, a] = [await toEnglish.translate(question), await toEnglish.translate(answer)]; } finally { toEnglish.destroy?.(); }
  }
  const session = await LanguageModel.create(LANGUAGES);
  let en;
  try { en = (await session.prompt(linePrompt(q, a))).trim().replace(/^["'*\-•\s]+|["'\s]+$/g, ""); } finally { session.destroy(); }
  if (!en || /^NONE\b/i.test(en)) return null;
  let he = null;
  if ((await translatorState(TO_HEBREW)) === "available") {
    const toHebrew = await Translator.create(TO_HEBREW);
    try { he = await toHebrew.translate(en); } finally { toHebrew.destroy?.(); }
  }
  return { en, he };
}

function lineBox(line) {
  if (!line) return null;
  const copy = (text) => el("button", { type: "button", className: "quiet", onclick: async (event) => {
    await navigator.clipboard.writeText(text);
    event.target.textContent = "הועתק";
  } }, "העתקה");
  return el("div", { className: "exp-line" },
    el("p", { className: "hint" }, "שורה מוצעת, רק ממה שכתבת. לבדוק לפני שמכניסים לקורות החיים:"),
    el("p", { dir: "ltr" }, line.en, " ", copy(line.en)),
    line.he ? el("p", { dir: "rtl" }, line.he, " ", copy(line.he)) : null);
}

function questionItem(question, saved, aiState) {
  const answer = el("textarea", { rows: 2, dir: "auto", value: saved?.text ?? "", ariaLabel: "תשובה", placeholder: "התשובה שלך (נשמרת במחשב הזה בלבד)" });
  const lineSlot = el("div", {}, lineBox(saved?.line));
  const note = el("small", { className: "hint", role: "status" });
  answer.onchange = async () => {
    await saveAnswer(question.id, { text: answer.value.trim() });
    note.textContent = "נשמר.";
    draft.hidden = !answer.value.trim() || aiState !== "available";
  };
  const draft = el("button", { type: "button", className: "quiet", hidden: !saved?.text || aiState !== "available" }, "הצעת שורה לקורות החיים (AI מקומי)");
  draft.onclick = async () => {
    draft.disabled = true;
    note.textContent = "כותב…";
    try {
      const line = await draftLine(question.text, answer.value.trim());
      await saveAnswer(question.id, { text: answer.value.trim(), line });
      lineSlot.replaceChildren(lineBox(line) ?? "");
      note.textContent = line ? "" : "לפי התשובה לא עבדת בזה, ולכן אין שורה להציע.";
    } catch (error) {
      note.textContent = /[א-ת]/.test(error?.message ?? "") ? error.message : `הניסוח נכשל: ${error?.name ?? ""} ${error?.message ?? error}`;
    } finally {
      draft.disabled = false;
    }
  };
  return el("li", { className: saved?.text ? "exp-q answered" : "exp-q" },
    el("p", { dir: "rtl" }, question.text), answer, el("div", { className: "row" }, draft, note), lineSlot);
}

// ---------- The box ----------

let statusLine = null;
const status = (text) => statusLine && (statusLine.textContent = text);

/** Draws the box; `fresh`: resumes were just loaded, so a box with open questions opens by itself. */
async function render(fresh = false) {
  if (!box) return;
  const [resumes, settings, answers] = await Promise.all([getResumes(), getSettings(), readAnswers()]);
  const removed = removedSkills(settings);
  const rows = experienceRows(resumes, settings.skillActual, removed);
  const questions = experienceQuestions(resumes, removed);
  box.hidden = !resumes.length;
  const open = questions.filter(({ id }) => !answers[id]?.text);
  const summary = el("summary", {}, "הניסיון שלך לפי קורות החיים",
    open.length ? el("span", { className: "exp-count" }, ` · ${open.length === 1 ? "שאלה אחת פתוחה" : `${open.length} שאלות פתוחות`}`) : null);
  statusLine = el("p", { className: "hint", role: "status" });
  if (!rows.length) {
    box.replaceChildren(summary, el("p", { className: "hint" }, "בקורות החיים לא נמצאו עבודות עם שנים (למשל \"2021–2023\"), ולכן אין ממה לחשב כמה שנים יש בכל כלי."));
    return;
  }
  const aiState = await modelState();
  box.replaceChildren(summary,
    el("p", { className: "hint" }, "מגייס סופר שנים בכל שפה או פלטפורמה לפי העבודות עם התאריכים שבהן היא כתובה, לא לפי רשימת הכישורים. אם בפועל יש יותר, אפשר לכתוב כמה ב\"בפועל\": אחוז ההתאמה יחושב לפי זה, ובכרטיס תופיע אזהרה כשקורות החיים מראים פחות ממה שהמשרה מבקשת. ריק = לפי קורות החיים."),
    table(rows),
    statusLine,
    questions.length ? el("h3", {}, "מה חסר בקורות החיים") : null,
    questions.length ? el("p", { className: "hint" }, aiState === "available"
      ? "התשובות נשמרות רק במחשב הזה. מתשובה אפשר לבקש הצעה לשורה בקורות החיים, רק ממה שכתבת."
      : "התשובות נשמרות רק במחשב הזה. אם יש עבודה שבה עבדת בכלי, כדאי להוסיף אותה לשורה של העבודה בקורות החיים, ולעדכן את \"בפועל\".") : null,
    questions.length ? el("ol", { className: "exp-questions" }, ...questions.map((question) => questionItem(question, answers[question.id], aiState))) : null);
  if (fresh && open.length) box.open = true;
}

if (box) {
  render();
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    const skillsOf = (value) => JSON.stringify([...removedSkills(value ?? {})]);
    if (changes.resumes) render(true);
    // A skill taken off or put back under the resumes (panel.js).
    else if (changes.settings && skillsOf(changes.settings.oldValue) !== skillsOf(changes.settings.newValue)) render();
    // Settings saved elsewhere (the form's own save) may carry other years; the answers are only written here.
    else if (changes.settings && !box.contains(document.activeElement)
      && JSON.stringify(changes.settings.newValue?.skillActual ?? {}) !== written) render();
  });
}
