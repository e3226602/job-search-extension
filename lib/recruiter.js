// A recruiter's first look at a resume against a posting, in one number and one answer (her plan, 16.12.2026, in
// HANDOFF-scoring.md). Nothing here knows the user: it works from the posting's facts (lib/matcher.js extractFacts),
// the skills of the resume chosen for it, and the settings, so it fits anyone's resume.
//
// The number is a FIT: the weighted share of the posting's must requirements the resume meets. It is not a chance of
// being called back (her point: "if one resume in a hundred gets a call, the fit is not 1%"), and it is never
// recalibrated by results.
//   - each requirement group weighs by its kind (lib/skills.js weightOf): a programming language 3, a framework or
//     platform 2.5, a field 2, a tool 1, a way of working or a spoken language 0.5;
//   - have = all of it; similar (lib/skills.js similarTo) = 0.6 of it, 0.4 when the job centres on it; missing = 0;
//   - an advantage the resume has adds a little (never takes off);
//   - years: 1 short costs nothing, 2 a little, 3-4 a lot; 5 or more, or under half of what is asked, rules out.
// The answer: yes, a rewrite first, a low chance, no (with its reason), or unknown (too little to judge).
// The place and the user's wishes are not here: they are tags and order only (lib/matcher.js rank).
import { yearsInWords } from "./depth.js";
import { familyOf, isMain, similarTo, weightOf } from "./skills.js";

const SIMILAR_VALUE = 0.6;
const SIMILAR_CORE_VALUE = 0.4;
const BONUS_EACH = 1.5;
const BONUS_MAX = 5;
const AI_LINES_MAX = 4;
const DEGREE_WEIGHT = 2.5; // an academic degree the posting asks for, like a platform // lines the AI found missing or partly met, beyond what the skills already count

export const YES_FROM = 80;
export const REWRITE_FROM = 60;
export const LOW_FROM = 40;

/**
 * Each of the posting's skill groups against the resume: "have", "similar" (something a recruiter accepts instead:
 * Java for C#, Azure for AWS) or "missing", with its weight in the match.
 */
export function groupStatus(groups, owned) {
  return groups.map(({ names, weight, core, inTitle, alt }) => {
    const label = names.join(" / ");
    const base = { label, names, required: weight > 1, w: weightOf(names), core: Boolean(core), inTitle: Boolean(inTitle), main: isMain(names), alt: alt ?? null };
    if (names.some((name) => owned.has(name))) return { ...base, status: "have" };
    const similar = [...owned].find((have) => names.some((wanted) => similarTo(have, wanted)));
    if (similar) return { ...base, status: "similar", similar };
    return { ...base, status: "missing" };
  });
}

/** The share of the must requirements met, 0-1, for choosing between resumes. */
export function shareOf(statuses) {
  let total = 0;
  let earned = 0;
  for (const item of statuses) {
    if (!item.required) continue;
    total += item.w;
    earned += item.w * valueOf(item);
  }
  return total ? earned / total : 0;
}

const valueOf = ({ status, core }) => (status === "have" ? 1 : status === "similar" ? (core ? SIMILAR_CORE_VALUE : SIMILAR_VALUE) : 0);

// Depth (her idea, 22.12.2026): a recruiter counts the years of the jobs where a language or platform was used, not
// its place in the skills list. Only main requirements (a language, framework or platform), and only when the resume
// has dated jobs to go by (lib/depth.js).
const LISTED_VALUE = 0.6; // named only in the skills list, or marked "basic"
/**
 * The share of a main requirement the resume's depth allows, with a note for the card and a reason. `actual`: years
 * the user wrote by hand for a skill ("בפועל" under the resumes, experience-panel.js), { skill: years }. Those count
 * for the share; when the resume shows less and that costs here, a warning says what a recruiter will see.
 */
function depthOf(item, facts, depth, actual) {
  if (!depth?.dated || item.status !== "have" || !item.main) return { factor: 1 };
  const inResume = Math.max(0, ...item.names.map((name) => depth.years[name] ?? 0));
  const told = item.names.map((name) => actual?.[name]).filter((n) => typeof n === "number" && n >= 0);
  if (!told.length) return depthBy(item, facts, depth, inResume);
  const fixed = Math.max(...told);
  const own = depthBy(item, facts, depth, fixed, true);
  const seen = depthBy(item, facts, depth, inResume);
  if (fixed <= inResume || seen.factor >= own.factor) return own;
  const basic = item.names.some((name) => depth.basic.includes(name));
  const shows = inResume ? `${yearsInWords(inResume)} בעבודה עם ${item.label}` : basic ? `ש-${item.label} מסומן כבסיסי` : `את ${item.label} ברשימת הכישורים בלבד`;
  return { ...own, warn: true, note: `בפועל ${yearsInWords(fixed)}, בקורות החיים ${inResume ? yearsInWords(inResume) : "לא בעבודה"}`,
    reason: [own.reason, `לפי מה שכתבת יש לך ${yearsInWords(fixed)} ב-${item.label}, אבל מגייס יראה בקורות החיים רק ${shows}.`].filter(Boolean).join(" "),
    tip: `כדאי לכתוב בקורות החיים באילו עבודות עבדת ב-${item.label}, כדי שמגייס יראה ${yearsInWords(fixed)} ולא ${inResume ? yearsInWords(inResume) : "רק שם ברשימה"}.` };
}
/** depthOf for `has` years in the skill (0 = only listed or basic); `told`: the years are the user's own. */
function depthBy(item, facts, depth, has, told = false) {
  if (!has && told) return { factor: LISTED_VALUE, has, note: "לפי מה שכתבת, לא בעבודה", reason: `לפי מה שכתבת, לא עבדת ב-${item.label} בעבודה.`, tip: null };
  if (!has) {
    const basic = item.names.some((name) => depth.basic.includes(name));
    return { factor: LISTED_VALUE, has, note: basic ? "מסומן כבסיסי" : "רק ברשימת הכישורים",
      reason: basic ? `בקורות החיים ${item.label} מסומן כבסיסי.` : `בקורות החיים ${item.label} מופיע רק ברשימת הכישורים, ולא באף עבודה.`,
      tip: basic ? null : `אם עבדת ב-${item.label}, כדאי לכתוב באיזו עבודה: מגייס סופר שנים לפי הניסיון, לא לפי רשימת הכישורים.` };
  }
  // Years asked in this skill ("5+ years with C#"); for what the job centres on, the job's years as well, but only a
  // big gap counts there, since "5 years of experience" is often the whole career.
  const asked = Math.max(0, ...item.names.map((name) => facts.skillYears?.[name] ?? 0));
  const need = asked || (item.core ? facts.years || 0 : 0);
  const gap = Math.round(need - has);
  if (!need || gap <= (asked ? 1 : 2)) return { factor: 1, has };
  const factor = gap <= 2 ? 0.8 : gap <= 4 ? 0.6 : 0.4;
  return { factor, has, note: `${yearsInWords(has)} מתוך ${need}`,
    reason: `נדרשות ${need} שנים ב-${item.label}, ${told ? "ולפי מה שכתבת יש לך" : "ובקורות החיים יש"} ${yearsInWords(has)} בעבודה עם ${item.label}.`,
    tip: told ? null : `אם עבדת ב-${item.label} בעוד עבודות, כדאי לכתוב את זה בשורות שלהן.` };
}
const round5 = (n) => Math.max(0, Math.min(100, Math.round(n / 5) * 5));
const points = (n) => String(Math.round(n * 10) / 10);

// A lead job that is technical, not managing people: a doubt, not a "no".
const TECH_LEAD = /tech(?:nical)?\s*lead|lead\s+(?:developer|engineer|architect|programmer)|מוביל(?:\/?ה|ת)?\s+טכנולוג/i;
const TEAM_LEAD = /team\s*lead|group\s*lead|ראש(?:\/?ת)?\s*(?:צוות|קבוצה)|ר"צ/i;

const DEGREE = /degree|b\.?sc|m\.?sc|b\.?a\b|bachelor|master|ph\.?d|תואר|הנדסאי/i;
const CLEARANCE = /clearance|סיווג|certificat|תעודת|תעודה|הסמכה/i;
const MANDATORY = /חובה|must|required|mandatory|הכרחי/i;

/**
 * The screening. `input`: { title, facts, role (100/80/60/0, or null for a title of an unknown kind), statuses
 * (groupStatus of the chosen resume), profileYears (or null), leads (the resume shows leading people),
 * ai: { missing, partly } (lines the AI found, after the card's check, see withAiLines), depth (lib/depth.js skillDepth
 * of the chosen resume, or null), degree (the resumes show an academic degree: true / false / null), actual (years the
 * user wrote by hand per skill, settings.skillActual, or null) }.
 * Returns { verdict, fit (or null), knock, reasons, tips, rows, input }.
 */
export function judge(input) {
  const { title = "", facts, role, statuses, profileYears, leads, ai, depth, degree, actual } = input;
  const knock = []; // each alone makes it a "no"
  const reasons = [];
  const tips = [];
  let cap = "yes"; // the best answer the job can get

  const lower = (to) => {
    const order = ["yes", "rewrite", "low"];
    if (order.indexOf(to) > order.indexOf(cap)) cap = to;
  };

  // The must requirements, as weighed.
  const must = statuses.filter(({ required }) => required).map((item) => {
    const deep = depthOf(item, facts, depth, actual);
    return { ...item, deep, value: valueOf(item) * deep.factor };
  });
  // "Java/Kotlin or ... .NET" (groups sharing `alt`): the best of them counts for each.
  for (const item of must) {
    if (item.alt == null) continue;
    const best = must.filter(({ alt }) => alt === item.alt).reduce((a, b) => (b.value > a.value ? b : a), item);
    // Fully met by the other: met; partly (a "basic" one, say): like a similar skill.
    if (best !== item && best.value > item.value) {
      Object.assign(item, { value: best.value, status: best.value >= 1 ? "have" : "similar", similar: best.label, via: best.label, deep: { factor: 1 } });
    }
  }
  for (const item of must) if (item.deep.reason) {
    // What the job centres on, thin in the resume ("JAVA בכיר", 5 years asked, 2 had): not a plain yes.
    if (item.core && item.deep.factor <= 0.4) lower("low");
    else if (item.core && item.deep.factor <= 0.6) lower("rewrite");
    reasons.push(item.deep.reason);
    if (item.deep.tip) tips.push(item.deep.tip);
  }
  const technical = must.filter(({ w }) => w >= 1);
  let total = 0;
  let earned = 0;
  const rows = []; // how the number was made, for the card
  for (const item of must) {
    total += item.w;
    earned += item.w * item.value;
    rows.push({ label: item.label, w: item.w, got: item.w * item.value, status: item.status, similar: item.similar, core: item.core,
      note: item.via ? `מספיק אחד מהם: יש ${item.via}` : item.deep.note ?? "" });
  }
  // An academic degree the posting asks for, against the resume (lib/depth.js degreeOf). Only when the resume shows
  // it has none (a practical engineer's diploma); unknown → a word only.
  const noDegree = Boolean(facts.degree) && degree === false;
  if (noDegree) {
    const got = facts.degree === "must" ? 0 : DEGREE_WEIGHT * SIMILAR_VALUE;
    total += DEGREE_WEIGHT;
    earned += got;
    rows.push({ label: facts.degree === "must" ? "תואר אקדמי (חובה)" : "תואר אקדמי או מקביל", w: DEGREE_WEIGHT, got, status: got ? "partly" : "missing",
      note: got ? "יש הנדסאות" : "חסר" });
    if (facts.degree === "must") knock.push("המשרה דורשת תואר אקדמי כחובה, ובקורות החיים אין תואר אקדמי.");
    else {
      lower("rewrite");
      reasons.push("המשרה מבקשת תואר אקדמי או מקביל לו. בלי תואר, צריך שהניסיון ייראה שקול לו.");
      tips.push("כדאי שהניסיון וההנדסאות יופיעו בבירור, כדי שייקראו כ\"מקביל\" לתואר.");
    }
  } else if (facts.degree === "must" && degree == null) reasons.push("המשרה דורשת תואר אקדמי כחובה.");
  // Lines the AI found missing or partly met that no skill above counts: one tool's weight each.
  // A degree already counted above is not counted again from the AI's lines.
  const aiAll = (ai?.missing ?? []).filter((line) => !(noDegree && DEGREE.test(line)));
  const aiMissing = aiAll.filter((line) => !(MANDATORY.test(line) && (DEGREE.test(line) || CLEARANCE.test(line))));
  const mandatory = aiAll.filter((line) => MANDATORY.test(line) && (DEGREE.test(line) || CLEARANCE.test(line)));
  // A mandatory degree or clearance rules the job out below, and is missing in the number too (else "100%, not a fit").
  const aiLines = [...mandatory, ...aiMissing].map((line) => ({ line, value: 0 })).concat((ai?.partly ?? []).map((line) => ({ line, value: SIMILAR_VALUE }))).slice(0, AI_LINES_MAX);
  for (const { line, value } of aiLines) {
    total += 1;
    earned += value;
    rows.push({ label: line, w: 1, got: value, status: value ? "partly" : "missing", ai: true });
  }
  for (const line of mandatory) knock.push(`לפי בדיקת ה-AI נדרש כחובה: ${line}, ואין את זה בקורות החיים.`);

  // Advantages the resume has add a little.
  const bonusHave = statuses.filter(({ required, status }) => !required && status === "have");
  const bonus = Math.min(BONUS_MAX, bonusHave.length * BONUS_EACH);

  // Years. Often flexible (a place asking for 8 may take 6): what counts is how many are missing. Early in a
  // career the same years weigh more, so less than half of what is asked rules out too.
  let yearsCut = 0;
  const need = facts.years || 0;
  const known = profileYears !== null && profileYears !== undefined && profileYears !== "";
  if (need && known && Number(profileYears) < need) {
    const has = Number(profileYears);
    const gap = need - has;
    const said = `נדרשות ${need} שנות ניסיון, ויש ${has}.`;
    if (gap >= 5 || has < need / 2) {
      yearsCut = 25;
      knock.push(`${said} ${gap === 1 ? "שנה אחת" : `${gap} שנים`} פחות מהנדרש, ובפער כזה מגייסים מסננים.`);
    } else if (gap >= 3) {
      yearsCut = 15;
      lower("low");
      reasons.push(`${said} פער של ${gap} שנים: יש מקומות שיתפשרו, אבל רבים יסננו.`);
      tips.push("כדאי להבליט בקורות החיים את היקף האחריות והמערכות שבנית, כדי שהניסיון ייראה מלא.");
    } else if (gap >= 2) {
      yearsCut = 5;
      reasons.push(`${said} פער של שנתיים, שבהרבה מקומות מתקבל.`);
      tips.push("כדאי להבליט בקורות החיים את היקף האחריות והמערכות שבנית, כדי שהניסיון ייראה מלא.");
    }
  } else if (need && !known) {
    reasons.push(`נדרשות ${need} שנות ניסיון, ולא ידוע כמה יש לך. אפשר לכתוב את זה בהגדרות.`);
  }

  // The kind of job.
  if (role === 0) knock.push("התפקיד בתחום אחר מזה שבקורות החיים.");
  else if (role === 60) {
    lower("low");
    reasons.push("התפקיד בתחום שכן, לא באותו תחום. מגייס יחפש ניסיון ישיר בתחום הזה.");
    tips.push("אם יש לך ניסיון ישיר בתחום הזה, כדאי שיופיע בכותרת קורות החיים ובשורות הראשונות.");
  }

  // Leading people.
  if (!leads && (facts.level === "manager" || facts.level === "lead")) {
    if (facts.level === "lead" && TECH_LEAD.test(title) && !TEAM_LEAD.test(title)) {
      lower("low");
      reasons.push("זה תפקיד של הובלה טכנית, ובקורות החיים לא מופיעה הובלה.");
    } else knock.push("זה תפקיד של ניהול אנשים, ובקורות החיים לא מופיעה הובלה של אנשים.");
    tips.push("אם הובלת אנשים (חניכה, הובלה מקצועית של צוות קטן), כדאי לכתוב את זה במפורש.");
  }

  // What the job centres on (the title, or the first requirement line).
  for (const item of must.filter(({ core }) => core)) {
    if (item.status === "missing" && item.main) {
      knock.push(`המשרה מתמקדת ב-${item.label}, ואין את זה בקורות החיים וגם לא משהו דומה.`);
      tips.push(`כדאי להגיש רק אם יש לך ניסיון אמיתי ב-${item.label} שלא כתוב בקורות החיים, ואז להוסיף אותו.`);
    } else if (item.status === "similar") {
      lower("rewrite");
      reasons.push(`המשרה מתמקדת ב-${item.label}. יש לך ${item.similar}, שזה דומה, אבל מגייס יחפש את ${item.label} עצמו.`);
      tips.push(`כדאי להציג את הניסיון ב-${item.similar} כקרוב ל-${item.label}, ולכתוב אם עבדת עם ${item.label} ולו מעט.`);
    }
  }
  // The other requirements.
  const side = must.filter(({ core }) => !core);
  const missing = side.filter(({ status }) => status === "missing");
  const similar = side.filter(({ status }) => status === "similar");
  const languages = missing.filter(({ names }) => names.some((name) => familyOf(name) === "language"));
  if (missing.length) reasons.push(`${missing.length === 1 ? "דרישת חובה אחת חסרה" : `${missing.length} דרישות חובה חסרות`}: ${missing.slice(0, 5).map(({ label }) => label).join(", ")}.`);
  for (const { label } of languages) reasons.push(`חסרה שפת התכנות ${label}, ואין שפה דומה בקורות החיים. זה פער משמעותי.`);
  if (missing.length) tips.push(`אם יש לך ניסיון ב-${missing.slice(0, 3).map(({ label }) => label).join(", ")}, כדאי לכתוב אותו במפורש בקורות החיים.`);
  if (similar.length) {
    reasons.push(`יש ניסיון דומה במקום: ${similar.slice(0, 3).map(({ label, similar: have }) => `${label} (יש: ${have})`).join(", ")}. על זה אפשר לגשר.`);
    tips.push(`כדאי לכתוב בקורות החיים את ${similar.slice(0, 3).map(({ similar: have }) => have).join(", ")} כך שיהיה ברור שזה אותו סוג ניסיון.`);
  }
  if (aiMissing.length) reasons.push(`לפי בדיקת ה-AI חסר גם: ${aiMissing.slice(0, 3).join("; ")}.`);

  // Too little to judge: no technical requirement at all, or under 3 and no years asked. With 1-2 requirements one of
  // them decides everything (5% for one missing line), so the advantages the resume has count in full beside them:
  // they still only raise the number.
  const thin = technical.length < 3;
  const extra = thin ? bonusHave.reduce((sum, { w }) => sum + w, 0) : 0;
  if (thin) for (const item of bonusHave) rows.push({ label: `${item.label} (יתרון)`, w: item.w, got: item.w, status: "have" });
  const fit = technical.length === 0 || (thin && !need) ? null : round5(((earned + extra) / (total + extra)) * 100 + (thin ? 0 : bonus) - yearsCut);

  let verdict;
  if (knock.length) verdict = "no";
  else if (fit === null) {
    // No number, but what is known still counts: years 3-4 short, a neighbouring field (Dropbox: 9 years asked, 6 had).
    verdict = cap === "low" ? "low" : "unknown";
    reasons.unshift("המודעה מפרטת מעט מדי דרישות כדי לחשב אחוז התאמה. כדאי לקרוא אותה.");
  } else {
    verdict = fit >= YES_FROM ? "yes" : fit >= REWRITE_FROM ? "rewrite" : fit >= LOW_FROM ? "low" : "no";
    if (verdict === "no") knock.push(`קורות החיים עונים רק על ${fit}% מדרישות החובה.`);
    if (thin) {
      lower("rewrite");
      reasons.push("המודעה מפרטת מעט דרישות, ולכן קשה לדעת בוודאות.");
    }
    const order = ["yes", "rewrite", "low", "no"];
    if (order.indexOf(cap) > order.indexOf(verdict)) verdict = cap;
  }

  return { verdict, pass: verdict === "yes" || verdict === "rewrite", fit, knock, reasons, tips: [...new Set(tips)].slice(0, 4),
    rows, bonus: thin ? 0 : bonus, bonusCount: bonusHave.length, yearsCut, input };
}

/**
 * Where the job goes among the cards (panel.js decks, the badge, automatic applying): its fit when the answer is
 * yes or a rewrite; under the minimum when it is a low chance, unknown or no. A "no" stays in "worth a look"
 * (at its bottom, lib/matcher.js rank) rather than disappearing, so a misread skill can't hide a job.
 */
export function deckScore(screen, minScore = 65) {
  const min = Number(minScore) || 65;
  if (screen.verdict === "yes" || screen.verdict === "rewrite") return screen.fit;
  if (screen.verdict === "low") return Math.min(screen.fit ?? min - 10, min - 1);
  if (screen.verdict === "unknown") return min - 10;
  return Math.min(screen.fit ?? min - 15, min - 15);
}

/**
 * The screening after the AI read each requirement line (ai-panel.js withAi): the lines it found missing or partly
 * met (as shown), not ones the skills already count. Counted once, in the same number; a degree, certificate or
 * clearance written as a must rules out.
 */
export function withAiLines(screen, { missing, partly }) {
  if (!screen || (!missing.length && !partly.length)) return screen;
  return judge({ ...screen.input, ai: { missing, partly } });
}

/**
 * How the number was made, for the card: { label (the requirement, as written), note ("דומה: Azure"), points
 * ("1.5 מתוך 2.5"), status }.
 */
export function rowsInWords(screen) {
  const lines = screen.rows.map(({ label, w, got, status, similar, note }) => ({ label,
    note: note ? note : status === "similar" ? `דומה: ${similar}` : status === "partly" ? "חלקית, לפי ה-AI" : status === "missing" ? "חסר" : "",
    points: `${points(got)} מתוך ${points(w)}`, status }));
  if (screen.bonus) lines.push({ label: `יתרונות שיש לך (${screen.bonusCount})`, note: "", points: `‎+${points(screen.bonus)}`, status: "have" });
  if (screen.yearsCut) lines.push({ label: "שנות ניסיון", note: "", points: `‎−${screen.yearsCut}`, status: "missing" });
  return lines;
}
