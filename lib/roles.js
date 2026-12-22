import { splitList, termsRegex } from "./text.js";

// role: [other names] ; near: fields where the same person could reasonably apply
const ROLES = {
  "Full Stack": { terms: ["full stack", "fullstack", "פול סטאק", "פולסטאק"], near: ["Backend", "Frontend", "Software", "Mobile", "Automation"] },
  Frontend: { terms: ["angular developer", "frontend", "front end", "ui developer", "ui engineer", "react developer", "web developer", "פרונט אנד", "פרונטאנד"], near: ["Full Stack", "Software"] },
  Backend: { terms: ["backend", "back end", "server side", "בק אנד", "בקאנד", "צד שרת"], near: ["Full Stack", "Software", "Automation"] },
  Software: { terms: ["sw engineer", "sw developer", "software engineering", "software team leader", "developer", "מפתח", "מפתחת", "מפתח/ת", "מפתח.ת", "מפתחי", "מפתחים", "מפתחות", "מפתחי/ות", "מפתחי.ות", "developers", "programmers", "מתכנת", "מתכנתת", "מתכנת/ת", "תכניתן", "תכניתנית", "תכניתן/ית", "תוכניתן/ית", "פיתוח", "software engineer", "software developer", "software architect", "ארכיטקט תוכנה", "ארכיטקטית תוכנה", "ארכיטקט/ית תוכנה", "ארכיטקט.ית תוכנה", "software team lead", "r&d engineer", "programmer", "מפתח תוכנה", "מפתחת תוכנה", "מפתח/ת תוכנה", "תוכניתן", "תוכניתנית", "מהנדס תוכנה", "מהנדסת תוכנה", "פיתוח תוכנה"], near: ["Full Stack", "Backend", "Frontend", "Embedded", "Automation"] },
  Mobile: { terms: ["macos", "ios sw engineer", "mobile infrastructure", "mobile developer", "mobile engineer", "android developer", "android engineer", "ios developer", "ios engineer"], near: ["Software", "Frontend"] },
  Embedded: { terms: ["embedded", "firmware", "real time engineer"], near: ["Software", "Hardware"] },
  Hardware: { terms: ["hardware tester", "בודק חומרה", "בודקת חומרה", "בודק/ת חומרה", "verification engineer", "validation", "hardware engineer", "electrical engineer", "fpga", "vlsi", "asic", "chip design", "board design", "מהנדס חומרה", "מהנדס אלקטרוניקה"], near: ["Embedded"] },
  DevOps: { terms: ["cloud architect", "devops", "site reliability", "sre", "platform engineer", "infrastructure engineer", "cloud engineer", "דבאופס"], near: ["Backend", "IT"] },
  IT: { terms: ["סיסטם", "linux engineer", "מומחה linux", "מומחית linux", "מומחה/ית linux", "windows engineer", "מהנדס windows", "מהנדסת windows", "מהנדס/ת windows", "מנהל תשתיות", "מנהלת תשתיות", "מנהל/ת תשתיות", "מומחה תשתיות", "מומחית תשתיות", "מומחה/ית תשתיות", "it system", "it team lead", "system admin", "pc technician", "pc technitian", "infrastructure specialist", "it specialist", "it support", "it manager", "help desk", "helpdesk", "system administrator", "sysadmin", "מנהל רשת", "תמיכה טכנית", "איש סיסטם"], near: ["DevOps", "Support"] },
  QA: { terms: ["qa", "quality assurance", "test engineer", "sdet", "בודק תוכנה", "בודקת תוכנה", "בודק/ת תוכנה", "בדיקות תוכנה"], near: ["Software", "Automation"] },
  // Writing test automation: development on the QA track, a neighbouring field for a developer (16.12.2026).
  Automation: { terms: ["automation engineer", "automation developer", "test automation", "מפתח אוטומציה", "מפתחת אוטומציה", "מפתח/ת אוטומציה", "מפתח.ת אוטומציה", "מהנדס אוטומציה", "מהנדסת אוטומציה", "מהנדס/ת אוטומציה", "אוטומציה"], near: ["QA", "Software", "Backend"] },
  "Data Engineer": { terms: ["data architect", "big data architect", "dba", "database administrator", "fabric architect", "data engineer", "data platform engineer", "מהנדס נתונים"], near: ["Backend", "BI", "Data Analyst", "Data Science"] },
  BI: { terms: ["bi", "pbi", "power bi", "business intelligence", "בינה עסקית", "etl developer", "dwh", "data warehouse"], near: ["Data Engineer", "Data Analyst"] },
  "Data Analyst": { terms: ["data analyst", "business analyst", "bi analyst", "product analyst", "analyst", "אנליסט", "אנליסטית"], near: ["Data Engineer", "BI", "Data Science", "Finance"] },
  // Building software with AI and LLMs (her "Full Stack AI" resume): development, not data science (16.12.2026).
  "AI Development": { terms: ["ai developer", "ai engineer", "ai & software", "ai software engineer", "ai software developer", "ai platform engineer", "ai product engineer", "llm engineer", "llm", "agentic ai", "genai engineer", "genai developer", "מפתח ai", "מפתחת ai", "מפתח/ת ai", "מפתח.ת ai"], near: ["Full Stack", "Backend", "Software"] },
  "Data Science": { terms: ["data science", "מדע הנתונים", "מדעי הנתונים", "מדען נתונים", "מדענית נתונים", "מדען/ית נתונים", "data scientist", "machine learning engineer", "ml engineer", "ai researcher", "algorithm engineer", "algorithm developer", "algorithms engineer", "research scientist", "מדען נתונים", "אלגוריתמים"], near: ["Data Engineer", "Data Analyst"] },
  Security: { terms: ["vulnerability research", "vulnerability researcher", "appsec", "application security", "product security", "cloud security", "אבטחת אפליקציות", "אבטחת יישומים", "אבטחת תוכנה", "security architect", "security research", "information security", "devsecops", "grc", "security engineer", "security researcher", "security analyst", "penetration tester", "soc analyst", "ciso", "cyber", "סייבר", "אבטחת מידע"], near: ["DevOps"] },
  // Systems analysis: specifying for developers, not developing (a field of its own, 16.12.2026).
  "Systems Analyst": { terms: ["system analyst", "systems analyst", "מנתח מערכות", "מנתחת מערכות", "מנתח/ת מערכות", "מנתח.ת מערכות", "מנתחי/ות מערכות", "מנתחי מערכות", "מנתחות מערכות"], near: ["Product", "Project", "Data Analyst"] },
  Product: { terms: ["product manager", "product owner", "product lead", "head of product", "מנהל מוצר", "מנהלת מוצר", "מנהל/ת מוצר"], near: ["Project", "Data Analyst"] },
  Project: { terms: ["מנהל פרוייקט", "מנהלת פרוייקט", "מנהל/ת פרוייקט", "מנהל פרוייקטים", "מנהלת פרוייקטים", "מנהל/ת פרוייקטים", "אחראי פרויקט", "אחראית פרויקט", "אחראי/ת פרויקט", "אחראי פרוייקט", "אחראית פרוייקט", "אחראי/ת פרוייקט", "אחראי/ת פרויקטי", "אחראי/ת פרוייקטי", "programs manager", "program manager", "o&m", "project manager", "program manager", "delivery manager", "pmo", "scrum master", "מנהל פרויקטים", "מנהלת פרויקטים", "מנהל/ת פרויקטים", "מנהל פרויקט", "מנהל/ת פרויקט"], near: ["Product", "Operations"] },
  Design: { terms: ["designer", "ux", "product design", "graphic", "מעצב", "מעצבת", "מעצב/ת", "גרפיקאי", "גרפיקאית", "גרפיקאי/ת"], near: ["Marketing"] },
  Writing: { terms: ["technical writer", "content writer", "copywriter", "editor", "כתב טכני", "כותב תוכן", "כותבת תוכן", "קופירייטר", "עורך", "עורכת"], near: ["Marketing"] },
  Marketing: { terms: ["demand generation", "lifecycle manager", "partnerships", "marketing", "growth manager", "seo", "ppc", "brand manager", "social media", "content manager", "שיווק", "קמפיינר", "מנהל תוכן"], near: ["Design", "Writing"] },
  Sales: { terms: ["sales", "account executive", "business development", "sdr", "bdr", "מכירות", "פיתוח עסקי", "איש מכירות", "אשת מכירות"], near: ["Accounts"] },
  Accounts: { terms: ["account manager", "customer success", "client success", "מנהל לקוחות", "מנהלת לקוחות", "מנהל/ת לקוחות", "הצלחת לקוח"], near: ["Sales", "Support"] },
  Support: { terms: ["customer support", "customer service", "customer care", "customer experience", "technical support", "support engineer", "support specialist", "tier 1", "tier 2", "שירות לקוחות", "נציג שירות", "נציגת שירות", "נציג/ת שירות"], near: ["Accounts", "IT"] },
  Solutions: { terms: ["מיישמ/ת", "מיישמ.ת", "ארכיטקט פתרונות", "ארכיטקטית פתרונות", "ארכיטקט/ית פתרונות", "ארכיטקט.ית פתרונות", "implementer", "consultant", "deployment specialist", "crm developer", "sap developer", "sap abap", "onboarding manager", "field engineer", "solutions engineer", "solution engineer", "solutions architect", "solution architect", "sales engineer", "implementation", "integration engineer", "professional services", "מיישם", "מיישמת", "מיישם/ת", "הטמעה"], near: ["Support", "Software", "Accounts"] },
  Finance: { terms: ["pricing", "כספים", "finance", "financial", "accountant", "accounting", "controller", "fp&a", "treasury", "bookkeeper", "payroll", "tax", "audit", "economist", "חשב", "חשבת", "חשב/ת", "כלכלן", "כלכלנית", "כלכלן/ית", "מנהל חשבונות", "מנהלת חשבונות", "מנהל/ת חשבונות", "הנהלת חשבונות", "רואה חשבון", "ביקורת"], near: ["Data Analyst"] },
  Administration: { terms: ["office manager", "executive assistant", "personal assistant", "administrative", "administrator", "receptionist", "secretary", "back office", "מזכיר", "מזכירה", "מזכיר/ה", "מזכירות", "אדמיניסטרציה", "מנהל משרד", "מנהלת משרד", "מנהל/ת משרד", "פקיד", "פקידה", "פקיד/ה", "עוזר אישי", "עוזרת אישית", "רכז", "רכזת", "רכז/ת"], near: ["Operations", "HR"] },
  HR: { terms: ["hr", "human resources", "recruiter", "talent acquisition", "people operations", "hrbp", "משאבי אנוש", "גיוס", "מגייס", "מגייסת", "מגייס/ת"], near: ["Administration"] },
  Operations: { terms: ["operations", "supply chain", "logistics", "procurement", "buyer", "purchasing", "warehouse", "תפעול", "לוגיסטיקה", "רכש", "קניין", "קניינית", "מחסן"], near: ["Administration", "Project"] },
  Legal: { terms: ["legal", "counsel", "attorney", "lawyer", "compliance", "paralegal", "עורך דין", "עורכת דין", "עו\"ד", "משפטי", "ציות", "רגולציה"], near: [] },
  Education: { terms: ["מכינה", "מכינת", "חינוכיות", "חינוך", "teacher", "instructor", "trainer", "training specialist", "learning and development", "instructional designer", "מורה", "מדריך", "מדריכה", "מדריך/ה", "מרצה", "הדרכה", "מחנך", "מחנכת"], near: ["HR"] },
  Social: { terms: ["social worker", "עובד סוציאלי", "עובדת סוציאלית", "עובד/ת סוציאלי/ת", "שליח", "שליחה", "שליח/ת", "שליחים", "רכז קהילה", "מנהל ישובי"], near: ["Education"] },
  Manufacturing: { terms: ["aerodynamic", "aeromechanical", "hydraulic", "systems engineer", "planning engineer", "soldering", "technic", "manufacturing", "production engineer", "process engineer", "mechanical engineer", "technician", "assembler", "quality engineer", "ייצור", "טכנאי", "הנדסאי", "מהנדס מכונות", "מרכיב"], near: ["Hardware", "Operations"] },
};

const ROLE_LIST = Object.entries(ROLES).map(([name, { terms, near }]) => ({ name, near, regex: termsRegex(terms) }));

// "Developer" / "מפתח/ת" alone only says it is development. With a specific technical field in the
// title ("מפתח/ת BI", "QA Automation Developer", "Full Stack Developer") the field is the role.
const TECHNICAL = new Set(["AI Development", "Full Stack", "Frontend", "Backend", "Mobile", "Embedded", "Hardware", "DevOps", "IT", "QA", "Automation", "Data Engineer", "BI", "Data Analyst", "Data Science", "Security", "Solutions", "Systems Analyst"]);

// Software named outright. "פיתוח" or "developer" alone beside another field is that field:
// "מנהל/ת פרויקטים למחלקת פיתוח" is a project manager.
const SOFTWARE_NAMED = termsRegex(["software", "sw engineer", "sw developer", "r&d engineer", "programmer", "תוכנה", "תוכניתן", "תוכניתנית"]);

export function findRoles(title) {
  const roles = ROLE_LIST.filter(({ regex }) => regex.test(title)).map(({ name }) => name);
  if (!roles.includes("Software") || roles.length === 1) return roles;
  const drop = roles.some((role) => TECHNICAL.has(role)) || !SOFTWARE_NAMED.test(title);
  return drop ? roles.filter((role) => role !== "Software") : roles;
}

// Plain software development, Full Stack, Backend, Frontend and AI development: one family of jobs.
const DEVELOPMENT = new Set(["Software", "Full Stack", "Backend", "Frontend", "AI Development"]);

/** The user's wanted titles, each resolved to known roles plus its literal wording. */
export const parseTitles = (text) =>
  splitList(text).map((title) => ({ title, roles: findRoles(title), regex: termsRegex([title]) }));

/**
 * 100 for the wanted role (or plain "software developer" against Full Stack, Backend or Frontend),
 * 80 for another of those development roles (Backend for Full Stack), 60 for a neighbouring field,
 * 0 for another field.
 */
export function roleScore(jobTitle, jobRoles, wanted) {
  let best = 0;
  for (const { regex, roles } of wanted) {
    if (regex.test(jobTitle) || roles.some((role) => jobRoles.includes(role))) return 100;
    const plain = (a, b) => a.includes("Software") && b.some((role) => DEVELOPMENT.has(role));
    if (plain(jobRoles, roles) || plain(roles, jobRoles)) return 100;
    if (roles.some((role) => DEVELOPMENT.has(role)) && jobRoles.some((role) => DEVELOPMENT.has(role))) best = Math.max(best, 80);
    if (roles.some((role) => ROLES[role].near.some((near) => jobRoles.includes(near)))) best = Math.max(best, 60);
  }
  return best;
}

const LEVELS = [
  ["student", termsRegex(["student", "intern", "internship", "סטודנט", "סטודנטית", "סטודנט/ית", "מתמחה", "התמחות"])],
  ["manager", termsRegex(["director", "head of", "vp", "vice president", "chief", "cto", "cfo", "group manager", "engineering manager", "r&d manager", "development manager", "team manager", "qa manager", "support manager", "finance manager", "hr manager", "sales manager", "operations manager", "marketing manager", "סמנכ\"ל", "סמנכל", "מנהל מחלקה", "מנהלת מחלקה", "מנהל אגף", "ראש אגף", "מנהל פיתוח", "מנהלת פיתוח", "מנהל/ת פיתוח", "מנהל.ת פיתוח", "מנהל/ת מחלקה", "מנהל/ת אגף"])],
  ["lead", termsRegex(["lead", "leader", "team lead", "ראש צוות", "ראשת צוות", "ראש/ת צוות", "ראש.ת צוות", "ר\"צ", "מוביל", "מובילה", "מוביל/ה", "מוביל.ה", "אחראי תחום", "אחראית תחום", "אחראי/ת תחום", "אחראי.ת תחום"])],
  ["senior", termsRegex(["senior", "sr", "staff", "principal", "expert", "architect", "בכיר", "בכירה", "סניור", "מומחה"])],
  ["junior", termsRegex(["junior", "jr", "entry level", "graduate", "ג'וניור", "ג׳וניור", "מתחיל", "ללא ניסיון"])],
];

export const LEVEL_NAMES = { student: "סטודנט / התמחות", junior: "ג'וניור", regular: "רגיל (לא צוין)", senior: "בכיר", lead: "ראש צוות", manager: "ניהול" };

export const findLevel = (title) => LEVELS.find(([, regex]) => regex.test(title))?.[0] ?? "regular";
