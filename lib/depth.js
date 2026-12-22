// How deep a resume goes in each skill, as a recruiter reads it (her idea, 22.12.2026): the years of the dated jobs that
// name the skill, a skill written only in the skills list, a skill marked "basic". Nothing here knows the user: it reads
// any resume whose jobs carry dates ("2021–2023 | Acme Ltd", "03/2019 - Present", "2021 – היום").
// Also whether the resume shows an academic degree (true / false for a practical engineer's diploma only / null).
import { findSkills } from "./skills.js";

// "2018 – 2022", "03/2019 - Present", "2021 - היום".
export const DATE_RANGE = /(?<!\d)(?:\d{1,2}[/.])?((?:19|20)\d\d)\s*[-–—]\s*(?:(?:\d{1,2}[/.])?((?:19|20)\d\d)|(present|today|current|now|היום|עד היום|כיום|הווה))(?!\d)/gi;
// Not work: studies, courses, service. Used only when the resume has no experience heading to go by.
export const NOT_WORK = /b\.?sc|m\.?sc|b\.?a\b|bachelor|master|degree|universit|college|course|bootcamp|student|studies|education|military|army|idf|תואר|אוניברסיט|מכללה|סמינר|קורס|הכשרה|לימודי|סטודנט|השכלה|צבא|שירות לאומי|שירות צבאי|התנדבות|volunteer/i;

const EXPERIENCE_HEADING = /^(?:professional\s+|work\s+|relevant\s+)?experience\b|^employment|^work\s+history|^career\s+history|ניסיון\s*(?:תעסוקתי|מקצועי|בעבודה)|^ניסיון$/i;
const OTHER_HEADING = /^(?:education|technical\s+skills|skills|languages|military|army|courses|certifications?|volunteer|projects|השכלה|לימודים|ידע\s*מקצועי|כישורים|שפות|שירות|קורסים|הסמכות|התנדבות|פרויקטים)/i;
// Used in a job with the first means used with the others there too.
const USED_WITH = { ".NET": ["C#"], "C#": [".NET"], Angular: ["TypeScript"] };
// "Python (basic)", "Java (בסיסי)".
const BASIC = /([^,;:|()\n]{1,40})\(\s*(?:basic|beginner|elementary|בסיסי|בסיסית|היכרות(?:\s+בסיסית)?)\s*\)/gi;

const DEGREE = /\bB\.?\s?Sc\b|\bB\.?\s?A\b|\bM\.?\s?Sc\b|\bM\.?\s?A\b|\bPh\.?\s?D\b|bachelor|master'?s|academic degree|university degree|תואר\s*(?:ראשון|שני|שלישי|אקדמי|B)/i;
const DIPLOMA = /הנדסאי|practical\s+(?:software\s+)?engineer|MAHAT|מה"ט/i;

const yearNow = () => new Date().getFullYear() + new Date().getMonth() / 12;

/** Total length of spans [from, to], overlaps counted once. */
function spanYears(spans) {
  if (!spans.length) return 0;
  const sorted = [...spans].sort((a, b) => a[0] - b[0]);
  let total = 0;
  let [start, end] = sorted[0];
  for (const [from, to] of sorted.slice(1)) {
    if (from > end) {
      total += end - start;
      [start, end] = [from, to];
    } else end = Math.max(end, to);
  }
  return total + (end - start);
}

/**
 * { dated (the resume has dated jobs), years: { skill: years in jobs that name it, 1 decimal }, where: { skill: [the
 * jobs' first lines] }, basic: [skills marked basic], listed: [skills named only outside the dated jobs], total (years
 * the dated jobs cover, overlaps once), jobs: [{ span: [from, to], head (its first line), skills }] }.
 */
export function skillDepth(raw = "") {
  // A Hebrew PDF often loses the space between Hebrew and English ("מסדMySQL"), and skills are found by word edges.
  const text = raw.replace(/([\u05D0-\u05EA])(?=[A-Za-z.#])/g, "$1 ").replace(/([A-Za-z#)])(?=[\u05D0-\u05EA])/g, "$1 ");
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const short = (line) => line.length <= 40;
  const headed = lines.some((line) => short(line) && EXPERIENCE_HEADING.test(line));
  let inExperience = !headed;
  const now = yearNow();
  const jobs = [];
  let job = null;
  for (const line of lines) {
    if (short(line) && EXPERIENCE_HEADING.test(line)) { inExperience = true; job = null; continue; }
    if (short(line) && OTHER_HEADING.test(line)) { inExperience = false; job = null; continue; }
    if (!inExperience) continue;
    const [range] = line.matchAll(DATE_RANGE);
    // Under an experience heading every dated line is a job (a seminary she taught at is work); without one, not
    // studies or service.
    if (range && (headed || !NOT_WORK.test(line))) {
      const a = Number(range[1]);
      const b = range[3] ? now : Number(range[2]);
      const [from, to] = [Math.min(a, b), Math.min(Math.max(a, b), now)];
      job = to - from <= 40 && from <= now ? { span: [from, to], head: line, text: line } : null;
      if (job) jobs.push(job);
    } else if (job) job.text += `\n${line}`;
  }
  const spans = {};
  const where = {};
  for (const job of jobs) {
    const { span, head, text: jobText } = job;
    const names = new Set(findSkills(jobText));
    for (const name of [...names]) for (const other of USED_WITH[name] ?? []) names.add(other);
    job.skills = [...names];
    for (const name of names) {
      (spans[name] ??= []).push(span);
      (where[name] ??= []).push(head);
    }
  }
  const years = Object.fromEntries(Object.entries(spans).map(([name, list]) => [name, Math.round(spanYears(list) * 10) / 10]));
  const basic = new Set();
  for (const match of text.matchAll(BASIC)) for (const name of findSkills(match[1])) basic.add(name);
  const listed = findSkills(text).filter((name) => !years[name]);
  return { dated: jobs.length > 0, years, where, basic: [...basic], listed,
    total: Math.round(spanYears(jobs.map(({ span }) => span)) * 10) / 10,
    jobs: jobs.map(({ span, head, skills }) => ({ span, head, skills })) };
}

/** true: the resume shows an academic degree; false: only a practical engineer's diploma; null: can't tell. */
export function degreeOf(text = "") {
  if (DEGREE.test(text)) return true;
  if (DIPLOMA.test(text)) return false;
  return null;
}

/** "כשנתיים", "כ-3 שנים", "פחות משנה", for the card. */
export function yearsInWords(n) {
  if (n < 0.75) return "פחות משנה";
  const whole = Math.round(n);
  if (whole === 1) return "כשנה";
  if (whole === 2) return "כשנתיים";
  return `כ-${whole} שנים`;
}
