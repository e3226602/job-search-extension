import { termsRegex } from "./text.js";

// Staffing and IT-services companies whose postings include placements in government ministries.
// Each was checked in December 2026 and had such postings. `inText` holds names that are safe
// to look for in the body of a posting; short or common names are matched only as the company.
// `alsoEmployer`: an IT company that also hires for itself (some are on the Haredi sheet). It counts as an
// agency only when the posting is for a client, a ministry or a government body (`forClient`).
export const AGENCIES = [
  { name: "Matrix", names: ["Matrix", "מטריקס", "Talpiot"], inText: ["מטריקס", "Matrix IT"], domain: "matrix.co.il", careers: "https://www.matrix.co.il/jobs/" },
  { name: "ONE", names: ["ONE", "One Technologies", "וואן"], inText: ["One Technologies", "וואן טכנולוגיות", "ONE TALDOR"], domain: "one1.co.il", careers: "https://www.one1.co.il/careers/" },
  { name: "Aman", names: ["Aman", "אמן", "א.מ.ן", "Aman Computers"], inText: ["Aman Group", "Aman Computers", "א.מ.ן מחשבים", "אמן מחשבים"], domain: "aman.co.il", careers: "https://www.aman.co.il/careers/" },
  { name: "SQLink", names: ["SQLink"], inText: ["SQLink"], domain: "sqlink.com", careers: "https://www.alljobs.co.il/Employer/HP/default.aspx?cid=62301" },
  { name: "תגבור", names: ["תגבור", "תיגבור", "Tigbur"], inText: ["תגבור", "תיגבור", "Tigbur"], domain: "tigbur.co.il", careers: "https://tigbur.co.il/%D7%9C%D7%95%D7%97-%D7%9E%D7%A9%D7%A8%D7%95%D7%AA-%D7%A8%D7%90%D7%A9%D7%99/" },
  // Seen in her jobs on 15.12.2026, posting for government bodies ("למשרד ממשלתי", "רמה ד (ח)").
  { name: "יונילינק", names: ["יונילינק", "Unilink"], inText: ["יונילינק", "Unilink"], domain: "unilink.co.il", careers: "https://www.unilink.co.il/%D7%A7%D7%A8%D7%99%D7%99%D7%A8%D7%94" },
  { name: "HMS", names: ["HMS", "הלפרין יועצים"], inText: ["הלפרין יועצים"], domain: "hms.co.il", careers: "https://hms.co.il/he/careers/" },
  { name: "Experis", names: ["Experis", "אקספריס"], inText: ["Experis"], domain: "experis.co.il", careers: "https://experis.co.il/careers" },
  { name: "AMANET", names: ["AMANET", "אמנת"], inText: ["AMANET"], domain: "amanet.co.il", careers: "https://www.amanet.co.il/career/" },
  { name: "Malam Team", names: ["Malam", "MalamTeam", "מלם"], inText: ["Malam Team", "MalamTeam", "מלם תים"], domain: "malamteam.com", alsoEmployer: true },
  { name: "Consist", names: ["Consist", "קונסיסט"], inText: ["קונסיסט"], domain: "consist.co.il", careers: "https://www.consist.co.il/jobs/", alsoEmployer: true },
  // Ness's subsidiary; posts for ministries ("למשרד החוץ בירושלים"). Added 16.12.2026.
  { name: "G-NESS", names: ["G-NESS", "G-Ness", "GNESS", "ג'י נס", "ג'י-נס", "ג׳י נס"], inText: ["G-NESS"], domain: "g-ness.co.il", careers: "https://g-ness.co.il/%D7%9E%D7%A9%D7%A8%D7%95%D7%AA/", alsoEmployer: true },
  { name: "Ness", names: ["Ness Technologies", "נס טכנולוגיות"], inText: ["Ness Technologies", "נס טכנולוגיות"], domain: "ness-tech.co.il", careers: "https://www.ness-tech.co.il/careers/", alsoEmployer: true },
  { name: "Bynet", names: ["Bynet", "בינת"], inText: ["בינת מערכות"], domain: "bynet.co.il", careers: "https://www.bynet.co.il/career/open-positions/", alsoEmployer: true },
  { name: "Logica-IT", names: ["Logica-IT", "Logica IT", "Logica"], inText: ["Logica-IT", "Logica IT"], domain: "logica-it.com", careers: "https://logica-it.com/jobs/", alsoEmployer: true },
  { name: "Razel", names: ["Razel", "רזאל"], inText: ["רזאל מערכות"], domain: "razel.co.il", careers: "http://www.razel.co.il/html5/?_id=9177&did=8843&G=9177", alsoEmployer: true },
  { name: "Software AG", names: ["Software AG"], inText: ["Software AG"], domain: "", careers: "https://www.drushim.co.il/%D7%93%D7%A8%D7%95%D7%A9%D7%99%D7%9D-9651-software-ag-spl/", alsoEmployer: true },
  // From the employment-terms sheet (lib/terms.js), checked 15.12.2026. Their own careers page, or their page on Drushim when they have none.
  { name: "Yael Software", names: ["יעל תוכנה", "קבוצת יעל", "Yael Software", "Yael Group", "Korentec", "קורנטק"], inText: ["יעל תוכנה", "קבוצת יעל", "Yael Software"], domain: "yaelgroup.com", careers: "https://yaelgroup.com/solution_category/career/", alsoEmployer: true },
  { name: "Elad", names: ["אלעד מערכות", "אלעד תוכנה", "Elad Software", "Elad Systems"], inText: ["אלעד מערכות", "Elad Software", "Elad Systems"], domain: "eladsoft.com", careers: "https://careers.eladsoft.com/", alsoEmployer: true },
  { name: "Prologic", names: ["Prologic", "פרולוגיק", "פרולוג'יק"], inText: ["Prologic", "פרולוגיק", "פרולוג'יק"], domain: "prologic.co.il", careers: "https://www.prologic.co.il/High-tech-jobs", alsoEmployer: true },
  { name: "GAV Systems", names: ["גב מערכות", "GAV Systems"], inText: ["גב מערכות", "GAV Systems"], domain: "gav.co.il", careers: "https://gav.co.il/jobs/", alsoEmployer: true },
  { name: "Peax", names: ["Peax", "הורייזן", "Horizon Technologies"], inText: ["Peax", "הורייזן טכנולוגיות", "Horizon Technologies"], domain: "peax.co.il", careers: "https://peax.co.il/en/careers/", alsoEmployer: true },
  { name: "TCM", names: ["TCM טכנולוגיות", "TCM Technologies"], inText: ["TCM טכנולוגיות", "TCM Technologies"], domain: "tcm.co.il", careers: "https://tcm.co.il/jobs/", alsoEmployer: true },
  { name: "Sysnet", names: ["סיסנט", "סיסנת"], inText: ["סיסנת תוכנה"], domain: "", careers: "https://www.amanet.co.il/career/", alsoEmployer: true },
  { name: "ComBlack", names: ["קומבלק", "ComBlack"], inText: ["קומבלק", "ComBlack"], domain: "", careers: "https://www.drushim.co.il/%D7%93%D7%A8%D7%95%D7%A9%D7%99%D7%9D-937178-comblack/", alsoEmployer: true },
  { name: "Ready Group", names: ["Ready Group", "ריציפ", "רייציפ", "RACHIP"], inText: ["Ready Group", "ריציפ", "רייציפ", "RACHIP"], domain: "readygroup.co.il", careers: "https://readygroup.co.il/careers/", alsoEmployer: true },
  { name: "OZ Software", names: ["עוז תוכנה", "OZ Software"], inText: ["עוז תוכנה", "OZ Software"], domain: "ozsoftware.com", careers: "https://ozsoftware.com/he/careers/", alsoEmployer: true },
  { name: "Top Soft", names: ["טופ סופט", "Top Soft", "TopSoft"], inText: ["טופ סופט", "Top Soft"], domain: "top-soft.co.il", careers: "https://top-soft.co.il/jobs/", alsoEmployer: true },
  { name: "UCL", names: ["UCL", "UCL Group"], inText: ["UCL Group"], domain: "ucl-group.co.il", careers: "https://ucl-group.co.il/career/", alsoEmployer: true },
  { name: "Octali", names: ["אוקטלי", "אוקטאלי", "Octali"], inText: ["אוקטאלי אינטגרציה", "Octali"], domain: "", careers: "https://www.drushim.co.il/%D7%93%D7%A8%D7%95%D7%A9%D7%99%D7%9D-22863-%D7%90%D7%95%D7%A7%D7%98%D7%90%D7%9C%D7%99-%D7%90%D7%99%D7%A0%D7%98%D7%92%D7%A8%D7%A6%D7%99%D7%94/", alsoEmployer: true },
].map((agency) => ({ ...agency, nameRegex: termsRegex(agency.names), textRegex: termsRegex(agency.inText) }));

// Links for the panel: where government jobs are published. Each was checked in December 2026.
export const GOV_LINKS = [
  ["נציבות שירות המדינה: אתר המשרות והמכרזים", "https://merkava.mrp.gov.il/giusp/index.html#/search-results"],
  ["מטריקס: משרות במשרדי ממשלה", "https://www.matrix.co.il/jobs/%D7%9E%D7%A9%D7%A8%D7%95%D7%AA/%D7%9E%D7%A9%D7%A8%D7%93%D7%99-%D7%9E%D7%9E%D7%A9%D7%9C%D7%94/"],
  ["ONE: משרות", "https://www.one1.co.il/careers/"],
  ["אמן: משרות", "https://www.aman.co.il/careers/"],
  ["SQLink: משרות באולג'ובס", "https://www.alljobs.co.il/Employer/HP/default.aspx?cid=62301"],
  ["תגבור: לוח משרות", "https://tigbur.co.il/%D7%9C%D7%95%D7%97-%D7%9E%D7%A9%D7%A8%D7%95%D7%AA-%D7%A8%D7%90%D7%A9%D7%99/"],
  ["יונילינק: קריירה (מפרסמת גם בדרושים וב-AllJobs)", "https://www.unilink.co.il/%D7%A7%D7%A8%D7%99%D7%99%D7%A8%D7%94"],
  ["HMS הלפרין: משרות", "https://hms.co.il/he/careers/"],
  ["Experis: משרות", "https://experis.co.il/careers"],
  ["אמנת (AMANET): קריירה", "https://www.amanet.co.il/career/"],
  ["מנהל הרכש הממשלתי: מכרזים שמשרדי הממשלה מפרסמים לחברות, למשל לשירותי כוח אדם", "https://mr.gov.il/ilgstorefront/he/search/?q=%3AupdateDate%3Aarchive%3Afalse&text=&s=TENDER"],
];

// [name to show, names that appear in postings]
const MINISTRIES = [
  ["משרד ראש הממשלה", ["משרד ראש הממשלה", "Prime Minister's Office"]],
  ["משרד האוצר", ["משרד האוצר", "Ministry of Finance"]],
  ["רשות המסים", ["רשות המסים", "רשות המיסים", "Israel Tax Authority"]],
  ["החשב הכללי", ["החשב הכללי", "אגף החשב הכללי"]],
  ["משרד הביטחון", ["משרד הביטחון", "משרד הבטחון", "Ministry of Defense"]],
  ["משרד החוץ", ["משרד החוץ", "Ministry of Foreign Affairs"]],
  ["משרד המשפטים", ["משרד המשפטים", "Ministry of Justice"]],
  ["רשות האוכלוסין וההגירה", ["רשות האוכלוסין", "Population and Immigration Authority"]],
  ["משרד הפנים", ["משרד הפנים", "Ministry of Interior"]],
  ["משרד הבריאות", ["משרד הבריאות", "Ministry of Health"]],
  ["משרד החינוך", ["משרד החינוך", "Ministry of Education"]],
  ["משרד הרווחה", ["משרד הרווחה", "Ministry of Welfare"]],
  ["המוסד לביטוח לאומי", ["ביטוח לאומי", "National Insurance Institute"]],
  ["משרד העבודה", ["משרד העבודה", "Ministry of Labor"]],
  ["משרד הכלכלה", ["משרד הכלכלה", "Ministry of Economy"]],
  ["משרד התחבורה", ["משרד התחבורה", "Ministry of Transport"]],
  ["משרד התקשורת", ["משרד התקשורת", "Ministry of Communications"]],
  ["משרד האנרגיה", ["משרד האנרגיה", "Ministry of Energy"]],
  ["משרד החקלאות", ["משרד החקלאות", "Ministry of Agriculture"]],
  ["משרד הבינוי והשיכון", ["משרד הבינוי", "משרד השיכון"]],
  ["משרד התיירות", ["משרד התיירות", "Ministry of Tourism"]],
  ["משרד התרבות", ["משרד התרבות"]],
  ["משרד המדע", ["משרד המדע", "Ministry of Science"]],
  ["המשרד להגנת הסביבה", ["המשרד להגנת הסביבה", "Ministry of Environmental Protection"]],
  ["משרד העלייה והקליטה", ["משרד העלייה", "משרד העליה", "משרד הקליטה"]],
  ["המשרד לשירותי דת", ["המשרד לשירותי דת"]],
  ["משרד ירושלים ומורשת", ["משרד ירושלים ומורשת"]],
  ["המשרד לביטחון לאומי", ["המשרד לביטחון לאומי", "המשרד לבטחון לאומי", "המשרד לביטחון פנים"]],
  ["משרד הנגב והגליל", ["משרד הנגב", "משרד לפיתוח הנגב"]],
  ["מערך הדיגיטל הלאומי", ["מערך הדיגיטל"]],
  ["מערך הסייבר הלאומי", ["מערך הסייבר", "National Cyber Directorate"]],
  ["נציבות שירות המדינה", ["נציבות שירות המדינה", "Civil Service Commission"]],
  ["רשות מקרקעי ישראל", ["רשות מקרקעי ישראל"]],
  ["מינהל התכנון", ["מינהל התכנון", "מנהל התכנון"]],
  ["הלשכה המרכזית לסטטיסטיקה", ["הלשכה המרכזית לסטטיסטיקה", "Central Bureau of Statistics"]],
  ["רשות שוק ההון", ["רשות שוק ההון"]],
  ["רשות התחרות", ["רשות התחרות"]],
  ["משטרת ישראל", ["משטרת ישראל", "Israel Police"]],
  ["שירות בתי הסוהר", ["שירות בתי הסוהר"]],
  ["הרשות השופטת", ["הנהלת בתי המשפט", "הרשות השופטת"]],
  ["רשות האכיפה והגבייה", ["רשות האכיפה והגבייה", "רשות האכיפה והגביה"]],
  ["משרד מבקר המדינה", ["משרד מבקר המדינה", "State Comptroller"]],
].map(([name, names]) => ({ name, regex: termsRegex(names) }));

const QUALIFIER = String.raw`(?:פנימי|פומבי|חיצוני|בין[\s-]?משרדי)`;
const NUMBER_WORD = String.raw`מס(?:פר|['׳’]|\.)?`;
// "מכרז מס' 146266", "מכרז פנימי/פומבי 17/2026", "מס' מכרז: 70/26", "Tender No. 146266"
const TENDER = new RegExp(
  String.raw`(?<!\p{L})(?:[ובלה]{0,2}מכרז(?:\s+${QUALIFIER}(?:\s*[/ו]\s*${QUALIFIER})?)?\s*(?:${NUMBER_WORD}\s*)?|${NUMBER_WORD}\s*ה?מכרז\s*|tender\s*(?:no\.?|number|#)?\s*)[:#\-–]?\s*(\d{2,7}(?:\s*[/\-]\s*\d{2,4})?)(?!\d)`,
  "iu",
);
// Words that say the posting itself is for a government body, near its opening. "רמה ד (ח)": a level of the
// government's central tender for outsourced IT workers.
const GOVERNMENT = /(?:משרד|ארגון|גוף|גורם|מוסד|לקוח)\s+(?:ממשלתי|ביטחוני|בטחוני)|רמה\s*[א-ה]['׳]?\s*\(ח\)|משרדי\s+(?:ה)?ממשלה|שירות\s+המדינה|government\s+(?:ministry|office|agency|organization|client)|public\s+sector/i;
// The job is at someone else's: "לארגון גדול בירושלים", "ללקוח שלנו", "for our client". Not "בחברה מובילה",
// which a company says of itself.
const FOR_CLIENT = /(?<![\p{L}])(?:ל|עבור\s+)(?:לקוח|ארגון|גוף|משרד|חברה|מוסד)\s+(?:\S+\s+)?(?:גדול|גדולה|מוביל|מובילה|ממשלתי|ממשלתית|ביטחוני|בטחוני|ציבורי|ציבורית|פיננסי|פיננסית|רפואי|בינלאומי|בינלאומית)(?![\p{L}])|ללקוח|לאחד מלקוחותינו|for (?:our|a) client/iu;
/** Whether a posting's opening says the job is for a client or a government body. */
export const forClient = (opening) => FOR_CLIENT.test(opening) || GOVERNMENT.test(opening) || MINISTRIES.some(({ regex }) => regex.test(opening));
/** Whether a company name is a staffing agency, for this posting: an `alsoEmployer` one only when it posts for a client. */
export const isAgencyName = (name, opening = "") =>
  AGENCIES.some(({ nameRegex, alsoEmployer }) => nameRegex.test(name ?? "") && (!alsoEmployer || forClient(opening)));
// A line about experience asked of the candidate, not about the employer.
const ABOUT_CANDIDATE = /ניסיון|נסיון|יתרון|דרישות|experience|advantage|requirement/i;

// Work that belongs to one ministry, for postings that don't name it. [ministry, strong terms, weaker terms]:
// one strong term, or two terms, make it likely; never certain, so the card says "בסבירות גבוהה".
const HINTS = [
  ["רשות המסים", ["פקיד שומה", "פקידי שומה", "מיסוי מקרקעין", "מס הכנסה", "שעת\"ם"], ["מע\"מ", "מעמ", "שומה", "שומות", "מכס", "החזרי מס"]],
  ["המוסד לביטוח לאומי", ["דמי אבטלה", "קצבאות זקנה", "גמלת הבטחת הכנסה"], ["קצבאות", "קצבה", "גמלאות", "מבוטחים"]],
  ["רשות האוכלוסין וההגירה", ["מרשם האוכלוסין", "ביקורת גבולות"], ["דרכונים", "תעודות זהות", "אשרות", "היתרי עבודה לזרים"]],
  ["הרשות השופטת", ["נט המשפט", "בתי המשפט"], ["שופטים", "תיקי בית משפט"]],
  ["רשות האכיפה והגבייה", ["הוצאה לפועל", "ההוצאה לפועל"], ["גבייה", "חייבים", "עיקולים"]],
  ["משרד הבריאות", ["בתי חולים ממשלתיים", "בריאות הציבור"], ["קופות החולים", "קופות חולים", "בתי חולים", "רופאים"]],
  ["משרד החינוך", ["מערכת החינוך", "בתי הספר"], ["בתי ספר", "תלמידים", "מורים", "גני ילדים"]],
  ["משרד התחבורה", ["רישיונות נהיגה", "רשות הרישוי"], ["רישוי רכב", "תחבורה ציבורית", "כלי רכב"]],
  ["משטרת ישראל", ["תחנות משטרה"], ["שוטרים", "משטרה", "חקירות"]],
  ["משרד הביטחון", ["מערכת הביטחון"], ["צה\"ל", "צהל", "תעשיות ביטחוניות"]],
  ["רשות מקרקעי ישראל", ["קרקעות המדינה"], ["חכירה", "מקרקעין"]],
].map(([name, strong, weak]) => ({ name, strong: strong.map((term) => [term, termsRegex([term])]), weak: weak.map((term) => [term, termsRegex([term])]) }));

/** A ministry the work points to, when the posting doesn't name one: { name, because: [terms] } or null. */
function likelyMinistry(text) {
  const found = HINTS.map(({ name, strong, weak }) => {
    const strongTerms = strong.filter(([, regex]) => regex.test(text)).map(([term]) => term);
    const weakTerms = weak.filter(([, regex]) => regex.test(text)).map(([term]) => term);
    return { name, because: [...strongTerms, ...weakTerms], weight: 2 * strongTerms.length + weakTerms.length };
  }).filter(({ weight }) => weight >= 2);
  // Two ministries pointed at: not likely enough for either.
  return found.length === 1 ? { name: found[0].name, because: found[0].because } : null;
}

/** The ministry, tender number and staffing agency of a posting, as far as its text tells. */
export function governmentFacts({ title, text, company, url }) {
  // Only the opening lines, without lines about the candidate's experience: "ניסיון במשרד ממשלתי" is not the employer.
  const opening = [title, ...text.slice(0, 1200).split("\n").filter((line) => !ABOUT_CANDIDATE.test(line))].join("\n");
  const host = url ? new URL(url).hostname : "";
  // A Civil Service tender (lib/civil-service.js): the office it names as the company, also one not in MINISTRIES (a
  // hospital). Not the opening, which says "נציבות שירות המדינה" (in MINISTRIES) of every tender.
  const ministry =
    host === "merkava.mrp.gov.il"
      ? (MINISTRIES.find(({ regex }) => regex.test(company ?? ""))?.name ?? company ?? "")
      : (MINISTRIES.find(({ regex }) => regex.test(opening))?.name ?? "");
  const tender = `${title}\n${text}`.match(TENDER)?.[1]?.replace(/\s+/g, "") ?? "";
  const government = Boolean(ministry || tender || GOVERNMENT.test(opening));
  // Malam, Consist and the like are agencies only in a posting for a client or a government body.
  const counts = ({ alsoEmployer }) => !alsoEmployer || government || forClient(opening);
  const agency =
    AGENCIES.find((one) => counts(one) && (one.nameRegex.test(company ?? "") || (one.domain && (host === one.domain || host.endsWith(`.${one.domain}`)))))?.name ??
    AGENCIES.find((one) => counts(one) && one.textRegex.test(text.slice(0, 3000)))?.name ??
    "";
  // Guessed only for postings that are for a government body, without the lines about the candidate.
  const work = [title, ...text.slice(0, 3000).split("\n").filter((line) => !ABOUT_CANDIDATE.test(line))].join("\n");
  const likely = government && !ministry ? likelyMinistry(work) : null;
  return { ministry, tender, agency, government, likelyMinistry: likely };
}
