// Answers to the questions a form still asks after "מילוי הטופס" (her request 27.12.2026: Chrome's AI should fill the
// relevant fields, such as "how many years of experience"). Only questions left empty (report.open from lib/autofill.js):
// 1. By rules, from the settings, at once: years in all, years with one skill (her "בפועל" number, else the years the
//    resume's dated jobs show), also as a list or a choice of ranges ("3-5", "5+") or "at least N years? Yes".
// 2. Chrome's local model (Gemini Nano), only when it is already in the computer (never a download): the questions
//    left, answered ONLY from the resume and the settings. An answer whose quote isn't in them is dropped, and so are
//    questions about pay, dates, the person (age, ID, gender...) or her wishes (relocation, hours).
// Answers by rules count as filled. The AI's go to "כדאי לבדוק", so automatic sending waits for her to look.
// Nothing here knows the user: everything comes from her settings and resumes.
import { holdAhead, releaseAhead } from "./ai-panel.js";
import { fillAnswers } from "./lib/autofill.js";
import { experienceRows } from "./lib/experience.js";
import { findSkills, removedSkills } from "./lib/skills.js";
import { getResumes, getSettings } from "./lib/store.js";
import { languageOf } from "./lib/text.js";

const LANGUAGES = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
const TO_ENGLISH = { sourceLanguage: "he", targetLanguage: "en" };
const LIMIT_MS = 3 * 60 * 1000;

// ---------- By rules ----------

const ASKS_YEARS = /\byears?\b|how long|שנות|שנים|שנה|ותק|כמה זמן/i;
const ABOUT_WORK = /experience|worked|working|ני?סיון|עבדת|ותק/i;
const ALL_OF = /\band\b|&| ו(?=[A-Za-z])| וגם /i;

/** [min, max] years an option stands for ("3-5", "5+", "פחות משנה", "ללא ניסיון"), or null. */
export function rangeOf(text) {
  const t = text.toLowerCase().replace(/[–—]/g, "-");
  if (/no experience|^none$|ללא ניסיון|אין ניסיון|ללא נסיון|^0$/.test(t)) return [0, 0];
  if (/less than (?:a|one|1) year|פחות משנה|under (?:a|one|1) year/.test(t)) return [0, 0.99];
  const words = { "שנה": 1, "שנתיים": 2 };
  const n = (s) => Number(s);
  let m;
  if ((m = t.match(/(\d+(?:\.\d+)?)\s*-\s*(\d+(?:\.\d+)?)/))) return [n(m[1]), n(m[2])];
  if ((m = t.match(/(\d+(?:\.\d+)?)\s*\+|(\d+(?:\.\d+)?)\s*(?:years?\s*)?(?:or more|and (?:above|more|up)|(?:שנים\s*)?(?:ומעלה|ויותר))/))) return [n(m[1] ?? m[2]), Infinity];
  if ((m = t.match(/(?:more than|over|above|יותר מ-?|מעל)\s*(\d+(?:\.\d+)?)/))) return [n(m[1]) + 0.01, Infinity];
  if ((m = t.match(/(?:less than|under|פחות מ-?)\s*(\d+(?:\.\d+)?)/))) return [0, n(m[1]) - 0.01];
  if ((m = t.match(/(?:up to|עד)\s*(\d+(?:\.\d+)?)/))) return [0, n(m[1])];
  if ((m = t.match(/^(\d+(?:\.\d+)?)\s*(?:years?|שנים|שנה)?$/))) return [n(m[1]), n(m[1])];
  for (const [word, value] of Object.entries(words)) if (t.trim() === word) return [value, value];
  return null;
}

const YES = /^(?:yes|כן)(?![\p{L}])/iu;
const NO = /^(?:no|לא)(?![\p{L}])/iu;

/** The years this question asks about, by the settings: { years, from } or null. */
function yearsFor(label, facts) {
  if (!ASKS_YEARS.test(label) || !ABOUT_WORK.test(label)) return null;
  // Only the skills the question names: findSkills adds the ones they imply (React -> JavaScript).
  const found = findSkills(label);
  const named = found.filter((skill) => label.toLowerCase().includes(skill.toLowerCase()));
  const skills = named.length ? named : found;
  if (!skills.length) return facts.total === null ? null : { years: facts.total, from: "לפי ההגדרות" };
  const known = skills.map((skill) => facts.skills.get(skill)).filter(Boolean);
  // "React and Node": the smaller; "React / Angular": the larger of those she has. All of them must be known for "and".
  if (ALL_OF.test(label)) {
    if (known.length < skills.length) return null;
    const least = known.reduce((a, b) => (a.years <= b.years ? a : b));
    return { years: least.years, from: least.from };
  }
  if (!known.length) return null;
  return known.reduce((a, b) => (a.years >= b.years ? a : b));
}

/** An answer by rules to one open question, or null: { value } or { option }, with `shown` and `from`. */
export function byRules(question, facts) {
  const found = yearsFor(question.label, facts);
  if (!found) return null;
  const { years, from } = found;
  if (question.type === "text" || question.type === "number") {
    const value = years >= 1 ? String(Math.floor(years)) : String(Math.round(years * 10) / 10);
    return { value, shown: value, from };
  }
  // "At least 3 years of ...? Yes / No": Yes when she has them; when she hasn't, it is left for her.
  const least = question.label.match(/(?:at least|minimum(?: of)?|לפחות|מינימום)\s*(\d+)|(\d+)\s*\+/i);
  const yes = question.options.findIndex((text) => YES.test(text));
  if (least && yes >= 0 && question.options.some((text) => NO.test(text))) {
    return Math.floor(years) >= Number(least[1] ?? least[2]) ? { option: yes, shown: question.options[yes], from } : null;
  }
  const whole = Math.floor(years);
  const fits = question.options.map((text, index) => [index, rangeOf(text)]).filter(([, range]) => range && whole >= range[0] && whole <= range[1]);
  return fits.length === 1 ? { option: fits[0][0], shown: question.options[fits[0][0]], from } : null;
}

/** Years in all and per skill, as the extension knows them: { total, skills: Map(skill -> { years, from }) }. */
export function factsOf(settings, resumes) {
  const total = settings.years === undefined || settings.years === null || settings.years === "" ? null : Number(settings.years);
  const skills = new Map();
  for (const row of experienceRows(resumes, settings.skillActual ?? {}, removedSkills(settings))) {
    if (row.actual !== null) skills.set(row.skill, { years: row.actual, from: "לפי מה שכתבת בהגדרות" });
    else if (row.years) skills.set(row.skill, { years: row.years, from: "לפי העבודות בקורות החיים" });
  }
  return { total: Number.isFinite(total) ? total : null, skills };
}

// ---------- By the local model ----------

// Not hers to answer from a resume: pay, dates, the person, her wishes, other people, consent.
const NOT_FOR_AI = new RegExp([
  "salary", "compensation", "\\bpay\\b", "שכר", "משכורת", "ציפיות", "expect", "notice period", "הודעה מוקדמת", "start date", "when can you",
  "availab", "זמינ", "מתי", "\\bdate\\b", "תאריך", "birth", "לידה", "\\bage\\b", "גיל", "gender", "מגדר", "\\bsex\\b", "pronoun", "religio",
  "(?<![\\p{L}])דת(?![\\p{L}])", "race", "ethnic", "מוצא", "disab", "נכות", "מוגבלות", "veteran", "military", "army", "צבא", "שירות (?:צבאי|לאומי)", "\\bid\\b", "ת\\.?ז",
  "תעודת זהות", "passport", "דרכון", "address", "כתובת", "street", "רחוב", "zip", "postal", "מיקוד", "refer", "ממליץ", "המליץ", "הפנה",
  "hear about", "הגעת", "שמעת", "relocat", "willing", "prefer", "מוכנ", "מעדיפ", "העדפ", "hybrid", "remote", "היברידי", "מהבית", "shift", "משמרות",
  "travel", "נסיעות", "sponsor", "visa", "ויזה", "אשרה", "citizen", "אזרח", "signature", "חתימה", "consent", "agree", "הסכמ", "מאשר",
  "worked (?:at|for) (?:this|our|us)", "עבדת בעבר ב", "previous(?:ly)? (?:employed|applied)", "relative", "קרוב משפחה", "convict", "פלילי", "password", "captcha",
  "phone", "טלפון", "e-?mail", "מייל", "linkedin", "github", "website", "url", "קישור",
].join("|"), "iu");

const words = (text) => (text.toLowerCase().match(/[\p{L}\p{N}#+.]{2,}/gu) ?? []).map((word) => word.replace(/\.+$/, "")).filter((word) => word.length > 1);
/** Most of the words of `text` are in `source`. */
const inSource = (text, sourceWords, share = 0.8) => {
  const own = words(text);
  return own.length > 0 && own.filter((word) => sourceWords.has(word)).length >= Math.ceil(own.length * share);
};

/** The English resume the model reads: the one sent if it is English, else any English version, else null. */
function englishResume(resumes, sent) {
  if (sent?.text && languageOf(sent.text) === "en") return sent.text;
  return resumes.find(({ text }) => text && languageOf(text) === "en")?.text ?? null;
}

function factsText(facts, details) {
  const lines = [];
  if (facts.total !== null) lines.push(`Total years of professional experience: ${facts.total}`);
  for (const [skill, { years }] of facts.skills) lines.push(`Years of experience with ${skill}: ${Math.round(years * 10) / 10}`);
  if (details.cityEn) lines.push(`Lives in: ${details.cityEn}, Israel`);
  return lines.join("\n");
}

function promptOf(questions, resume, facts) {
  return `You fill in a job application form for a candidate. Answer each question ONLY from the RESUME and the FACTS below.
Rules:
- If the RESUME or FACTS do not state the answer clearly, answer with an empty string, or option 0 for a choice. Never guess. Never invent a number, name, degree or year.
- "quote": copy the exact words of the RESUME or FACTS that give the answer (at most 20 words). Empty when there is no answer.
- For a choice, "option" is the number of the option that is true for the candidate; 0 when none is clearly true.
- A text answer is short: a number, a name or a few words. No sentences.

FACTS:
${facts}

RESUME:
${resume.slice(0, 7000)}

QUESTIONS:
${questions.map((q) => `q${q.id} (${q.options.length ? "choice" : q.type === "number" ? "number" : "short text"}): ${q.en}${q.options.length ? `\n${q.optionsEn.map((text, index) => `  ${index + 1}. ${text}`).join("\n")}` : ""}`).join("\n")}`;
}

function schemaOf(questions) {
  const properties = {};
  for (const q of questions) {
    properties[`q${q.id}`] = q.options.length
      ? { type: "object", properties: { option: { type: "integer", enum: [...Array(q.options.length + 1).keys()] }, quote: { type: "string", maxLength: 200 } }, required: ["option", "quote"] }
      : { type: "object", properties: { answer: { type: "string", maxLength: 60 }, quote: { type: "string", maxLength: 200 } }, required: ["answer", "quote"] };
  }
  return { type: "object", properties, required: Object.keys(properties) };
}

/** Whether Chrome's model (and the translator from Hebrew, when needed) are there without a download. */
async function modelReady(needHebrew) {
  if (!("LanguageModel" in self)) return "אין ב-Chrome הזה מודל AI מקומי";
  if ((await LanguageModel.availability(LANGUAGES).catch(() => "unavailable")) !== "available") return "מודל ה-AI של Chrome עוד לא הורד למחשב (אפשר להוריד אותו מ\"הסבר AI\" בכרטיס משרה)";
  if (needHebrew && (!("Translator" in self) || (await Translator.availability(TO_ENGLISH).catch(() => "unavailable")) !== "available")) return "התרגום מעברית של Chrome עוד לא הורד, ולכן השאלות בעברית לא נענו";
  return "";
}

/** The model's answers, checked against the resume and the facts: [{ id, value | option, shown, quote }]. */
async function byModel(questions, resume, facts, details, signal) {
  const hebrewOnes = questions.filter((q) => languageOf([q.label, ...q.options].join(" ")) === "he");
  let translator = null;
  if (hebrewOnes.length) translator = await Translator.create(TO_ENGLISH);
  try {
    for (const q of questions) {
      const he = translator && hebrewOnes.includes(q);
      q.en = he ? await translator.translate(q.label) : q.label;
      q.optionsEn = he ? await Promise.all(q.options.map((text) => (/[א-ת]/.test(text) ? translator.translate(text) : text))) : q.options;
    }
  } finally {
    translator?.destroy?.();
  }
  signal.throwIfAborted();
  const known = factsText(facts, details);
  const session = await LanguageModel.create({ ...LANGUAGES, signal });
  let raw;
  try {
    raw = await session.prompt(promptOf(questions, resume, known), { responseConstraint: schemaOf(questions), signal });
  } finally {
    session.destroy();
  }
  const parsed = JSON.parse(raw);
  const sourceWords = new Set(words(`${resume}\n${known}`));
  const sourceNumbers = new Set(`${resume}\n${known}`.match(/\d+(?:\.\d+)?/g) ?? []);
  const answers = [];
  for (const q of questions) {
    const got = parsed[`q${q.id}`];
    const quote = (got?.quote ?? "").trim();
    if (!got || !quote || !inSource(quote, sourceWords)) continue;
    if (q.options.length) {
      if (!Number.isInteger(got.option) || got.option < 1 || got.option > q.options.length) continue;
      answers.push({ id: q.id, option: got.option - 1, shown: q.options[got.option - 1], quote });
      continue;
    }
    const answer = (got.answer ?? "").trim().replace(/[.。]+$/, "");
    if (!answer) continue;
    // Its numbers and most of its words come from the resume or the facts.
    const numbers = answer.match(/\d+(?:\.\d+)?/g) ?? [];
    if (numbers.some((n) => !sourceNumbers.has(n)) || (/\p{L}{2}/u.test(answer) && !inSource(answer, sourceWords, 0.6))) continue;
    if (q.type === "number" && !/^\d+(?:\.\d+)?$/.test(answer)) continue;
    // A Hebrew form gets only a number or a name as it is written in the resume, never a translation.
    if (hebrewOnes.includes(q) && /\p{L}/u.test(answer) && answer.split(/\s+/).length > 4) continue;
    answers.push({ id: q.id, value: answer, shown: answer, quote });
  }
  return answers;
}

// ---------- In the panel ----------

/**
 * Answers report.open in the form's frame and moves what was answered out of report.empty: by rules into report.filled,
 * by the model into report.toCheck. `status(text, stop)` shows what is going on (stop: a function to stop the model).
 */
export async function answerOpen({ tab, frameId, report, pick, details, status = () => {} }) {
  const open = report.open ?? [];
  if (!open.length) return false;
  const [settings, resumes] = await Promise.all([getSettings(), getResumes()]);
  const facts = factsOf(settings, resumes);
  const put = async (answers) => {
    if (!answers.length) return [];
    const [{ result: done = [] } = {}] = await chrome.scripting.executeScript({ target: { tabId: tab.id, frameIds: [frameId] }, func: fillAnswers, args: [answers] }).catch(() => []);
    return answers.filter(({ id }) => done.includes(id));
  };
  const byId = new Map(open.map((q) => [q.id, q]));
  const settle = (done, into) => {
    for (const answer of done) {
      const { label } = byId.get(answer.id);
      report.empty = report.empty.filter((item) => item.label !== label);
      into(label, answer);
    }
  };

  const ruled = open.map((q) => ({ q, answer: byRules(q, facts) })).filter(({ answer }) => answer).map(({ q, answer }) => ({ id: q.id, ...answer }));
  settle(await put(ruled), (label, { shown, from }) => report.filled.push({ label, value: `${shown} (${from})` }));

  const left = open.filter((q) => !ruled.some(({ id }) => id === q.id) && !NOT_FOR_AI.test(q.label) && (q.type !== "select" || q.options.length <= 40));
  if (!left.length) return ruled.length > 0;
  const resume = englishResume(resumes, pick?.resume);
  const why = !resume ? "אין קורות חיים באנגלית, וה-AI המקומי קורא רק אנגלית"
    : await modelReady(left.some((q) => languageOf([q.label, ...q.options].join(" ")) === "he"));
  if (why) {
    report.aiNote = `ה-AI לא ענה על השאלות שנשארו: ${why}.`;
    return ruled.length > 0;
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new DOMException("too long", "TimeoutError")), LIMIT_MS);
  status(`ה-AI המקומי עונה על ${left.length === 1 ? "שאלה אחת" : `${left.length} שאלות`} שנשארו, רק מתוך קורות החיים וההגדרות (יכול לקחת דקה או שתיים)…`,
    () => controller.abort(new DOMException("stopped", "AbortError")));
  holdAhead();
  try {
    const answers = await byModel(left, resume, facts, details, controller.signal);
    const done = await put(answers);
    settle(done, (label, { shown, quote }) => report.toCheck.push({ label, value: shown, note: `ה-AI, לפי: "${quote}"`, ai: true }));
    const unanswered = left.length - done.length;
    report.aiNote = [done.length && "תשובות ה-AI מסומנות בדף במסגרת סגולה. כדאי לעבור עליהן לפני השליחה.",
      unanswered && `ה-AI לא מצא בקורות החיים תשובה ל${unanswered === 1 ? "שאלה אחת" : `-${unanswered} שאלות`}, ולכן ${unanswered === 1 ? "היא נשארה ריקה" : "הן נשארו ריקות"}.`].filter(Boolean).join(" ");
    return ruled.length + done.length > 0;
  } catch (error) {
    const reason = controller.signal.reason?.name;
    report.aiNote = reason === "AbortError" ? "המענה של ה-AI נעצר." : reason === "TimeoutError" ? `ה-AI לא סיים תוך ${LIMIT_MS / 60000} דקות, ולכן נעצר.`
      : `ה-AI לא הצליח לענות (${error?.name ?? ""}: ${error?.message ?? error}).`;
    if (!controller.signal.aborted) console.error("מענה AI לטופס נכשל", error);
    return ruled.length > 0;
  } finally {
    clearTimeout(timer);
    releaseAhead();
  }
}
