import { termsRegex } from "./text.js";

// Skills of one family are close enough that knowing one counts for half of
// another, and "X or Y" in a posting means either is enough.
// Format: family: { "display name": [other spellings] or a RegExp }
const FAMILIES = {
  language: {
    JavaScript: ["javascript", "java script", "es6"],
    TypeScript: ["typescript"],
    Python: ["python", "פייתון"],
    Java: ["java"],
    "C#": /(?<![\p{L}\p{N}])c#|c sharp/iu,
    "C++": /(?<![\p{L}\p{N}])c\+\+/iu,
    // "go" is also a common verb, so it needs list punctuation or "golang".
    Go: /\bgolang\b|[,/(]\s*Go\b(?=\s*[,/).;]|\s+(?:and|or)\b|$)|\bGo\b(?=\s*[,/])/mu,
    Rust: /\bRust\b/u,
    PHP: ["php"],
    Ruby: ["ruby", "ruby on rails"],
    Kotlin: ["kotlin"],
    Swift: /\bSwift\b/u,
    Scala: /\bScala\b/u,
    // One letter: only where it is plainly the language ("C/C++", "in C,", "ANSI C"; not "C-level", "Section C").
    C: /(?<![\p{L}\p{N}#+.])C(?=\s*\/\s*C\+\+)|(?:[,(]\s*|\b(?:in|with|and|or)\s+|\bANSI\s+|שפת\s+)C(?![\p{L}\p{N}#+\-'’&.])(?=\s*(?:[,/).;]|and\b|or\b|programming\b|language\b|$))|\bC (?:programming|language)\b/mu,
    // "R&D" and "R." are not the language.
    R: /(?:[,(]\s*|\b(?:in|with|and|or|using)\s+|שפת\s+)R(?![\p{L}\p{N}&'’.\-])(?=\s*(?:[,/);]|and\b|or\b|programming\b|language\b|$))|\bR(?=\s*[,/]\s*(?:Python|SQL|Matlab|SAS)\b)|\bRStudio\b|\bR (?:programming|language)\b/mu,
  },
  frontend: {
    // "react to incidents" is a verb.
    React: /\bReact(?:\.?js)?\b|\breact(?:\.js|js)\b|\breact(?=\s*[,/)]|\s+(?:and|or|hooks|developer|native)\b)|ריאקט/u,
    Angular: ["angular", "angularjs"],
    Vue: ["vue", "vuejs", "vue.js"],
    Svelte: ["svelte"],
  },
  web: {
    "HTML/CSS": ["html", "html5", "css", "css3", "sass", "scss"],
    "Next.js": ["next.js", "nextjs"],
    Redux: ["redux"],
    Tailwind: ["tailwind"],
  },
  mobile: {
    "React Native": ["react native"],
    Flutter: ["flutter"],
    Android: ["android"],
    iOS: ["ios"],
  },
  backend: {
    // Not a graph's or a cluster's "node".
    "Node.js": /\b[Nn][Oo][Dd][Ee][\s.]?[Jj][Ss]\b|\bNode\b(?![\s-]*(?:pools?|groups?|types?|affinity|failures?|selectors?)\b)/u,
    ".NET": /(?<![\p{L}\p{N}])\.net\b|\bdotnet\b|asp\.net/iu,
    // Not the season ("Spring 2025", "spring semester").
    Spring: /\bspring[\s-]*(?:boot|framework|mvc|cloud|batch|data|security)\b|\bSpring\b(?!\s+(?:semester|term|break|season|\d))/u,
    Django: ["django"],
    Flask: /\bFlask\b/u,
    FastAPI: ["fastapi"],
    NestJS: ["nestjs", "nest.js"],
    Express: ["express.js", "expressjs"],
  },
  architecture: {
    "REST API": ["rest api", "rest apis", "restful", "restful api", "restful apis"],
    GraphQL: ["graphql"],
    gRPC: ["grpc"],
    Microservices: ["microservices", "micro services", "מיקרו סרביסים"],
  },
  relational: {
    SQL: ["sql"],
    PostgreSQL: ["postgresql", "postgres"],
    MySQL: ["mysql"],
    "SQL Server": ["sql server", "mssql", "t-sql"],
    Oracle: ["oracle"],
  },
  nosql: {
    MongoDB: ["mongodb", "mongo"],
    Redis: ["redis"],
    Elasticsearch: ["elasticsearch", "elastic search", "opensearch"],
    DynamoDB: ["dynamodb"],
    Cassandra: ["cassandra"],
  },
  warehouse: {
    Snowflake: ["snowflake"],
    BigQuery: ["bigquery"],
    Redshift: ["redshift"],
    Databricks: ["databricks"],
    DWH: ["dwh", "data warehouse", "data warehousing", "מחסן נתונים", "מחסני נתונים"],
    SSAS: ["ssas"],
  },
  dataPipeline: {
    Spark: ["apache spark", "pyspark", "spark"],
    Airflow: ["airflow"],
    dbt: ["dbt"],
    ETL: ["etl", "elt"],
    SSIS: ["ssis"],
    Informatica: ["informatica"],
  },
  messaging: {
    Kafka: ["kafka"],
    RabbitMQ: ["rabbitmq"],
  },
  cloud: {
    AWS: ["aws", "amazon web services"],
    Azure: ["azure"],
    "Google Cloud": ["gcp", "google cloud"],
  },
  containers: {
    Docker: ["docker", "דוקר", "דוקרים"],
    Kubernetes: ["kubernetes", "k8s", "קוברנטיס", "קוברנטס"],
  },
  infrastructure: {
    Terraform: ["terraform"],
    Ansible: ["ansible"],
    Helm: ["helm"],
  },
  cicd: {
    "CI/CD": ["ci/cd", "ci cd", "continuous integration"],
    Jenkins: ["jenkins"],
    "GitHub Actions": ["github actions"],
  },
  systems: {
    Linux: ["linux", "unix", "לינוקס"],
    Git: ["git", "github", "gitlab", "bitbucket"],
    Bash: ["bash", "shell scripting"],
    Networking: ["tcp/ip", "networking protocols", "תקשורת נתונים"],
  },
  monitoring: {
    Grafana: ["grafana"],
    Prometheus: ["prometheus"],
    Datadog: ["datadog"],
    Splunk: ["splunk"],
  },
  ai: {
    "Machine Learning": ["machine learning", "ml models", "למידת מכונה"],
    "Deep Learning": ["deep learning", "neural networks"],
    LLM: ["llm", "llms", "large language models", "generative ai", "genai", "rag"],
    PyTorch: ["pytorch"],
    TensorFlow: ["tensorflow"],
  },
  dataScience: {
    סטטיסטיקה: ["statistics", "statistical analysis", "statistical modeling", "סטטיסטיקה"],
    pandas: ["pandas", "numpy", "scikit-learn", "sklearn"],
  },
  aiTools: {
    "כלי AI לפיתוח": ["cursor", "claude code", "copilot", "ai coding tools", "ai-assisted development"],
  },
  testing: {
    Selenium: ["selenium"],
    Playwright: ["playwright"],
    Cypress: ["cypress"],
    "בדיקות אוטומטיות": ["test automation", "automated testing", "automation testing", "unit tests", "unit testing", "בדיקות אוטומטיות"],
    "בדיקות ידניות": ["manual testing", "manual qa", "test plans", "בדיקות ידניות"],
  },
  security: {
    "אבטחת מידע": ["cyber security", "cybersecurity", "information security", "application security", "אבטחת מידע", "סייבר"],
    SIEM: ["siem"],
    "בדיקות חדירה": ["penetration testing", "pentest", "בדיקות חדירה"],
  },
  analytics: {
    Excel: /\bExcel\b(?! (?:in|at)\b)|אקסל/u,
    "Power BI": ["power bi", "powerbi", "bi power"],
    Tableau: ["tableau"],
    Qlik: ["qlik", "qlikview", "qlik sense"],
    Sisense: ["sisense"],
    Cognos: ["cognos"],
    SSRS: ["ssrs", "reporting services"],
    Looker: ["looker"],
    "Google Analytics": ["google analytics", "ga4"],
  },
  design: {
    Figma: ["figma"],
    Photoshop: ["photoshop", "פוטושופ"],
    Illustrator: ["adobe illustrator", "אילוסטרייטור"],
    InDesign: ["indesign", "אינדיזיין"],
    "UX/UI": ["ux", "ui/ux", "ux/ui", "user experience", "חוויית משתמש"],
  },
  crm: {
    Salesforce: ["salesforce", "סיילספורס"],
    HubSpot: ["hubspot"],
    Zendesk: ["zendesk"],
  },
  erp: {
    SAP: /\bSAP\b/u,
    Priority: /\bPriority\b(?= (?:erp|software|system))|פריוריטי/iu,
    NetSuite: ["netsuite"],
    "חשבשבת": ["חשבשבת"],
  },
  // Development platforms of their own: a posting that centres on one wants that platform, not general coding.
  platforms: {
    Magic: /\bMagic\s*(?:xp[ai]|unipaas|\d|developer|programmer)|(?:פיתוח|מפתח\S*|מתכנת\S*|תוכניתן\S*|תכניתן\S*|תכנות|ניסיון\s+ב-?|ידע\s+ב-?)\s*Magic\b|(?<![\p{L}])ב-?Magic\b|מג'יק/iu,
    OutSystems: ["outsystems"],
    Mendix: ["mendix"],
    ServiceNow: ["servicenow"],
    // "Dynamics" alone is an ordinary word ("team dynamics"): only with Microsoft/CRM/365 beside it, or as what is developed.
    Dynamics: /\b(?:microsoft|ms|crm)\s+dynamics\b|\bdynamics[\s-]*(?:365|crm|ax|nav)\b|\bdynamics\s+developer\b|(?:פיתוח|מפתח\S*|מתכנת\S*|תוכניתן\S*|מיישמ?\S*)\s+ב?-?dynamics\b|(?<![\p{L}])ב-?dynamics\b|\bcrm\s+2011\b|די?ינמיקס/iu,
    PeopleSoft: ["peoplesoft", "פיפלסופט"],
    Mainframe: ["mainframe", "cobol", "מיינפריים"],
  },
  projects: {
    Jira: ["jira"],
    "Agile/Scrum": ["agile", "scrum", "kanban", "אג'ייל"],
    "ניהול פרויקטים": ["project management", "ניהול פרויקטים"],
    PMP: ["pmp"],
  },
  finance: {
    "הנהלת חשבונות": ["bookkeeping", "הנהלת חשבונות", "הנהח"],
    "חשבות שכר": ["payroll", "חשבות שכר", "חשב שכר", "חשבת שכר"],
    "בקרה תקציבית": ["budget control", "budgeting", "fp&a", "בקרה תקציבית"],
    "רואה חשבון": ["cpa", "certified public accountant", "רואה חשבון", "רואת חשבון", 'רו"ח'],
    "דוחות כספיים": ["financial reporting", "financial statements", "דוחות כספיים"],
  },
  office: {
    Office: ["microsoft office", "ms office", "אופיס"],
    "ניהול יומנים": ["calendar management", "ניהול יומן", "ניהול יומנים"],
    "תיאום נסיעות": ["travel arrangements", "תיאום נסיעות"],
    "הזנת נתונים": ["data entry", "הקלדה", "הזנת נתונים"],
  },
  people: {
    "גיוס עובדים": ["recruitment", "talent acquisition", "sourcing candidates", "גיוס עובדים"],
    // Not "תינתן הדרכה" (training is given), which many developer ads say.
    "הדרכה והוראה": ["teaching", "training sessions", "ניסיון בהדרכה", "העברת הדרכות", "הוראה"],
    "דיני עבודה": ["labor law", "labour law", "דיני עבודה"],
  },
  customers: {
    "שירות לקוחות": ["customer service", "customer support", "technical support", "שירות לקוחות", "תמיכה טכנית"],
    "מכירות": ["b2b sales", "saas sales", "quota", "sales cycle", "מכירות"],
    "ניהול תיקי לקוחות": ["account management", "customer success", "ניהול תיקי לקוחות", "ניהול לקוחות"],
  },
  marketing: {
    SEO: ["seo", "קידום אורגני"],
    "קידום ממומן": ["ppc", "google ads", "paid media", "קידום ממומן"],
    "כתיבה שיווקית": ["copywriting", "content writing", "קופירייטינג", "כתיבה שיווקית"],
    "דיוור ואוטומציה שיווקית": ["email marketing", "marketing automation", "marketo"],
  },
  operations: {
    "רכש": ["procurement", "purchasing", "רכש"],
    "לוגיסטיקה": ["logistics", "supply chain", "לוגיסטיקה", "שרשרת אספקה"],
    "ייבוא וייצוא": ["import export", "customs", "יבוא", "יצוא", "ייבוא", "ייצוא"],
  },
  hardware: {
    // "embedded Postgres", "embedded analytics", "embedded in the team" are not embedded systems.
    Embedded: /\bembedded(?!\s+(?:postgres\w*|db|database|sql\w*|h2|mongo\w*|redis|server|tomcat|jetty|browser|webview|analytics|dashboards?|charts?|reports?|bi|video|player|widgets?|links?|content|in|within|into|with)\b)|\bfirmware\b|\brtos\b/iu,
    FPGA: ["fpga", "verilog", "vhdl"],
    Matlab: ["matlab"],
    SolidWorks: ["solidworks"],
    AutoCAD: ["autocad"],
  },
  spoken: {
    אנגלית: ["fluent english", "english proficiency", "proficiency in english", "excellent english", "אנגלית"],
  },
};

export const SKILLS = Object.entries(FAMILIES).flatMap(([family, skills]) =>
  Object.entries(skills).map(([name, terms]) => ({
    name,
    family,
    regex: terms instanceof RegExp ? terms : termsRegex(terms),
  })),
);

const familyByName = new Map(SKILLS.map(({ name, family }) => [name, family]));
export const familyOf = (name) => familyByName.get(name);

// Skills a recruiter accepts for one another: knowing one is "similar" to the other (0.6 of it in lib/recruiter.js).
// The one list for the whole extension. A framework comes with its own language, so .NET is not like Spring or
// Django; iOS is not like Android; Excel is not like a BI tool; Jira is not like PMP; manual tests not like automation.
const SIMILAR = [
  ["Angular", "React", "Vue", "Svelte"],
  ["React", "React Native"],
  ["AWS", "Azure", "Google Cloud"],
  ["PostgreSQL", "SQL Server", "MySQL", "Oracle"],
  ["Java", "C#"],
  ["Java", "Kotlin"],
  // A framework of the same language: Node.js for NestJS, Django for FastAPI.
  ["Node.js", "NestJS", "Express"],
  ["Django", "Flask", "FastAPI"],
  ["Kafka", "RabbitMQ"],
  ["Jenkins", "GitHub Actions"],
  ["Grafana", "Prometheus", "Datadog"],
  ["Snowflake", "BigQuery", "Redshift", "Databricks"],
  ["ETL", "SSIS", "Informatica"],
  ["Power BI", "Tableau", "Qlik", "Sisense", "Looker"],
  ["Selenium", "Playwright", "Cypress"],
  ["Terraform", "Ansible"],
  ["PyTorch", "TensorFlow"],
];
const similarPairs = new Set(SIMILAR.flatMap((list) => list.flatMap((a) => list.filter((b) => b !== a).map((b) => `${a}|${b}`))));
export const similarTo = (have, wanted) => similarPairs.has(`${have}|${wanted}`);
export const canReplace = similarTo;

// How much a requirement of each family weighs in the match (lib/recruiter.js): a programming language most, then a
// framework or platform, then a field, a tool, and least a way of working or a spoken language.
const WEIGHT = {
  language: 3,
  frontend: 2.5, backend: 2.5, mobile: 2.5, platforms: 2.5, erp: 2.5, crm: 2.5, cloud: 2.5, hardware: 2.5,
  ai: 2, dataScience: 2, security: 2, warehouse: 2, dataPipeline: 2, analytics: 2, testing: 2,
  finance: 2, office: 2, people: 2, customers: 2, marketing: 2, operations: 2,
  web: 1, architecture: 1, relational: 1, nosql: 1, messaging: 1, containers: 1, infrastructure: 1, cicd: 1, systems: 1, monitoring: 1, aiTools: 1, design: 1,
  projects: 0.5, spoken: 0.5,
};
/** A requirement group's weight (its names are alternatives): the heaviest of their families. */
export const weightOf = (names) => Math.max(...names.map((name) => WEIGHT[familyOf(name)] ?? 1));
/** A programming language, framework or platform: what a job may centre on, so that missing it rules a resume out. */
export const isMain = (names) => weightOf(names) >= 2.5;

// Knowing the first means knowing the others.
const IMPLIES = {
  TypeScript: ["JavaScript"],
  React: ["JavaScript"],
  Angular: ["JavaScript"],
  Vue: ["JavaScript"],
  "Node.js": ["JavaScript"],
  "Next.js": ["React", "JavaScript"],
  "React Native": ["React", "JavaScript"],
  NestJS: ["Node.js", "JavaScript"],
  PostgreSQL: ["SQL"],
  MySQL: ["SQL"],
  "SQL Server": ["SQL"],
  Oracle: ["SQL"],
  Kubernetes: ["Docker"],
  Kotlin: ["Android"],
  Swift: ["iOS"],
  "GitHub Actions": ["CI/CD"],
  Jenkins: ["CI/CD"],
  "רואה חשבון": ["דוחות כספיים"],
};

/** The skills the user took off under the resumes; one written by hand in "כישורים נוספים" counts all the same. */
export function removedSkills({ removedSkills: removed = [], extraSkills = "" } = {}) {
  const own = new Set(removed.length ? findSkills(extraSkills) : []);
  return new Set(removed.filter((name) => !own.has(name)));
}

export function findSkills(text) {
  const found = new Set(SKILLS.filter(({ regex }) => regex.test(text)).map(({ name }) => name));
  for (const name of [...found]) for (const implied of IMPLIES[name] ?? []) found.add(implied);
  return [...found];
}
