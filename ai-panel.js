// The job card's "דרישות המשרה" and "הסבר AI": why the job fits, what is missing and how to close it,
// and what to change in the resume for it. Written by Chrome's built-in model (Gemini Nano), which runs
// on this computer for free; nothing leaves it. The model reads and writes English only, so Hebrew
// postings and resumes are translated to English, and the answer to Hebrew, by Chrome's built-in
// translator (also on this computer). Each answer is kept under "ai:<job id>", so it is written once.
import { requirementsOf } from "./lib/requirements.js";
import { languageOf } from "./lib/text.js";
import { familyOf, findSkills } from "./lib/skills.js";
import { deckScore, withAiLines } from "./lib/recruiter.js";

const AI_VERSION = 1; // not raised for the stricter prompt (16.12): kept answers stay; "לכתוב שוב" writes one with it
const LANGUAGES = { expectedInputs: [{ type: "text", languages: ["en"] }], expectedOutputs: [{ type: "text", languages: ["en"] }] };
const TO_HEBREW = { sourceLanguage: "en", targetLanguage: "he" };
const TO_ENGLISH = { sourceLanguage: "he", targetLanguage: "en" };

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children.flat().filter((child) => child !== null && child !== undefined && child !== false && child !== ""));
  return node;
}

// ---------- The job's requirements, read from the posting ----------

const MARK = { met: ["✓", "יש"], partly: ["≈", "חלקית"], missing: ["✗", "חסר"], unwritten: ["+", "כישור אישי שלא כתוב בקורות החיים, לא מוריד ניקוד"] };

/**
 * The requirements as a list, with the AI's verdict on each once there is one. `shown`: the same lines
 * to show (in Hebrew, requirementsInHebrew); the posting's own line is on hover.
 */
function requirementsList(req, answer, shown = req) {
  if (!req.must.length && !req.bonus.length && !answer?.requirements?.length) return null;
  const verdictOf = (n) => answer?.requirements?.find((item) => item.n === n);
  const lines = [...req.must, ...req.bonus];
  const showLines = [...shown.must, ...shown.bonus];
  const item = (text, n) => {
    const verdict = verdictOf(n);
    const [sign, word] = MARK[verdict?.status] ?? [];
    const own = lines[n - 1];
    const show = showLines[n - 1] && own === text ? showLines[n - 1] : text;
    return el("li", { dir: "auto", className: verdict ? `req ${verdict.status}` : "req" },
      sign ? el("span", { className: "req-mark", title: word }, sign) : null,
      el("span", show !== text ? { title: `במודעה: ${text}` } : {}, show),
      verdict?.evidence ? el("small", { className: "req-why", dir: "auto" }, verdict.evidence) : null);
  };
  // Without a list in the posting, the requirements the model found.
  if (!req.must.length && !req.bonus.length)
    return el("div", { className: "reqs" }, el("h3", {}, "דרישות המשרה (לפי ה-AI)"),
      el("ul", { className: "plain" }, ...answer.requirements.map((verdict) => item(verdict.requirement || "", verdict.n))));
  return el("div", { className: "reqs" },
    el("h3", {}, req.guessed ? "דרישות המשרה (שורות שנראות כמו דרישות; אין במודעה רשימה מסודרת)" : "דרישות המשרה"),
    req.must.length ? el("ul", { className: "plain" }, ...req.must.map((text, index) => item(text, index + 1))) : null,
    req.bonus.length ? el("h3", { className: "sub" }, "יתרון") : null,
    req.bonus.length ? el("ul", { className: "plain" }, ...req.bonus.map((text, index) => item(text, req.must.length + index + 1))) : null);
}

// ---------- Chrome's built-in AI ----------

/** What Chrome has ready: each of model / toHebrew / toEnglish is "available", "downloadable", "downloading" or "unavailable". */
async function readiness() {
  const model = "LanguageModel" in self ? await LanguageModel.availability(LANGUAGES).catch(() => "unavailable") : "unavailable";
  const translate = async (pair) => ("Translator" in self ? Translator.availability(pair).catch(() => "unavailable") : "unavailable");
  return { model, toHebrew: await translate(TO_HEBREW), toEnglish: await translate(TO_ENGLISH) };
}

let tools = null; // { model, toHebrew, toEnglish }; a translator that failed is null and tried again on the next run
let creating = null;

/**
 * Creates the model's session and the translators. Downloading a part needs a click (Chrome's rule),
 * so the first time this runs from the "הפעלה" button; afterwards from the card by itself.
 */
function createTools(onProgress = () => {}) {
  if (tools?.toHebrew && tools.toEnglish) return Promise.resolve(tools);
  if (creating) return creating;
  const monitor = (what) => (m) => m.addEventListener("downloadprogress", (event) => onProgress(`מוריד ${what}: ${Math.round((event.loaded ?? 0) * 100)}%`));
  const translator = (pair, what) => ("Translator" in self
    ? Translator.create({ ...pair, monitor: monitor(what) }).catch((error) => {
      saveState({ translatorError: `${pair.sourceLanguage}->${pair.targetLanguage}: ${error?.name ?? ""}: ${error?.message ?? error}`.slice(0, 300) });
      return null;
    })
    : Promise.resolve(null));
  // The model is ready and only a translator is missing (it failed before, or was still downloading).
  if (tools) {
    creating = Promise.all([tools.toHebrew ?? translator(TO_HEBREW, "תרגום לעברית"), tools.toEnglish ?? translator(TO_ENGLISH, "תרגום מעברית")])
      .then(([toHebrew, toEnglish]) => Object.assign(tools, { toHebrew, toEnglish }))
      .finally(() => (creating = null));
    return creating;
  }
  // All three are asked for at once, while the click still counts.
  creating = Promise.all([
    LanguageModel.create({ ...LANGUAGES, monitor: monitor("את מודל ה-AI"), initialPrompts: [{ role: "system", content: SYSTEM }] }),
    translator(TO_HEBREW, "תרגום לעברית"),
    translator(TO_ENGLISH, "תרגום מעברית"),
  ]).then(([model, toHebrew, toEnglish]) => (tools = { model, toHebrew, toEnglish }))
    .finally(() => (creating = null));
  return creating;
}

/** Chrome's model or translator itself failed ("kErrorUnknown", "Other generic failures"), not the question or a stop. */
const chromeFailed = (error) => ["UnknownError", "InvalidStateError"].includes(error?.name);

/** Lets go of the session and the translators, so the next createTools makes new ones: after a crash the old ones may keep failing. */
function dropTools() {
  try {
    tools?.model.destroy?.();
  } catch { /* already gone */ }
  tools = null;
}

const SYSTEM = `You are a strict, unsentimental recruiter screening a resume for a job posting, and then you help the candidate apply.
Rules:
- Use only facts written in the resume. Never invent experience, skills, years, degrees or numbers.
- For each numbered requirement, judge as a recruiter who reads only what is written: "met" only when the resume explicitly shows it (the skill, tool or degree named, or experience doing it); "partly" when it shows something similar that a recruiter might accept (another framework of the same kind, a related task); "missing" when it shows nothing like it. Being good at programming in general does not meet a specific technology. A degree the resume doesn't name is "missing".
- A personal quality (working independently, teamwork, problem solving, communication) is shown by what the candidate did, not by its words: a sole developer works independently, end-to-end projects show ownership. Judge it "met" when the work suggests it, and never list it under "gaps".
- "gaps": the missing or partly met requirements that matter most. "howToClose": a concrete, realistic step (a short course, a small project, related experience to stress, how to answer about it in an interview).
- A version counts: a newer version meets a requirement of an older one or higher ("Angular 19" meets "Angular 9 and up").
- "resumeTips": specific changes to the resume for THIS job: words from the posting to use, experience to move up, skills to name explicitly. Only what the resume suggests the candidate really has; when unsure, write "If you have experience with", the real skill's name, ", mention it".
- A gap is only something the resume really lacks: never list as a gap a skill, tool or methodology the resume names.
- "summary": two sentences, as the recruiter: would this resume pass the first screening, and the main reason. Don't soften it.
- "opening": the profile paragraph for the top of the resume, rewritten for THIS job: 2-3 sentences in resume style ("Full Stack developer with 6 years of experience in..."), no "I". Only facts from the resume; lead with what the posting asks for most that the resume really shows, using the posting's words for it. Don't mention the posting, the job or its requirements in it.
- Be brief, the answer is written on a home computer: at most 3 gaps and 3 resumeTips, one short sentence each.
Write to the candidate as "you". Never write placeholders such as "X"; name the real skill. Keep every text short and plain.`;

/** The answer's form. With a numbered list from the posting, the model doesn't write the requirements again. */
function schemaFor(listed) {
  if (!listed) return SCHEMA;
  const { requirement, ...item } = SCHEMA.properties.requirements.items.properties;
  return { ...SCHEMA, properties: { ...SCHEMA.properties, requirements: { type: "array", items: { ...SCHEMA.properties.requirements.items, properties: item } } } };
}

const SCHEMA = {
  type: "object",
  properties: {
    summary: { type: "string" },
    opening: { type: "string" },
    requirements: {
      type: "array",
      items: {
        type: "object",
        // No "evidence" words per line since 16.12 (her request, the explanation was slow): the longest part of the answer.
        // Answers kept from before still have them, and the card shows them.
        properties: { n: { type: "integer" }, requirement: { type: "string" }, status: { type: "string", enum: ["met", "partly", "missing"] } },
        required: ["n", "status"],
        additionalProperties: false,
      },
    },
    gaps: { type: "array", items: { type: "object", properties: { gap: { type: "string" }, howToClose: { type: "string" } }, required: ["gap", "howToClose"], additionalProperties: false } },
    resumeTips: { type: "array", items: { type: "string" } },
  },
  required: ["summary", "opening", "requirements", "gaps", "resumeTips"],
  additionalProperties: false,
};

/** A long text through a translator, a few lines at a time. */
async function translateText(translator, text) {
  if (!translator || !text.trim()) return text;
  const out = [];
  let chunk = "";
  const flush = async () => {
    if (chunk.trim()) out.push(await translator.translate(chunk));
    chunk = "";
  };
  for (const line of text.split("\n")) {
    if (chunk.length + line.length > 900) await flush();
    chunk += `${line}\n`;
  }
  await flush();
  return out.join("\n").trim();
}

const toEnglish = (text) => (languageOf(text) === "he" && tools.toEnglish ? translateText(tools.toEnglish, text) : text);

/**
 * Many short texts through a translator in one go, one per line (about one call instead of one each).
 * Falls back to one at a time if the lines come back in another number.
 */
async function translateMany(translator, texts) {
  const flat = texts.map((text) => (text ?? "").replace(/\s*\n\s*/g, " ").trim());
  if (!translator || !flat.some(Boolean)) return flat;
  const lines = (await translateText(translator, flat.join("\n"))).split("\n").map((line) => line.trim());
  if (lines.length === flat.length) return lines.map((line, index) => (flat[index] ? line : ""));
  const out = [];
  for (const text of flat) out.push(text ? await translator.translate(text) : "");
  return out;
}

const englishResumes = new Map(); // resume key -> its text in English, translated once
async function resumeInEnglish(resume) {
  const key = resumeKey(resume);
  if (!englishResumes.has(key) || !tools.toEnglish) englishResumes.set(key, await toEnglish(resume.text.slice(0, 7000)));
  return englishResumes.get(key);
}

// The translator writes to a man ("ציין", "הדגש") or to many ("הזכירו"); she is a woman. The usual verbs, at the
// start of a sentence or after "או"/"גם" ("או הדגש"), also with "ו" ("והדגש"):
const FEMININE = [["ציין", "צייני"], ["הדגש", "הדגישי"], ["הוסף", "הוסיפי"], ["השתמש", "השתמשי"], ["שקול", "שקלי"], ["חפש", "חפשי"], ["כתוב", "כתבי"],
  ["הזכר", "הזכירי"], ["הזכירו", "הזכירי"], ["הדגימו", "הדגימי"], ["תאר", "תארי"], ["בנה", "בני"],
  ["הכן", "הכיני"], ["התמקד", "התמקדי"], ["העבר", "העבירי"], ["צור", "צרי"], ["הצג", "הציגי"],
  ["הבלט", "הבליטי"], ["השלם", "השלימי"], ["הירשם", "הירשמי"], ["קח", "קחי"], ["בצע", "בצעי"], ["הרחב", "הרחיבי"], ["עדכן", "עדכני"],
  ["שפר", "שפרי"], ["צרף", "צרפי"], ["הכנס", "הכניסי"], ["שים", "שימי"], ["תן", "תני"], ["התכונן", "התכונני"], ["הדגם", "הדגימי"],
  ["ציינו", "צייני"], ["הדגישו", "הדגישי"], ["הוסיפו", "הוסיפי"], ["השתמשו", "השתמשי"], ["שקלו", "שקלי"], ["חפשו", "חפשי"], ["כתבו", "כתבי"],
  ["תארו", "תארי"], ["הציגו", "הציגי"], ["התמקדו", "התמקדי"], ["עדכנו", "עדכני"], ["הכינו", "הכיני"], ["שפרו", "שפרי"], ["הבליטו", "הבליטי"], ["תרגל", "תרגלי"], ["תרגלו", "תרגלי"],
  ["כלול", "כללי"], ["כללו", "כללי"], ["הבע", "הביעי"], ["הביעו", "הביעי"], ["למד", "למדי"], ["למדו", "למדי"],
  ["סקור", "סקרי"], ["סקרו", "סקרי"], ["דון", "דוני"], ["דונו", "דוני"]];
const NOT_LETTER = "(?![\\p{L}])";
// About her: "המועמד", "אתה", "תוכל", and "the candidate's skills" that came out as "הכישורים שלהם".
const ABOUT_HER = [[/(^|[^\p{L}])([ולה]?)(ה?)מועמד(?![\p{L}])/gu, "$1$2$3מועמדת"], [/(^|[^\p{L}])אתה יכול(?![\p{L}])/gu, "$1את יכולה"],
  [/(^|[^\p{L}])(ו?)אתה(?![\p{L}])/gu, "$1$2את"], [/(^|[^\p{L}])(ו?)ת(וכל|צטרך|רצה)(?![\p{L}])/gu, (_, before, and, verb) => `${before}${and}ת${verb === "רצה" ? "רצי" : `${verb}י`}`],
  [/(הכישורים|הניסיון|היכולות|הידע|הרקע|הפרופיל|המומחיות|כישוריו|ניסיונו) (שלהם|שלו)(?![\p{L}])/gu, "$1 שלך"], [/(^|[^\p{L}])למועמדת יש(?![\p{L}])/gu, "$1יש לך"],
  // "הרקע של המועמדת" → "הרקע שלך"; a sentence that starts "למועמדת (זה) (יש) ניסיון" → "יש לך ניסיון".
  [/(ה[\p{L}]+) של המועמדת(?![\p{L}])/gu, "$1 שלך"], [/(^|[.!?]\s+)למועמדת(?: זה| זו)?(?: יש)?(?![\p{L}])/gu, "$1יש לך"],
  [/(^|[.!?]\s+)ל-?(?:Full Stack Developer|מפתחת? Full Stack)(?: זה| זו)?(?: יש)?(?![\p{L}])/gu, "$1יש לך"], [/(^|[^\p{L}])המועמדת מצטיי(?:ן|נת)(?![\p{L}])/gu, "$1את מצטיינת"],
  [/(^|[^\p{L}])יש להם(?![\p{L}])/gu, "$1יש לך"], [/(^|[^\p{L}])(ו?)כ(מפתח|מהנדס)(?![\p{L}])/gu, "$1$2כ$3ת"]];
const toWoman = (text) => ABOUT_HER.reduce((out, [from, to]) => out.replace(from, to),
  FEMININE.reduce((out, [man, woman]) => out.replace(new RegExp(`(^|[.;:,!?]\\s*|\\n|(?<![\\p{L}])(?:או|וגם|גם|ואז|ואף)\\s+)(ו?)${man}${NOT_LETTER}`, "gu"), `$1$2${woman}`), text));

// Words the translator puts in Hebrew that nobody in the field writes ("מתודולוגיות זריזות" for Agile).
const TERMS = [[/מתודולוגי(?:ות|ה)\s+זריז(?:ות|ה)/g, "מתודולוגיות Agile"], [/(?:מחסנית|ערימה)\s+מלאה/g, "Full Stack"],
  [/פיתוח\s+עורפי(?:ת|ות|ים)?(?![\p{L}])/gu, "פיתוח Backend"], [/(?:ה?קצה\s+)?ה?עורפי(?![\p{L}])/gu, "Backend"], [/פיתוח\s+חזיתי(?:ת|ות|ים)?(?![\p{L}])/gu, "פיתוח Frontend"], [/ה?קצה\s+ה?קדמי(?![\p{L}])/gu, "Frontend"],
  [/הזרקה\s+מהירה|הזרקת\s+(?:הנחיות|פרומפט|הנחיה)/g, "Prompt Injection"], [/הנדסה\s+מהירה|הנדסת\s+(?:הנחיות|פרומפט|הנחיה)/g, "Prompt Engineering"],
  [/(?<![A-Za-z])C\s+#/g, "C#"], [/בקרה\s*#/g, "C#"], [/שרת\s+SQL(?!\s+Server)/g, "SQL Server"], [/\be\.g\.,?/gi, "למשל,"],
  // "פרסום המשרה" (job posting) is "המודעה"; "לעמדת" (position) is "למשרת"; "מערכות אינטרנט" as resumes say it.
  [/(?<![\p{L}])([במלו]?)פרסום\s+(ה?)משרה(?![\p{L}])/gu, (_, before, the) => `${before}${/[בל]/.test(before) ? "" : the}מודעה`], [/(?<![\p{L}])([לבו]?)עמדת(?=\s)/gu, "$1משרת"], [/מערכות\s+אינטרנט/g, "מערכות Web"], [/(?<![\p{L}])([הב]?)חוויה(?= שלך)/gu, "$1ניסיון"], [/(?<![\p{L}])([הבו]?)חוויי?ת(?=\s)/gu, "$1ניסיון"], [/ה?קצה\s+ה?אחורי/g, "Backend"], [/פיתוח\s+אחורי(?![\p{L}])/gu, "פיתוח Backend"],
  // "ישות Framework" / "מסגרת ישויות" is Entity Framework; "התפתחויות מורכבות" (complex developments) "פיתוחים מורכבים"; "דגמי AI" "מודלי AI".
  // "Experience/training" and "Methodology ו-Programming Veterans" ("מתודולוגיה ותיקי תכנות") left in English; "הניסיון שלך backend" is "ב-Backend".
  [/Experience\s*\/\s*training/gi, "ניסיון/הכשרה"], [/(?<![A-Za-z])Methodology(?![A-Za-z])/g, "מתודולוגיה"], [/(?<![\p{L}])(ו?)-?Programming\s+Veterans/gu, "$1תיקי תכנות"],
  [/(שלך)\s+([Bb]ackend|[Ff]rontend)(?![A-Za-z])/g, (_, her, side) => `${her} ב-${side[0].toUpperCase()}${side.slice(1)}`],
  [/ישות\s+Framework|מסגרת\s+(?:ה)?ישו(?:ת|יות)/g, "Entity Framework"], [/התפתחויות\s+מורכבות/g, "פיתוחים מורכבים"],
  [/(?<![\p{L}])([ולבה]?)דגמי(?=\s)/gu, "$1מודלי"], [/(?<![\p{L}])([ולבה]?)דגמים(?![\p{L}])/gu, "$1מודלים"],
  // Names the translator took for words: RAG "סמרטוט", Gemini "תאומים", Angular "זוויתי"; with "ו"/"ל" before them, "ו-RAG".
  ...[["סמרטוט(?:ים)?", "RAG"], ["תאומים", "Gemini"], ["קלוד", "Claude"], ["גנאי", "GenAI"], ["זוויתי(?:ות|ים|ת)?", "Angular"], ["אחורית", "Backend"], ["חזיתי(?:ות|ת)", "Frontend"], ["(?:אולפן|אולפנים)", "Studio"]]
    .map(([word, name]) => [new RegExp(`(?<![\\p{L}])([ובלהמש]?)${word}(?![\\p{L}])`, "gu"), (_, before) => (before ? `${before}-${name}` : name)])];
const fixTerms = (text) => TERMS.reduce((out, [from, to]) => out.replace(from, to), text);

// "If you have X, mention it": a placeholder the model left instead of a real skill.
const PLACEHOLDER = /<[^>]*>|(?<![\p{L}])X(?![\p{L}+#])/u;

/**
 * A gap the resume already covers (the resume has Angular 19 and the posting asks for Angular 9) is not a gap:
 * every English term in it (the technologies, in a Hebrew text) appears in the resume, and it asks for no years.
 * Hebrew texts only: in an English one every word is English. A gap with no English term is kept.
 */
// Hebrew words for what a resume names in English: "כתיבת שאילתות מורכבות" is SQL, for a resume that names it.
const HEBREW_TECH = [[/שאילת/, "SQL"], [/פרוצדור/, "Procedures"], [/טריגר/, "Triggers"], [/מסד(?:י)? (?:ה)?נתונים/, "SQL"], [/דפוסי (?:ה)?עיצוב/, "Design Patterns"]];
const techTerms = (text) => [...new Set([...(text.match(/\.?[A-Za-z][A-Za-z0-9.#+]*/g) ?? []), ...HEBREW_TECH.filter(([word]) => word.test(text)).map(([, term]) => term)]
  .map((term) => term.replace(/\.+$/, "")).filter((term) => term.length > 1))];
// "RESTful" is the resume's "REST"; "MS SQL Server" its "SQL Server".
// "NoSQL" is shown by MongoDB and the like, "Cloud" by GCP, AWS or Azure.
const ALIASES = { nosql: /MongoDB|Redis|DynamoDB|Cassandra|Firestore|Cosmos ?DB/i, cloud: /(?<![A-Za-z])(?:GCP|AWS|Azure)(?![A-Za-z])/, architecture: /ארכיטקטור|Architect/i };
const inResume = (term, resumeText) => /^ms$/i.test(term) || ALIASES[term.toLowerCase()]?.test(resumeText) || [term, term.replace(/ful$/i, "")].some((form) =>
  new RegExp(`(?<![A-Za-z0-9])${form.replace(/[.*+?^${}()|[\]\\#]/g, "\\$&")}(?![A-Za-z0-9])`, "i").test(resumeText));
function coveredByResume(text, resumeText) {
  if (!text || languageOf(text) !== "he" || /\d+\s*\+?\s*(?:שנ|years)/.test(text)) return false;
  const terms = techTerms(text);
  return terms.length > 0 && terms.every((term) => inResume(term, resumeText));
}
// A name of a technology rather than an English word: "CI", "C#", "Next.js", or one the skills list knows ("Python").
const techLike = (term) => /[A-Z].*[A-Z]|[0-9#+./]/.test(term) || findSkills(term).length > 0;
const englishTerms = (text) => (text.match(/\.?[A-Za-z][A-Za-z0-9.#+]*/g) ?? []).map((term) => term.replace(/\.+$/, "")).filter((term) => term.length > 1);
/** The technologies a Hebrew text names that the resume doesn't (for the opening paragraph: nothing she lacks). */
const notInResume = (text, resumeText) => (text && languageOf(text) === "he" ? techTerms(text).filter((term) => !inResume(term, resumeText)) : []);

// A gap the same answer marks as met ("דפוסי עיצוב" as a gap, while the requirement with them is "met"):
// every word of the gap, past these, is in one met requirement (also without a "ב"/"ו"/"ה" before it).
const PLAIN_WORDS = new Set(["ניסיון", "ידע", "הכשרה", "היכרות", "עבודה", "פיתוח", "או", "עם", "של", "את", "על", "גם"]);
const bare = (word) => word.replace(/^[ובהלמשכ]{1,2}(?=[\p{L}]{3})/u, "");
const metTexts = (answer, lines) => (answer.requirements ?? []).filter((item) => item.status === "met").map((item) => `${lines[item.n - 1] ?? ""} ${item.requirement ?? ""}`.toLowerCase());
function metElsewhere(gap, texts) {
  if (languageOf(gap) !== "he") return false;
  const words = gap.toLowerCase().split(/[^\p{L}\p{N}#+.]+/u).map((word) => word.replace(/^\.+|\.+$/g, ""))
    .filter((word) => word.length > 1 && !PLAIN_WORDS.has(word) && !PLAIN_WORDS.has(bare(word)));
  const inText = (word, text) => text.includes(word) || (/^[א-ת]/.test(word) && text.includes(bare(word)));
  return words.length > 0 && texts.some((text) => words.every((word) => inText(word, text)));
}

// "3-4 years of experience as a software developer" with her 6 years (from the settings) is met; the model
// sometimes says "partly". Only when the line asks for nothing but years in the field (not "5 years of Python").
const YEARS_WORDS = new Set(["years", "year", "of", "experience", "as", "a", "an", "in", "software", "development", "developer", "engineer", "engineering", "full", "stack",
  "fullstack", "or", "and", "the", "professional", "hands-on", "hands", "on", "proven", "at", "least", "minimum", "plus", "over", "more", "than", "to",
  "שנות", "שנים", "שנה", "ניסיון", "פיתוח", "תוכנה", "לפחות", "מעל", "ומעלה", "ויותר", "מוכח", "תחום", "מפתח", "מפתחת", "מהנדס", "מהנדסת", "הנדסת", "או", "עד", "של", "full-stack"]);
function yearsMet(line, years) {
  const need = line?.match(/(\d+)\s*(?:\+|-|–|עד|to)?\s*(?:\d+\s*)?\+?\s*(?:שנות|שנים|years?)/i)?.[1];
  if (!years || !need || years < Number(need)) return false;
  return line.toLowerCase().replace(/[\d+\-–()[\],.:;/"'״׳]+/g, " ").split(/\s+/).filter((word) => word.length > 1)
    .every((word) => YEARS_WORDS.has(word) || YEARS_WORDS.has(bare(word)));
}

// Ways of working a resume shows by what was done, not by the words of the posting ("יכולת עבודה עצמאית, חשיבה מערכתית
// והובלת משימות מקצה לקצה" with "מפתחת יחידה" and "מערכות מקצה לקצה" in the resume; the model says "missing").
// Each: how a posting asks for it, and what in a resume shows it (a Hebrew PDF may lose spaces).
const WAYS = [
  [/(?:עבודה\s+)?(?:באופן\s+)?עצמאי(?:ת|ות)?|work(?:ing)?\s+independently|independent(?:ly)?(?:\s+work)?|autonomous(?:ly)?/gi,
    /מפתחת?\s*יחידה?(?![א-ת])|(?:פיתוח|פרויקטים?)\s*עצמאי|sole\s+(?:developer|engineer)|freelance|independently/i],
  [/(?:הובלת\s+|ניהול\s+)?(?:משימות|פרויקטים|תהליכים|פיתוח)?\s*מקצה\s+לקצה|(?:tasks|projects|features)?\s*end[- ]to[- ]end/gi, /מקצה\s*לקצה|end[- ]to[- ]end/i],
  [/(?:יכולת\s+)?(?:עבודה|עבודת)\s+ב?צוות|team\s*(?:player|work)/gi, /הדרכת\s*הצוות|trained\s+the\s+team/i],
  [/(?:חשיבה|ראייה|ראיה)\s+(?:מערכתית|ארכיטקטונית)|system(?:s|ic)?\s+thinking/gi, /ארכיטקטור|architect/i],
];
const WAYS_WORDS = new Set(["יכולת", "יכולות", "גבוהה", "טובה", "מוכחת", "חובה", "ability", "able", "proven", "strong", "to", "and", "with", "must", "the", "work"]);
// A personal quality, not a professional requirement (28.12.2026): the candidate may well work that way and only not
// have written it, so it never lowers the fit; the card says to add it to the resume if it is true. Not a line that also
// asks for experience, years, knowledge, a degree, a clearance, being available, managing a team, or names a technology.
const PERSONAL = /עצמאי|חשיבה|ראי+ה (?:מערכתית|רחבה)|פתרון (?:בעיות|תקלות)|לפתור בעיות|תקשורת (?:בין|טובה|מצוינת|גבוהה)|(?:כישורי|יכולת|יכולות) תקשורת|לתקשר|יחסי אנוש|בינאישי|(?:עבודה|עבודת) ב?צוות|ובצוות|(?:מול|עם) ממשקים|ממשקים (?:רבים|מרובים)|למידה|ללמוד|הסתגלות|תשומת לב|ירידה לפרטים|סדר וארגון|ראש גדול|מוטיבציה|יוזמה|יוזמת|סקרנות|יסודיות|אחריות (?:אישית|גבוהה)|תחת לחץ|ריבוי משימות|להבין (?:את )?צרכי|משימות מקצה לקצה|independen|problem[- ]solv|communicator|\bcommunicate\b|communication skills|(?:clear|strong|excellent|effective|good|great) communication|interpersonal|team[- ](?:player|oriented|mindset)|teamwork|collaborat|ownership|accountab|analytical|curio(?:us|sity)|mindset|self[- ](?:motivated|starter|driven|learner)|adaptab|attention to detail|under pressure|empathy|proactive|stakeholders|fast learner|quick learner/iu;
const PROFESSIONAL = /ניסיון|נסיון|שנות|שנים|ידע(?![א-ת])|היכרות|תואר|השכלה|סיווג|נכונות|זמינות|(?:ניהול|הובלת|ראש) (?:ה)?צוות|experience|years?\b|knowledge|familiar|proficien|degree|clearance|willing|availab|mentor|(?:lead(?:ing)?|manag(?:e|ing)) (?:a |the )?(?:team|people|engineers|developers)|team of/i;
function isPersonal(line) {
  // A long paragraph is about the company or the job, not one quality.
  return line.length <= 300 && PERSONAL.test(line) && !PROFESSIONAL.test(line) && !findSkills(line).some((name) => familyOf(name) !== "spoken");
}

/** What of the resume shows a line that asks only for such ways of working, or "" (not one, or not all of it shown). */
function wayShown(line, resumeText) {
  let rest = line;
  const shown = [];
  for (const [asked, shows] of WAYS) {
    const without = rest.replace(asked, " ");
    if (without === rest) continue;
    const proof = (resumeText ?? "").match(shows)?.[0];
    if (!proof) return "";
    rest = without;
    shown.push(proof.replace(/\s+/g, " "));
  }
  const others = rest.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 1 && !WAYS_WORDS.has(word) && !WAYS_WORDS.has(bare(word)));
  return shown.length && !others.length ? shown.join(", ") : "";
}

// The technologies a requirement names: in a Hebrew line a lowercase English word ("winforms") is one too, "Ownership" isn't.
// A name of a few words is one ("Design Patterns", "SQL Server"): a word of it is a name, or it is one of these.
const PHRASES = /^(?:Design Patterns|Clean Code|Machine Learning|Deep Learning|Unit Tests?|Code Reviews?|Object Oriented|OOP Design)$/i;
const namesIn = (line) => [...new Set([...(line.match(/\.?[A-Za-z][A-Za-z0-9.#+]*(?:\s+[A-Za-z][A-Za-z0-9.#+]*)*/g) ?? []).map((run) => run.replace(/\.+$/, "")),
  ...HEBREW_TECH.filter(([word]) => word.test(line)).map(([, term]) => term)])]
  .filter((run) => run.length > 1 && (PHRASES.test(run) || run.split(/\s+/).some((word) => techLike(word) || (languageOf(line) === "he" && /^[a-z]/.test(word)))));
// "React Node.js" is in the resume when both are.
const nameIn = (name, text) => inResume(name, text) || name.split(/\s+/).every((word) => inResume(word, text));

/**
 * A must requirement marked missing, naming technologies the resume lacks ("WinForms", "Design Patterns"),
 * and no gap of the model names them: a gap of its own, in the posting's words.
 */
function withMissing(gaps, checked, req, resumeText) {
  const named = gaps.map(({ gap }) => gap).join(" ");
  const more = checked.filter((item) => item.status === "missing" && item.n <= req.must.length).map((item) => req.must[item.n - 1])
    .filter((line) => {
      const names = namesIn(line);
      return names.length && names.every((name) => !nameIn(name, resumeText ?? "") && !nameIn(name, named));
    });
  return [...gaps, ...more.map((line) => ({ gap: line.replace(/[\s.;:,]+$/, ""), howToClose: "" }))];
}

/** The answer as shown: in her gender, the field's words, without placeholders and without gaps the resume already covers. */
function tidy(answer, resumeText, req, years, postingText) {
  if (answer.english) return answer;
  const fix = (text) => fixTerms(toWoman(text ?? ""));
  const lines = [...req.must, ...req.bonus];
  // "הכשרת הנדסאי מחשבים" in the posting, "הנדסאית תוכנה" in the resume: met, whatever the model said.
  const engineer = /הנדסאי/.test(resumeText ?? "") ? resumeText.match(/הנדסאי[^\n,;:–|]*/)[0].trim() : "";
  // With a list, one verdict per line: a second one for the same number, or a number past the list, is dropped.
  const seen = new Set();
  const own = (answer.requirements ?? []).filter((item) => !lines.length || (item.n >= 1 && item.n <= lines.length && !seen.has(item.n) && seen.add(item.n)));
  const checked = own.map((item) => {
    const requirement = fix(item.requirement);
    const line = lines[item.n - 1] ?? requirement;
    if (item.status !== "met" && yearsMet(line, years)) return { ...item, requirement, status: "met", evidence: `${years} שנות ניסיון` };
    if (item.status !== "met" && engineer && /הנדסאי/.test(line)) return { ...item, requirement, status: "met", evidence: engineer };
    const way = item.status === "met" ? "" : wayShown(line, resumeText);
    if (way) return { ...item, requirement, status: "met", evidence: `בקורות החיים: ${way}` };
    if (item.status !== "met" && isPersonal(line)) return { ...item, requirement, status: "unwritten", evidence: "לא מוריד ניקוד. אם זה נכון לגבייך, כדאי להוסיף לקורות החיים" };
    const there = coveredByResume(line, resumeText);
    const leads = /הובל|ניהול|ראש צוות|הנחי|lead|manag|mentor/i.test(line);
    // "ניסיון בעבודה מול SQL Server", "missing", while the resume names SQL Server: met (partly for a line about leading).
    // "html5, Angular 9, jQuery" with Angular in the resume: partly. The evidence is what the resume names.
    // Names, not English words ("Ownership"): in a Hebrew line a lowercase one ("winforms") is a name too.
    const terms = languageOf(line) === "he" ? namesIn(line) : [];
    const found = terms.filter((term) => nameIn(term, resumeText ?? ""));
    if (item.status === "missing" && found.length && (there || !/\d+\s*\+?\s*(?:שנ|years)/.test(line)))
      return { ...item, requirement, status: there && !leads ? "met" : "partly",
        evidence: `בקורות החיים: ${found.join(", ")}` };
    // "WinForms" (not in the resume) "partly", by "Microservices": missing.
    if (item.status !== "missing" && terms.length && !found.length && !terms.some((name) => nameIn(name, item.evidence ?? "")))
      return { ...item, requirement, status: "missing", evidence: "" };
    const missingButThere = item.status === "missing" && there;
    // "ניסיון ב-React ו/או Angular", "partly", while the resume has both: met. Not a line about leading or managing.
    const partlyButThere = item.status === "partly" && there && !leads;
    // Evidence is from the resume: "Playwright, Selenium" under a line, when the resume names neither, is the posting's words.
    let evidence = fix(item.evidence);
    if (item.status !== "missing" && englishTerms(evidence).some((term) => /^[A-Z0-9.#]/.test(term) && !inResume(term, resumeText ?? ""))) evidence = "";
    return { ...item, requirement, evidence, status: missingButThere ? "partly" : partlyButThere ? "met" : item.status };
  });
  // A line the model skipped that asks only for years in the field, which the user has (settings).
  lines.forEach((line, index) => !seen.has(index + 1) && lines.length && yearsMet(line, years) && checked.push({ n: index + 1, status: "met", evidence: `${years} שנות ניסיון` }));
  const educationMet = engineer && checked.some((item) => item.status === "met" && /הנדסאי/.test(lines[item.n - 1] ?? ""));
  // An English name in the gap that the resume lacks ("ElasticSearch") keeps it, even if the model marked its line "met".
  const lacks = (gap) => (gap.match(/\.?[A-Za-z][A-Za-z0-9.#+]*/g) ?? []).filter((term) => term.length > 1).some((term) => !inResume(term.replace(/\.+$/, ""), resumeText ?? ""));
  // "יש לך למעלה מ-4 שנות ניסיון": the model copied the posting's number; hers is in the settings.
  const herYears = (text) => (years ? text.replace(/(יש לך|בעלת)\s+(?:למעלה מ-?|יותר מ-?|מעל\s+|כ-?)?\d+\+?\s+שנות ניסיון/gu, `$1 ${years} שנות ניסיון`) : text);
  let opening = herYears(fix(answer.opening));
  if (languageOf(opening) === "he") opening = opening.replace(/(Senior\s+)?Full[\s-]?Stack\s+Developer/gi, (_, senior) => (senior ? "מפתחת Full Stack בכירה" : "מפתחת Full Stack"))
    .replace(/(?<![\p{L}])בכירה?\s+(?:מפתחת?|מפתח\/ת)\s+Full[\s-]?Stack/gu, "מפתחת Full Stack בכירה")
    .replace(/(?<![\p{L}])מיומנו?ת\s+(מפתחת Full Stack(?: בכירה)?)(\s+מנוסה)?/gu, (_, who, seasoned) => `${who} מיומנת${seasoned ? " ומנוסה" : ""}`)
    .replace(/,?\s+ממנפת\s+(?:את\s+)?(?:ה(?=מומחיות|ניסיון))?/gu, ", עם ");
  return {
    ...answer,
    summary: herYears(fix(answer.summary)).replace(/(?<![\p{L}])(ה[\p{L}]+(?:\s+ה[\p{L}]+)?)\s+של\s+([A-Z][A-Za-z0-9]*)(?![A-Za-z0-9])/gu,
      (all, what, name) => (inResume(name, resumeText ?? "") || inResume(name, postingText ?? "") ? all : `${what} שלך`)),
    // Hebrew resume style, about her: "מפתחת Full Stack בעלת 6 שנות ניסיון".
    opening: opening.replace(/(^|[^\p{L}])(מפתח|מהנדס|בעל|מומחה|מנוסה|מיומן|בקיא)(?![\p{L}])/gu, (_, before, word) => before + ({ מפתח: "מפתחת", מהנדס: "מהנדסת", בעל: "בעלת", מומחה: "מומחית", מנוסה: "מנוסה", מיומן: "מיומנת", בקיא: "בקיאה" })[word]),
    requirements: checked,
    gaps: withMissing((answer.gaps ?? []).map(({ gap, howToClose }) => ({ gap: fix(gap), howToClose: fix(howToClose) }))
      // "פערים" alone: the model wrote the heading instead of a gap.
      .filter(({ gap }) => gap.trim() && !/^(?:ה?פערים?|gaps?|אין|none)[.:]?$/i.test(gap.trim()))
      .filter(({ gap }) => !PLACEHOLDER.test(gap) && !coveredByResume(gap, resumeText) && (!metElsewhere(gap, metTexts({ requirements: checked }, lines)) || lacks(gap)) && !yearsMet(gap, years))
      // A personal quality is said beside its line, not as a gap to close.
      .filter(({ gap }) => !isPersonal(gap))
      .filter(({ gap }) => !(educationMet && /השכלה|תואר|הנדסאי|degree/i.test(gap)))
      // A gap naming nothing the posting names ("CI/CD" for a posting without it): not about this job.
      .filter(({ gap }) => !postingText || !englishTerms(gap).filter(techLike).length || englishTerms(gap).filter(techLike).some((term) => inResume(term, postingText)))
      // "MS SQL Server, PostgreSQL, ElasticSearch" next to "ניסיון עם ElasticSearch": what she lacks of it has a gap of its own.
      .filter(({ gap }, index, all) => {
        const terms = techTerms(gap);
        const missing = terms.filter((term) => !inResume(term, resumeText ?? ""));
        return !missing.length || missing.length === terms.length || !all.some((other, at) => at !== index && techTerms(other.gap).length < terms.length &&
          missing.every((term) => techTerms(other.gap).some((name) => name.toLowerCase() === term.toLowerCase())));
      })
      .map((item) => (PLACEHOLDER.test(item.howToClose) || /מועמדים|לגייס|לראיין/.test(item.howToClose) ? { ...item, howToClose: "" } : item)), checked, req, resumeText),
    // "צייני את Angular 19 במפורש" when the resume already names Angular 19: nothing to change.
    resumeTips: (answer.resumeTips ?? []).map(fix).filter((tip) => tip && !PLACEHOLDER.test(tip))
      .filter((tip) => !(/(?:^|[^\p{L}])(?:צייני|הוסיפי|כללי|תני שם)(?![\p{L}])/u.test(tip) && coveredByResume(tip, resumeText))),
  };
}

// The translator to Hebrew turns names into words (RAG "סמרטוטים", Gemini "תאומים"), so they go through it
// as "ZQ0", "ZQ1"… and come back as they were. A line whose marks don't all come back is translated plainly.
const KEEP_PHRASES = /\b(?:full[\s-]?stack|back[\s-]?end|front[\s-]?end|agile|scrum|devops|prompt engineering|prompt injection|gen ?ai|rag|llms?)\b/gi;
const NAME = /(?<![\w.#+])\.?[A-Za-z][A-Za-z0-9]*(?:[.#+/-][A-Za-z0-9]+)*[#+]*(?![\w#+])/g;
function protect(text) {
  const kept = [];
  const hold = (term) => `ZQ${kept.push(term) - 1}`;
  const held = text.replace(KEEP_PHRASES, hold).replace(NAME, (term, at, all) => {
    if (/^ZQ\d+$/.test(term) || term.length < 2) return term;
    const first = at === 0 || /[.!?:;]\s*$/.test(all.slice(0, at));
    const name = /[A-Z].*[A-Z]|[0-9#+./]/.test(term) || (/^[A-Z][a-z]/.test(term) && (!first || findSkills(term).length > 0));
    return name ? hold(term) : term;
  });
  // "Azure OpenAI": one mark, so the words stay together and in order.
  const joined = held.replace(/ZQ\d+(?:\s+ZQ\d+)+/g, (run) => hold(run.split(/\s+/).map((mark) => kept[Number(mark.slice(2))]).join(" ")));
  return { text: joined, kept, marks: [...joined.matchAll(/ZQ(\d+)/g)].map((match) => Number(match[1])).sort((a, b) => a - b) };
}
/** The translated line with the names back, or null if a mark was lost, doubled or changed. */
function restore(text, { kept, marks }) {
  const found = [...(text ?? "").matchAll(/ZQ\s?(\d+)/gi)].map((match) => Number(match[1])).sort((a, b) => a - b);
  if (found.join() !== marks.join()) return null;
  return text.replace(/ZQ\s?(\d+)/gi, (_, index) => kept[Number(index)]);
}

/** English texts in Hebrew, names kept as they are ("" stays ""): in one go, a line whose names got lost again by itself. */
async function translateKeeping(translator, english) {
  const held = english.map((text) => protect(text));
  const done = await translateMany(translator, held.map(({ text }) => text));
  const back = [];
  for (const [index, text] of english.entries())
    back.push(!text ? "" : restore(done[index], held[index]) ?? fixTerms(await translator.translate(text)));
  return back;
}

// ---------- The requirements in Hebrew ----------
// Her request (16.12): the requirements always show in Hebrew. An English line is translated by Chrome's translator
// (on this computer, free) and kept under "reqHe:<job id>", so a job is translated once; the posting's line shows on
// hover. Only what is shown: the AI's checks and the score still read the posting's own lines.

let hebrewAlone = null; // the translator to Hebrew when the AI hasn't made one (no click needed once it is downloaded)
function hebrewTranslator() {
  if (tools?.toHebrew) return Promise.resolve(tools.toHebrew);
  if (!("Translator" in self)) return Promise.resolve(null);
  hebrewAlone ??= Translator.availability(TO_HEBREW)
    .then((state) => (state === "available" ? Translator.create(TO_HEBREW) : null))
    .catch(() => null)
    .then((made) => (made ? made : (hebrewAlone = null)));
  return hebrewAlone;
}

const heKey = (id) => `reqHe:${id}`;
// Which lines were translated: a short sum of them, so a posting that changed is translated again.
const linesSum = (lines) => [...lines.join("\n")].reduce((sum, char) => (sum * 31 + char.codePointAt(0)) >>> 0, 7).toString(36) + `:${lines.length}`;
const hebrewMemo = new Map(); // job id -> { sum, shown }, or a promise while translating
/** `req` with its lines in Hebrew when the stored translation fits them; null when there is none. */
function fromStored(req, stored) {
  const lines = [...req.must, ...req.bonus];
  if (!stored || stored.sum !== linesSum(lines)) return null;
  const all = lines.map((line, index) => stored.he[index] || line);
  return { ...req, must: all.slice(0, req.must.length), bonus: all.slice(req.must.length) };
}
/** The requirements as shown now, without waiting (English until translated). */
const shownNow = (id, req) => {
  const memo = hebrewMemo.get(id);
  return memo && !(memo instanceof Promise) && memo.sum === linesSum([...req.must, ...req.bonus]) ? memo.shown : req;
};

/** The requirements with every English line in Hebrew (or as they are, when Chrome has no translator to Hebrew). */
export async function requirementsInHebrew(id, req) {
  const lines = [...req.must, ...req.bonus];
  // English with words to translate: "AWS" or "React, Node.js" alone are names, shown as they are.
  const words = (line) => /[A-Za-z]{2,}/.test(protect(line).text.replace(/ZQ\d+/g, ""));
  const english = lines.map((line) => (languageOf(line) === "en" && words(line) ? line : ""));
  if (!id || !english.some(Boolean)) return req;
  const sum = linesSum(lines);
  const memo = hebrewMemo.get(id);
  if (memo instanceof Promise) return memo.then(() => shownNow(id, req));
  if (memo?.sum === sum) return memo.shown;
  const work = (async () => {
    const stored = (await chrome.storage.local.get(heKey(id)))[heKey(id)];
    let shown = fromStored(req, stored);
    if (!shown) {
      const translator = await hebrewTranslator();
      if (!translator) return hebrewMemo.delete(id);
      const he = (await translateKeeping(translator, english)).map((text) => (text ? fixTerms(toWoman(text)) : ""));
      await chrome.storage.local.set({ [heKey(id)]: { sum, he, at: Date.now() } });
      shown = fromStored(req, { sum, he });
    }
    hebrewMemo.set(id, { sum, shown });
  })().catch((error) => {
    hebrewMemo.delete(id);
    console.warn(`תרגום הדרישות נכשל (${id}): ${error?.name ?? ""}: ${error?.message ?? error}`);
  });
  hebrewMemo.set(id, work);
  await work;
  return shownNow(id, req);
}

/** A gap the extension took from a requirement line (withMissing): in the line's Hebrew. */
function gapsInHebrew(answer, req, shown) {
  if (shown === req || !answer?.gaps?.length) return answer;
  const end = (line) => line.replace(/[\s.;:,]+$/, "");
  const lines = [...req.must, ...req.bonus];
  const showLines = [...shown.must, ...shown.bonus];
  const hebrew = new Map(lines.map((line, index) => [end(line), end(showLines[index] ?? line)]));
  return { ...answer, gaps: answer.gaps.map((item) => (hebrew.has(item.gap) ? { ...item, gap: hebrew.get(item.gap) } : item)) };
}

// While the model writes: which part it is on and its last words (English, before the translation), from the JSON so far.
const PARTS = { summary: "הסיכום", opening: "פסקת הפתיחה", requirements: "הבדיקה של כל דרישה", gaps: "הפערים", resumeTips: "ההצעות לקורות החיים" };
function writingNow(text) {
  const [part, at] = Object.keys(PARTS).map((key) => [key, text.lastIndexOf(`"${key}"`)]).reduce((a, b) => (b[1] > a[1] ? b : a));
  // Only the texts written (the last one may still be open), not the keys or "met"/"partly"/"missing".
  const values = [...text.slice(Math.max(at, 0)).matchAll(/"(\w+)"\s*:\s*"((?:[^"\\]|\\.)*)/g)].filter(([, key]) => key !== "status").map(([, , value]) => value);
  const words = values.join(" ").replace(/\\[nt"]/g, " ").split(/\s+/).filter(Boolean);
  if (at < 0 || !words.length) return "ה-AI מתחיל לכתוב את ההסבר…";
  return `ה-AI כותב את ${PARTS[part]}, באנגלית (התרגום לעברית בסוף): "…${words.slice(-8).join(" ")}"`;
}

/** Asks the model about one job. The answer in English, as SCHEMA describes it. */
async function askModel(job, resume, req, step, mark = () => {}, signal) {
  step("מתרגם לאנגלית את המודעה ואת קורות החיים…");
  // The must lines only (the score reads only them, withAi); the advantage lines when there are no must lines.
  // Numbered as in [...must, ...bonus], so the card's marks stay on their lines.
  const lines = (req.must.length ? req.must : req.bonus).slice(0, 15);
  const linesEn = tools.toEnglish && lines.some((line) => languageOf(line) === "he") ? await translateMany(tools.toEnglish, lines) : lines;
  // With the requirements listed, the start of the posting is enough: less for the model to read.
  let posting = await toEnglish(job.text.slice(0, lines.length ? 2500 : 7000));
  let cv = await resumeInEnglish(resume);
  const years = Number((await chrome.storage.local.get("settings")).settings?.years) || 0;
  const schema = schemaFor(lines.length > 0);
  const prompt = () => [
    lines.length
      ? `JOB REQUIREMENTS (numbered; answer once for each number, 1 to ${lines.length}):\n${linesEn.map((line, index) => `${index + 1}. ${line}${index >= req.must.length ? " (advantage, not required)" : ""}`).join("\n")}`
      : "The posting has no clear list of requirements: take them from the posting text, number them from 1, and write each one in \"requirement\".",
    `JOB POSTING: ${job.title}\n${posting}`,
    `RESUME${years ? ` (the candidate has ${years} years of experience in total: write this number, never the posting's)` : ""}:\n${cv}`,
  ].join("\n\n");

  const session = await tools.model.clone();
  try {
    // The model reads a few thousand words at most: shorten the posting and the resume to fit.
    const quota = session.inputQuota ?? session.contextWindow;
    const measure = (session.measureInputUsage ?? session.measureContextUsage)?.bind(session);
    for (let tries = 0; quota && measure && tries < 6 && (await measure(prompt(), { responseConstraint: schema })) > quota * 0.7; tries++) {
      posting = posting.slice(0, Math.floor(posting.length * 0.75));
      cv = cv.slice(0, Math.floor(cv.length * 0.8));
    }
    mark("toEnglish");
    step("ה-AI קורא את המשרה ואת קורות החיים…");
    const options = { responseConstraint: schema, signal };
    let text = "";
    if (session.promptStreaming) {
      // Word by word, so the card can show that it is writing (the line reads the step every second).
      for await (const chunk of session.promptStreaming(prompt(), options)) {
        text = text && chunk.startsWith(text) ? chunk : text + chunk; // newer Chrome gives the new part, older the whole text so far
        steps.set(job.id, writingNow(text));
      }
    } else text = await session.prompt(prompt(), options);
    const answer = JSON.parse(text);
    mark("model");
    return answer;
  } finally {
    session.destroy?.();
  }
}

/** The answer's texts in Hebrew. */
async function inHebrew(answer, step, openingInHebrew) {
  if (!tools.toHebrew) return { ...answer, english: true };
  step("מתרגם את ההסבר לעברית…");
  const requirements = answer.requirements ?? [];
  const gaps = answer.gaps ?? [];
  const tips = answer.resumeTips ?? [];
  // Hebrew already (words the model copied from the resume) stays as it is.
  // The opening goes into the resume as it is: in Hebrew only for a Hebrew resume.
  const texts = [answer.summary, openingInHebrew ? answer.opening : "", ...requirements.flatMap(({ requirement, evidence }) => [requirement, evidence]), ...gaps.flatMap(({ gap, howToClose }) => [gap, howToClose]), ...tips];
  const english = texts.map((text) => (text && languageOf(text) === "en" ? text : ""));
  const back = await translateKeeping(tools.toHebrew, english);
  let at = 0;
  const next = () => {
    const index = at++;
    return toWoman(english[index] ? back[index] : texts[index] ?? "");
  };
  return {
    summary: next(),
    opening: openingInHebrew ? next() : (next(), answer.opening ?? ""),
    requirements: requirements.map((item) => ({ ...item, requirement: next(), evidence: next() })),
    gaps: gaps.map(() => ({ gap: next(), howToClose: next() })),
    resumeTips: tips.map(() => next()),
  };
}

// ---------- One job at a time ----------

const resumeKey = (resume) => `${resume.name}|${resume.text.length}`;
const cacheKey = (job) => `ai:${job.id}`;
const steps = new Map(); // job id -> what is being done now, for a card drawn again meanwhile
const watchers = new Map(); // job id -> functions to call when its step or answer changes
const boxes = new Map(); // job id -> the boxes of its cards; a job none of whose cards is on screen isn't asked about
let queue = Promise.resolve();
let current = null; // { id, controller }: the job the model is writing about now
const LIMIT_MS = 6 * 60 * 1000; // past this the model is stopped and the card says so

const notify = (id) => (watchers.get(id) ?? []).forEach((watcher) => watcher());
const onScreen = (id) => [...(boxes.get(id) ?? [])].some((box) => box.isConnected);

async function saveState(state) {
  await chrome.storage.local.set({ aiState: { ...((await chrome.storage.local.get("aiState")).aiState ?? {}), ...state, at: Date.now() } });
}

/**
 * Writes the explanation of a job (once at a time), keeps it and tells its card. `early`: a card not on screen yet,
 * written ahead (prepareAhead); a card on screen that asks meanwhile stops it, and it is written again later.
 */
function explainJob(job, resume, req, early = false) {
  if (steps.has(job.id)) return;
  // The model is busy with a job whose card is gone: that one is stopped, it starts again when shown.
  if (current && current.id !== job.id && !onScreen(current.id)) current.controller.abort(new DOMException("the card left the screen", "AbortError"));
  steps.set(job.id, current && current.id !== job.id ? "ממתין שה-AI יסיים הסבר למשרה אחרת שפתוחה…" : "ממתין…");
  notify(job.id);
  queue = queue.then(async () => {
    // The card left the screen while waiting: it is asked about when shown again. One written ahead gives way to
    // any card that asked meanwhile.
    if (early ? busy(job.id) : !onScreen(job.id)) {
      steps.delete(job.id);
      startedAt.delete(job.id);
      return;
    }
    const times = {}; // ms from the start, when each step ended
    const step = (text) => {
      steps.set(job.id, text);
      notify(job.id);
    };
    const started = Date.now();
    startedAt.set(job.id, started);
    const controller = new AbortController();
    current = { id: job.id, controller };
    const timer = setTimeout(() => controller.abort(new DOMException("too long", "TimeoutError")), LIMIT_MS);
    try {
      const write = async () => {
        await createTools();
        const asked = await askModel(job, resume, req, step, (name) => (times[name] = Date.now() - started), controller.signal);
        controller.signal.throwIfAborted();
        return inHebrew(asked, step, languageOf(resume.text) === "he");
      };
      // A failure of Chrome's AI itself is often passing: once more, with a new session, before the card says it failed.
      const answer = await write().catch(async (error) => {
        if (controller.signal.aborted || !chromeFailed(error)) throw error;
        dropTools();
        step("ה-AI של Chrome נתקע, מנסה שוב…");
        await new Promise((resolve) => setTimeout(resolve, 2000));
        controller.signal.throwIfAborted();
        return write();
      });
      await chrome.storage.local.set({ [cacheKey(job)]: { version: AI_VERSION, resume: resumeKey(resume), at: Date.now(), answer } });
      window.dispatchEvent(new CustomEvent("ai-checked", { detail: job.id })); // the score with it (panel.js)
      const ready = await readiness();
      await saveState({ ...ready, translators: `${tools.toEnglish ? "he->en" : "-"} ${tools.toHebrew ? "en->he" : "-"}`, lastMs: Date.now() - started,
        lastSteps: times, lastError: "", runs: ((await chrome.storage.local.get("aiState")).aiState?.runs ?? 0) + 1 });
    } catch (error) {
      const reason = controller.signal.aborted ? controller.signal.reason?.name : "";
      if (reason !== "AbortError") {
        const message = reason === "TimeoutError" ? `ה-AI לא סיים תוך ${LIMIT_MS / 60000} דקות, ולכן נעצר` : String(error?.message ?? error);
        const lastError = `${reason || error?.name || ""}: ${reason ? message : error?.message ?? error}`.slice(0, 300);
        // A DOMException shows only as "[object DOMException]" on chrome://extensions: its name and message in words.
        console.error(`הסבר AI נכשל (${job.title ?? job.id}): ${lastError}`);
        if (!reason && chromeFailed(error)) dropTools(); // the next explanation starts with a new session
        // Written ahead: not tried ahead again while the panel is open; her card, when she gets to it, starts it as usual.
        if (early) aheadFailed.add(job.id);
        else steps.set(`${job.id}:error`, message);
        // The last 10 failures, so a cause can be read later from a copy of the storage.
        const errors = [...((await chrome.storage.local.get("aiState")).aiState?.errors ?? []), { at: Date.now(), job: job.id, error: lastError, step: steps.get(job.id) ?? "", ms: Date.now() - started }].slice(-10);
        await saveState({ lastError, errors, lastSteps: times, lastMs: Date.now() - started });
      }
    } finally {
      clearTimeout(timer);
      current = null;
      steps.delete(job.id);
      startedAt.delete(job.id);
      notify(job.id);
      clearTimeout(aheadTimer);
      aheadTimer = setTimeout(prepareNext, AHEAD_AFTER_MS);
    }
  });
}

// ---------- Ready before she opens the card ----------
// Her request (16.12): the next cards of "התאמות" get their explanation while she reads the one on screen, so it
// is there when she gets to them. One at a time, only while the AI has nothing else to do, and only when Chrome
// has the model and the translators already (no download without her click).

const AHEAD = 3; // the cards after the one on screen
const AHEAD_AFTER_MS = 5000; // a pause after the last explanation ended, or after she moved to another card
let ahead = []; // [{ job, resume }]: the next cards, in order
let aheadTimer = null;
const aheadFailed = new Set(); // jobs whose explanation written ahead failed

/** The model is writing, or waiting to write, about a job other than `id` ("<id>:error" marks a failure, not work). */
const busy = (id) => [...steps.keys()].some((key) => key !== id && !key.endsWith(":error"));

/** The cards after the one on screen (panel.js, each time the cards are drawn): `entries` as in the deck, { job, result }. */
export function prepareAhead(entries, resumes) {
  ahead = entries.slice(0, AHEAD).map(({ job, result }) => ({ job, resume: resumes[result?.resume?.index ?? 0] })).filter(({ resume }) => resume?.text);
  clearTimeout(aheadTimer);
  aheadTimer = setTimeout(prepareNext, AHEAD_AFTER_MS);
}

let held = false; // a form's questions are being answered (form-ai.js): nothing is written ahead meanwhile

/** A form's questions come first (form-ai.js): an explanation being written ahead stops, and none starts until releaseAhead. */
export function holdAhead() {
  held = true;
  clearTimeout(aheadTimer);
  if (current && !onScreen(current.id)) current.controller.abort(new DOMException("a form's questions first", "AbortError"));
}

export function releaseAhead() {
  held = false;
  clearTimeout(aheadTimer);
  aheadTimer = setTimeout(prepareNext, AHEAD_AFTER_MS);
}

async function prepareNext() {
  if (held || current || busy() || !ahead.length) return;
  if (!tools) {
    const ready = await readiness();
    if (ready.model !== "available" || ready.toHebrew === "downloadable" || ready.toEnglish === "downloadable") return;
  }
  const stored = await chrome.storage.local.get(ahead.map(({ job }) => cacheKey(job)));
  const kept = ({ job, resume }) => stored[cacheKey(job)]?.version === AI_VERSION && stored[cacheKey(job)].resume === resumeKey(resume);
  const next = ahead.find((item) => !aheadFailed.has(item.job.id) && !kept(item));
  if (next && !held && !current && !busy()) explainJob(next.job, next.resume, requirementsOf(next.job.text), true);
}

// ---------- On the score ----------

/** The AI's checks of these jobs, as shown on their cards, with the posting's requirements: by job id. */
export async function aiChecks(jobs, resumes, years) {
  const stored = await chrome.storage.local.get(jobs.map(cacheKey));
  const checks = new Map();
  for (const job of jobs) {
    const cached = stored[cacheKey(job)];
    const resume = cached?.version === AI_VERSION && cached.answer && resumes.find((one) => one.text && resumeKey(one) === cached.resume);
    if (!resume) continue;
    const req = requirementsOf(job.text);
    checks.set(job.id, { req, answer: tidy(cached.answer, resume.text, req, years, job.text) });
  }
  // The lines named on the card's score line, in Hebrew when they were translated already.
  const hebrew = checks.size ? await chrome.storage.local.get([...checks.keys()].map(heKey)) : {};
  for (const [id, check] of checks) check.shown = fromStored(check.req, hebrew[heKey(id)]) ?? undefined;
  return checks;
}

/**
 * The fit after the AI's check (her plan, 16.12.2026: one update, through the fit and the answer): the must lines it
 * found missing or partly met join the requirements in lib/recruiter.js (withAiLines), once each. Not a line whose
 * skill the screening already counts as missing or similar ("WinForms", "AWS" with Azure), and never up.
 */
export function withAi(result, check) {
  if (!check || !result.screen) return result;
  const counted = new Set(result.screen.rows.filter(({ status, ai }) => !ai && status !== "have").flatMap(({ label }) => label.split(" / ")));
  const { must, bonus } = check.req;
  const listed = must.length + bonus.length > 0;
  const open = (check.answer.requirements ?? []).filter((item) => !listed || item.n <= must.length)
    .map((item) => ({ ...item, line: (listed ? must[item.n - 1] : item.requirement) ?? "", show: (listed ? (check.shown ?? check.req).must[item.n - 1] : item.requirement) ?? "" }))
    .filter((item) => item.status !== "met" && !findSkills(item.line).some((name) => counted.has(name)));
  const line = (item) => item.show.replace(/[\s.;:,]+$/, "");
  const missing = open.filter((item) => item.status === "missing").map(line).filter(Boolean);
  const partly = open.filter((item) => item.status === "partly").map(line).filter(Boolean);
  if (!missing.length && !partly.length) return result;
  const screen = withAiLines(result.screen, { missing, partly });
  const score = Math.min(result.score, deckScore(screen, result.minScore));
  const fit = screen.fit === null || result.fit === null ? screen.fit : Math.min(result.fit, screen.fit);
  const what = [missing.length ? (missing.length === 1 ? "דרישת חובה אחת שחסרה" : `${missing.length} דרישות חובה שחסרות`) : "",
    partly.length ? (partly.length === 1 ? "דרישה אחת שקיימת רק בחלקה" : `${partly.length} דרישות שקיימות רק בחלקן`) : ""]
    .filter(Boolean).reduce((all, part) => `${all} ו${/^\d/.test(part) ? "-" : ""}${part}`);
  const change = result.fit !== null && fit !== null && fit < result.fit ? `, ולכן ההתאמה ירדה מ-${result.fit}% ל-${fit}%` : "";
  return { ...result, screen: { ...screen, fit }, fit, score, rank: result.rank - (result.score - score),
    ai: `לפי בדיקת ה-AI יש ${what}${change}${missing.length ? ` (${missing.slice(0, 3).join("; ")})` : ""}.` };
}

// ---------- On the card ----------

/** "דרישות המשרה" and "הסבר AI" for a job card: one element that fills itself in. */
export function aiParts(job, resume) {
  const req = requirementsOf(job.text);
  const box = el("div", { className: "ai-parts" }, requirementsList(req, null, shownNow(job.id, req)));
  if (!resume?.text) {
    requirementsInHebrew(job.id, req).then((shown) => shown !== req && box.replaceChildren(...[requirementsList(req, null, shown)].filter(Boolean)));
    return box;
  }
  boxes.set(job.id, new Set([...(boxes.get(job.id) ?? [])].filter((other) => other.isConnected)).add(box));
  const draw = async () => {
    // The English lines in Hebrew first (a second or two, once per job); until then the card shows them as they are.
    const shown = await requirementsInHebrew(job.id, req);
    const cached = (await chrome.storage.local.get(cacheKey(job)))[cacheKey(job)];
    let answer = cached?.version === AI_VERSION && cached.resume === resumeKey(resume) ? cached.answer : null;
    // Once per job while the panel is open, so a translator that keeps failing doesn't start it over and over.
    if (answer?.english && !retriedInHebrew.has(job.id) && (tools?.toHebrew || (await readiness()).toHebrew === "available")) {
      retriedInHebrew.add(job.id);
      answer = null;
    }
    if (answer) answer = gapsInHebrew(tidy(answer, resume.text, req, Number((await chrome.storage.local.get("settings")).settings?.years) || 0, job.text), req, shown);
    box.replaceChildren(...[requirementsList(req, answer, shown), await explanation(job, resume, req, answer, draw)].filter(Boolean));
  };
  const watcher = () => (box.isConnected ? draw() : watchers.set(job.id, (watchers.get(job.id) ?? []).filter((w) => w !== watcher)));
  watchers.set(job.id, [...(watchers.get(job.id) ?? []), watcher]);
  draw();
  return box;
}

const startedAt = new Map(); // job id -> when its explanation began, for the seconds on screen
const retriedInHebrew = new Set(); // jobs whose English answer was written again, once, after the translator came

/** What is being done now, with the seconds so far; the AI on this computer takes 2-3 minutes. */
function working(job, redraw) {
  if (!startedAt.has(job.id)) startedAt.set(job.id, Date.now());
  const line = el("p", { className: "hint ai-working" });
  let gone = false;
  const draw = () => {
    if (!steps.has(job.id)) {
      // Done, failed or skipped, and a second later this line is still here: nobody redrew the card, which would
      // otherwise wait forever. (Usually the card is drawn again at once and this line is gone.)
      if (!gone) return (gone = true);
      clearInterval(timer);
      if (line.isConnected) redraw?.();
      return;
    }
    gone = false;
    const seconds = Math.round((Date.now() - startedAt.get(job.id)) / 1000);
    line.textContent = `${steps.get(job.id)} (${seconds} שניות. ה-AI רץ במחשב שלך, ובדרך כלל זה לוקח 2-3 דקות. אפשר להמשיך לעבור על המשרה בינתיים.)`;
  };
  const timer = setInterval(() => (line.isConnected ? draw() : clearInterval(timer)), 1000);
  draw();
  return line;
}

/** The resume's opening paragraph for this job, to copy into the resume chosen for it (after reading it through). */
function openingPart(answer, resume) {
  if (answer.english) return null;
  if (!answer.opening) return el("p", { className: "hint" }, "אין עדיין פסקת פתיחה מותאמת בהסבר הזה. \"לכתוב שוב\" יוסיף אותה.");
  const copied = el("span", { className: "hint" });
  const strange = notInResume(answer.opening, resume.text);
  return [el("h3", { className: "sub" }, `פסקת פתיחה מותאמת למשרה (לקורות החיים "${resume.name}")`),
    el("p", { dir: "auto", className: "ai-opening" }, answer.opening),
    strange.length ? el("p", { className: "hint ai-warn", dir: "auto" }, `שימי לב: ${strange.join(", ")} ${strange.length > 1 ? "לא מופיעים" : "לא מופיע"} בקורות החיים. כדאי למחוק או לתקן לפני שמעתיקים.`) : null,
    el("p", { className: "hint" }, "ה-AI כתב אותה מתוך קורות החיים שלך. לפני שמעתיקים, כדאי לוודא שכל מה שכתוב בה נכון. ",
      el("button", { type: "button", className: "quiet", onclick: () => navigator.clipboard.writeText(answer.opening)
        .then(() => (copied.textContent = "הועתק"), () => (copied.textContent = "ההעתקה לא הצליחה")) }, "העתקה"), " ", copied)];
}

async function explanation(job, resume, req, answer, redraw) {
  const section = (...children) => el("div", { className: "ai" }, el("h3", {}, "הסבר AI"), ...children);
  if (answer) {
    return section(
      el("p", { dir: "auto" }, answer.summary),
      answer.gaps?.length ? [el("h3", { className: "sub" }, "פערים ואיך להשלים אותם"),
        el("ul", {}, ...answer.gaps.map(({ gap, howToClose }) => el("li", { dir: "auto" }, el("b", {}, gap), howToClose ? ` — ${howToClose}` : "")))] : null,
      answer.resumeTips?.length ? [el("h3", { className: "sub" }, "מה לשנות בקורות החיים למשרה הזו"),
        el("ul", {}, ...answer.resumeTips.map((tip) => el("li", { dir: "auto" }, tip)))] : null,
      openingPart(answer, resume),
      el("p", { className: "hint" },
        answer.english ? "נכתב על ידי ה-AI של Chrome במחשב שלך. התרגום לעברית לא זמין, ולכן ההסבר באנגלית. " : "נכתב על ידי ה-AI של Chrome במחשב שלך ותורגם לעברית, ולכן כדאי לקרוא בעין ביקורתית. ",
        el("button", { type: "button", className: "quiet", onclick: async () => {
          await chrome.storage.local.remove(cacheKey(job));
          explainJob(job, resume, req);
          redraw();
        } }, "לכתוב שוב")));
  }
  if (steps.has(job.id)) return section(working(job, redraw));
  const failed = steps.get(`${job.id}:error`);
  if (failed) {
    steps.delete(`${job.id}:error`);
    return section(el("p", { className: "hint" }, `ה-AI לא הצליח לכתוב הסבר (${failed}). `,
      el("button", { type: "button", className: "quiet", onclick: () => explainJob(job, resume, req) }, "לנסות שוב")));
  }
  const ready = await readiness();
  if (ready.model === "unavailable")
    return section(el("p", { className: "hint" }, "ה-AI המובנה של Chrome לא זמין במחשב הזה כרגע. הוא דורש גרסה חדשה של Chrome ומקום פנוי בדיסק (Chrome מוחק אותו כשנשארים פחות מ-10GB פנויים)."));
  if (tools || (ready.model === "available" && ready.toHebrew !== "downloadable" && ready.toEnglish !== "downloadable")) {
    explainJob(job, resume, req);
    return section(working(job, redraw));
  }
  // Something to download first: Chrome allows that only after a click.
  const status = el("span", { className: "hint" });
  const start = el("button", { type: "button", onclick: () => {
    start.disabled = true;
    createTools((text) => (status.textContent = text))
      .then(() => explainJob(job, resume, req))
      .catch((error) => {
        status.textContent = `ההפעלה נכשלה: ${error?.message ?? error}`;
        saveState({ lastError: `create: ${error?.name ?? ""}: ${error?.message ?? error}`.slice(0, 300) });
      })
      .finally(() => (start.disabled = false));
  } }, "הפעלת הסבר AI");
  saveState({ model: ready.model, toHebrew: ready.toHebrew, toEnglish: ready.toEnglish });
  return section(el("p", { className: "hint" }, "בפעם הראשונה Chrome צריך להוריד את חלקי התרגום (ואולי גם את המודל). זה קורה פעם אחת, בחינם, ונשמר במחשב, ויכול לקחת כמה דקות. אחר כך כל הסבר לוקח בערך 2-3 דקות, ונשמר. "), start, " ", status);
}
