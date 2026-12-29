// "הניסיון שלך לפי קורות החיים" (her idea, 22.12.2026): what a recruiter will count in the resumes, skill by skill, the
// years the user corrects by hand, and questions made by rules about what the resume leaves out. Nothing here knows the
// user: it reads any resume whose jobs carry dates (lib/depth.js). The answers are hers; nothing is sent anywhere.
import { skillDepth, yearsInWords } from "./depth.js";
import { findSkills, isMain } from "./skills.js";

// "6 years of experience", "6+ שנות ניסיון", "ניסיון של 6 שנים": the years the opening claims.
const OPENING_YEARS = [
  /(\d{1,2})\s*\+?\s*(?:years?|שנות|שנים)\s*(?:of\s+)?(?:(?:hands.on|professional|industry)\s+)?(?:experience|ניסיון)/i,
  /ניסיון\s*(?:של\s*)?(\d{1,2})\s*שנ/,
];
const OPENING_LINES = 8; // the name, the headline and the profile paragraph

const openingOf = (text) => text.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, OPENING_LINES).join("\n");

/** The years the resume's opening claims, or null. */
export function openingYears(text = "") {
  const opening = openingOf(text);
  for (const regex of OPENING_YEARS) {
    const found = opening.match(regex);
    if (found) return Number(found[1]);
  }
  return null;
}

/**
 * One row per language, framework or platform (the skills whose years change the fit) in any of the resumes:
 * { skill, years (the most any version shows in dated jobs, 0 = none), where: [the jobs' first lines], basic, actual
 * (the user's own number or null) }. Most years first. [] when no resume has dated jobs. `removed`: a Set of skills the
 * user took off (removedSkills in lib/skills.js), left out.
 */
export function experienceRows(resumes = [], actual = {}, removed = new Set()) {
  const depths = resumes.map(({ text = "" }) => skillDepth(text)).filter(({ dated }) => dated);
  const rows = new Map();
  for (const depth of depths) {
    for (const skill of [...Object.keys(depth.years), ...depth.listed]) {
      if (!isMain([skill]) || removed.has(skill)) continue;
      const row = rows.get(skill) ?? { skill, years: 0, where: [], basic: false, actual: null };
      const years = depth.years[skill] ?? 0;
      if (years > row.years) Object.assign(row, { years, where: depth.where[skill] ?? [] });
      if (depth.basic.includes(skill)) row.basic = true;
      rows.set(skill, row);
    }
  }
  for (const row of rows.values()) {
    if (row.years) row.basic = false;
    const own = actual?.[row.skill];
    if (typeof own === "number" && own >= 0) row.actual = own;
  }
  return [...rows.values()].sort((a, b) => b.years - a.years || a.skill.localeCompare(b.skill));
}

/**
 * Questions about what the resumes leave out, made by rules: [{ id (stable, keys the answer), text, skill? }].
 * - a language/framework/platform named only in the skills list, or marked basic;
 * - a dated job that names no language, framework or platform (in any version);
 * - the opening's years against the years the dated jobs cover;
 * - a skill in the headline with far fewer years in the jobs than the opening claims.
 */
export function experienceQuestions(resumes = [], removed = new Set()) {
  const read = resumes.map(({ text = "" }) => ({ text, depth: skillDepth(text) })).filter(({ depth }) => depth.dated);
  if (!read.length) return [];
  const questions = [];
  const rows = experienceRows(resumes, {}, removed);

  for (const row of rows.filter(({ years }) => !years)) {
    questions.push(row.basic
      ? { id: `basic:${row.skill}`, skill: row.skill, text: `${row.skill} מסומן בקורות החיים כבסיסי. עבדת בו מאז, בעבודה או בפרויקט? מה עשית בו, ובאיזו שנה?` }
      : { id: `listed:${row.skill}`, skill: row.skill, text: `${row.skill} מופיע רק ברשימת הכישורים, ולא באף עבודה. עבדת בו? באיזו עבודה, כמה זמן, ומה עשית בו?` });
  }

  // A job is the same in every version when its years are the same (the Hebrew and English lines differ).
  const jobs = new Map();
  for (const { depth } of read) {
    for (const job of depth.jobs) {
      const key = job.span.map((n) => Math.floor(n)).join("-");
      const named = job.skills.some((skill) => isMain([skill]));
      const seen = jobs.get(key);
      if (!seen) jobs.set(key, { head: job.head, named });
      else seen.named ||= named;
    }
  }
  for (const [key, { head, named }] of jobs) {
    if (!named) questions.push({ id: `bare:${key}`, text: `בשורה "${head}" לא כתובה אף שפת תכנות, פריימוורק או פלטפורמה. במה עבדת שם, ומה בנית?` });
  }

  // The opening against the dates, once (the most years any version claims, the most any version's dates cover).
  const claimed = Math.max(-1, ...read.map(({ text }) => openingYears(text) ?? -1));
  const covered = Math.max(...read.map(({ depth }) => depth.total));
  if (claimed >= 0 && claimed - covered >= 1) {
    questions.push({ id: "total", text: `בפתיחה כתוב ${claimed} שנות ניסיון, והעבודות עם תאריכים מכסות ${yearsInWords(covered)}. מגייס סופר לפי התאריכים. יש עבודה שלא כתובה, או תאריך שלא מדויק?` });
  }

  // A skill the headline leads with, thin in the jobs.
  const claim = claimed >= 0 ? claimed : covered;
  const asked = new Set();
  for (const { text, depth } of read) {
    for (const skill of findSkills(text.split("\n").filter((line) => line.trim()).slice(0, 4).join("\n"))) {
      if (!isMain([skill]) || asked.has(skill) || removed.has(skill)) continue;
      const years = Math.max(0, ...read.map((other) => other.depth.years[skill] ?? 0));
      if (!years || claim - years < 2) continue; // none at all is asked above
      asked.add(skill);
      questions.push({ id: `headline:${skill}`, skill, text: `בכותרת כתוב ${skill}, אבל לפי העבודות יש בו ${yearsInWords(years)}. עבדת בו גם בעבודות אחרות? באילו, ומה עשית בו?` });
    }
  }
  return questions;
}

/** The prompt for one resume line from one answer (ai: Chrome's model, English only, see experience-panel.js). */
export function linePrompt(question, answer) {
  return `Write ONE line for the experience section of a resume, in English, from the candidate's answer below.
Use only facts the answer states. Never add a technology, number, year, company or result that it doesn't state. No "I". At most 25 words.
If the answer says the candidate did not do it, write exactly: NONE

Question: ${question}
Answer: ${answer}`;
}
