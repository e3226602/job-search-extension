// The requirements of a job, as its posting lists them: the lines under "דרישות" / "Requirements",
// and apart the advantages ("יתרון", "Nice to have"). Plain text work, no AI.

// A line that opens a part of the posting. Requirements:
const MUST = /^(?:דרישות(?:\s+(?:התפקיד|המשרה|חובה|סף|ה?ידע))?|כישורים(?:\s+נדרשים)?|מה (?:אנחנו מחפשים|את צריכה|צריך|נדרש)|מי (?:את|אתה|את\/ה)|(?:key |minimum |basic |required |job )?(?:requirements?|qualifications?)|what (?:you(?:'ll| will)? need|we(?:'re| are) looking for|you bring)|who you are|about you|you (?:have|bring|are)|must[- ]haves?|skills(?: (?:and|&) experience)?|experience|requirements? and qualifications)$/i;
// Advantages, not required:
const BONUS = /^(?:יתרונ(?:ות|ות נוספים)|יתרון|(?:it'?s a |a )?(?:big )?(?:plus|bonus)(?:es)?|nice[- ]to[- ]haves?|(?:preferred|desired|additional) (?:qualifications?|skills|requirements?)|advantages?|bonus points?)$/i;
// Other parts, which end the requirements:
const OTHER = /^(?:תיאור(?:\s+(?:התפקיד|המשרה))?|תחומי אחריות|מה (?:תעשי|תעשה|תעשו|בתפקיד)|(?:על|אודות) (?:החברה|התפקיד|הצוות)|(?:מה )?אנחנו מציעים|תנאים|הטבות|היקף(?:\s+משרה)?|מיקום|שעות(?:\s+עבודה)?|responsibilities|(?:key )?duties|what you(?:'ll| will) do|the role|about (?:us|the (?:role|team|company|job))|(?:what )?we offer|benefits|perks|why (?:join|us)|location|the team|(?:our |the )?hiring process|equal opportunity.*)$/i;

const header = (line) => {
  const text = line.replace(/^[#*\s]+|[*\s]+$/g, "").replace(/[:：\-–]+$/, "").trim();
  return text.length <= 60 ? text : "";
};
const BULLET = /^\s*(?:[-–•*·▪●◦✓✔➢➤>]|\d{1,2}[.)])\s*/;
// What boards add to every posting, sometimes on the same line as the last requirement.
const BOILERPLATE = /\s*(?:\*?\s*)?(?:ה?משרה (?:מס\S*\s*[#:]?\s*\d+\s*)?(?:מיועדת|פונה)[^.]*(?:כאחד|ולגברים|ולנשים)\.?|this (?:position|job) is open to all[^.]*\.?|equal opportunity employer[^.]*\.?)\s*/gi;
// The page's own lines after the requirements, not requirements (svt.jobs, 28.12.2026: the site's address, the
// recruiter's email and the apply button counted as missing musts): a job number, an address, contact.
const NOT_A_REQUIREMENT = [
  /^(?:מספר\s+(?:ה)?משרה|(?:ה)?משרה\s+מס\S*|קוד\s+(?:ה)?משרה|job\s*(?:id|number|no\.?|code))\s*[:#-]*\s*[#A-Z]*[\d-]+\W*$/i,
  /^[#\s]*\d{4,}\W*$/, // the number alone
  /^(?:https?:\/\/|www\.)\S+$/i,
  /[\w.+-]+@[\w-]+\.[a-z]/i,
];
// The apply button: past it come the form's fields and the site's footer ("שם מלא", "הצהרת נגישות").
const APPLY = /^(?:ל?הגשת (?:מועמדות|קורות חיים)|ל?שליחת (?:קורות חיים|קו["״]?ח)|apply(?: now| here| for this job)?)[^\p{L}\p{N}]*$/iu;
const clean = (line) => line.replace(BOILERPLATE, " ").replace(BULLET, "").replace(/\s+/g, " ").trim();
// A line under a requirements header that still says "an advantage" belongs with the advantages.
const SAYS_BONUS = /יתרון|advantage|\bplus\b|nice to have|preferred|bonus/i;
// A header the lists above don't know ("Required Skills & Qualifications:"), by its words; any other short
// line ending in ":" inside a part is a sub-header ("Technical skills:"), not a requirement.
const MUST_WORDS = /requir|qualif|skills|דריש|כישור/i;
// The posting moves on: "Job Location: Tel Aviv", a diversity statement, pay and benefits, the hiring process.
const MOVES_ON = /^(?:(?:full|part)[- ]time\s+)?(?:job\s+)?location\s*[:：]|^(?:מיקום|היקף)(?:\s+(?:המשרה|העבודה|משרה))?\s*[:：]|\b(?:diversity|inclusion|equal opportunit|compensation|base salary|benefits|our (?:typical )?(?:hiring |interview )?process)\b|שוויון הזדמנויות/i;

/**
 * { must: [line], bonus: [line], guessed } from a posting's text. `guessed`: no requirements header
 * was found, so the lines are those that sound like requirements ("ניסיון", "experience", "תואר").
 */
export function requirementsOf(text) {
  const must = [];
  const bonus = [];
  let part = null; // "must", "bonus" or null
  for (const raw of (text ?? "").split("\n")) {
    const line = raw.trim();
    if (!line) continue;
    const head = header(line);
    if (head && MUST.test(head)) { part = "must"; continue; }
    if (head && BONUS.test(head)) { part = "bonus"; continue; }
    if (head && OTHER.test(head)) { part = null; continue; }
    if (head && /[:：]\s*$/.test(line) && MUST_WORDS.test(head)) { part = SAYS_BONUS.test(head) ? "bonus" : "must"; continue; }
    // Without the marks of bold text: "*מיקום:** בני ברק".
    if (MOVES_ON.test(line.replace(/\*+/g, "").trim())) { part = null; continue; }
    if (part && head && /[:：]\s*$/.test(line)) continue;
    // "דרישות: ניסיון של 3 שנים..." on one line.
    const inline = line.match(/^(דרישות[^:]{0,20}|requirements|qualifications|יתרון|יתרונות|nice to have|advantage)\s*[:：]\s*(.{3,})$/i);
    if (inline) {
      part = BONUS.test(inline[1]) ? "bonus" : "must";
      (part === "bonus" ? bonus : must).push(...inline[2].split(/\s*[;•]\s*/).map(clean).filter((item) => item.length > 2));
      continue;
    }
    if (!part) continue;
    const item = clean(line);
    if (APPLY.test(item)) { part = null; continue; }
    if (item.length < 3 || item.length > 400 || NOT_A_REQUIREMENT.some((regex) => regex.test(item))) continue;
    (part === "bonus" || SAYS_BONUS.test(item) ? bonus : must).push(item);
  }
  if (must.length || bonus.length) return { must: unique(must).slice(0, 20), bonus: unique(bonus).slice(0, 12), guessed: false };

  // No header: the lines that read like requirements.
  const CUE = /ניסיון|היכרות|ידע ב|שליטה ב|תואר|הנדסאי|יכולת|experience (?:with|in)|years? of|knowledge of|familiar(?:ity)? with|proficien|degree|ability to|strong .+ skills/i;
  const lines = (text ?? "").split("\n").map(clean).filter((line) => line.length >= 8 && line.length <= 300 && CUE.test(line));
  return {
    must: unique(lines.filter((line) => !SAYS_BONUS.test(line))).slice(0, 12),
    bonus: unique(lines.filter((line) => SAYS_BONUS.test(line))).slice(0, 8),
    guessed: true,
  };
}

const unique = (lines) => [...new Set(lines)];
