// The careers sites of the staffing companies in the employment-terms sheet (lib/agency-list.js).
import { AGENCY_SITES } from "./agency-list.js";
// Haredi-sheet companies read from their own careers sites (lib/own-list.js, readers in lib/own-sites.js).
import { OWN_SITES } from "./own-list.js";
// The starting list: each board was checked and had openings in Israel in December 2026.
// key = "<system>:<id>". More companies can be added from the settings screen.
const GREENHOUSE = {
  catonetworks: "Cato Networks", wizinc: "Wiz", appsflyer: "AppsFlyer", jfrog: "JFrog", riskified: "Riskified",
  via: "Via", payoneer: "Payoneer", similarweb: "Similarweb", connecteam: "Connecteam", nice: "NICE",
  taboola: "Taboola", fireblocks: "Fireblocks", gongio: "Gong", transmitsecurity: "Transmit Security",
  yotpo: "Yotpo", forter: "Forter", axonius: "Axonius", bigid: "BigID", datarails: "Datarails", apiiro: "Apiiro",
  saltsecurity: "Salt Security", torq: "Torq", doitintl: "DoiT", legitsecurity: "Legit Security",
  orcasecurity: "Orca Security", augury: "Augury", cymulate: "Cymulate", safebreach: "SafeBreach", nanit: "Nanit",
  island: "Island", tomorrow: "Tomorrow.io", lightrun: "Lightrun", sentinellabs: "SentinelOne", triplewhale: "Triple Whale",
  gitlab: "GitLab", elastic: "Elastic", mongodb: "MongoDB", datadog: "Datadog", databricks: "Databricks",
  // Companies abroad whose remote jobs are open to Israel ("Home based - EMEA", "Global"); checked 15 December 2026.
  canonical: "Canonical", consensys: "Consensys (MetaMask)", cockroachlabs: "Cockroach Labs", okx: "OKX", brave: "Brave",
  planetscale: "PlanetScale",
  // From the Haredi sheet's hand list (16.12.2026): Outbrain and Teads merged, its Israeli jobs are on Teads's board.
  teads1: "Outbrain - Teads",
};
const LEVER = { walkme: "WalkMe", cloudinary: "Cloudinary", logz: "Logz.io", parallelwireless: "Parallel Wireless", toptal: "Toptal",
  // "eu/": on Lever's European server (jobs.eu.lever.co). Mobileye: from the Haredi sheet's hand list, 16.12.2026.
  "eu/mobileye": "Mobileye" };
const SMARTRECRUITERS = { Wix2: "Wix", CheckPointSoftwareTechnologies2: "Check Point" };
const COMEET = {
  // From the Haredi sheet's hand list (16.12.2026); their own sites show these Comeet boards. Mentee Robotics is Mobileye's.
  "audiocodes/85.004": "AudioCodes", "algosec/71.006": "AlgoSec", "skai/22.00A": "Skai", "tandemg/92.00D": "Tandem G",
  "mentee_robotics/6A.002": "Mentee Robotics",
  "abra_rnd/15.007": "abra", "comm-it/76.008": "CommIT", "deloitte/F7.00B": "Deloitte", "kelatechnologies/2A.007": "Kela Technologies",
  "mergroup/0B.00B": "Mer Group", "jafi/C8.008": "הסוכנות היהודית", "crossriver/C7.00F": "Cross River", "plus500/A1.00F": "Plus500",
  "biocatch/03.00E": "BioCatch", "fullpath/54.002": "Fullpath", "cognyte/f2.009": "Cognyte", "global-e/62.002": "Global-e",
  "insightec/4A.004": "Insightec", "exodigo/89.005": "Exodigo", "fiverr/60.002": "Fiverr", "nextta/5A.006": "NextTA",
  "personetics/83.00A": "Personetics", "port/59.004": "Port", "scylladb/E4.006": "ScyllaDB", "blinkops/C7.004": "BlinkOps",
  "kaltura/E2.00D": "Kaltura", "liveu/90.00C": "LiveU", "vastdata/43.001": "VAST Data", "infinidat/D6.003": "Infinidat",
  "nextsilicon/18.007": "NextSilicon", "applift/39.00A": "AppLift",
};
// Found through joblim.com/sources and web searches, each read with the extension's own reader
// on 15 December 2026 and kept only with a real opening in Israel.
// Workday: "<tenant>/<server>/<site>", the company's main site (some have several with the same jobs).
const WORKDAY = {
  "intel/wd1/External": "Intel", "nvidia/wd5/NVIDIAExternalCareerSite": "NVIDIA", "amat/wd1/External": "Applied Materials",
  "kla/wd1/Search": "KLA", "cisco/wd5/Cisco_Careers": "Cisco", "marvell/wd1/MarvellCareers": "Marvell",
  "salesforce/wd12/External_Career_Site": "Salesforce", "workday/wd5/Workday": "Workday", "sec/wd3/Samsung_Careers": "Samsung",
  "crowdstrike/wd5/crowdstrikecareers": "CrowdStrike", "paypal/wd1/jobs": "PayPal", "redhat/wd5/Jobs": "Red Hat",
  "hpe/wd5/Jobsathpe": "HPE", "ffive/wd5/f5jobs": "F5", "cadence/wd1/External_Careers": "Cadence",
  "motorolasolutions/wd5/Careers": "Motorola Solutions", "mksinst/wd1/MKSCareersEMEA": "MKS Instruments",
  "doubleverify/wd5/DV_Careers": "DoubleVerify", "genpact/wd108/External_Careers": "Genpact",
  "lnw/wd5/SciPlayExternalCareersSite": "SciPlay", "flextronics/wd1/Careers": "Flex", "ingrammicro/wd5/IngramMicro": "Ingram Micro",
  "gartner/wd5/EXT": "Gartner", "jll/wd1/jllcareers": "JLL", "eisneramper/wd1/EisnerAmper_External": "EisnerAmper",
  "tsys/wd1/TSYS": "TSYS", "dentsuaegis/wd3/DAN_GLOBAL": "dentsu", "kiongroup/wd3/KIONGroup": "KION Group",
  "medtronic/wd1/MedtronicCareers": "Medtronic", "abbott/wd5/abbottcareers": "Abbott", "novartis/wd3/Novartis_Careers": "Novartis",
  "gsk/wd5/GSKCareers": "GSK", "iqvia/wd1/IQVIA": "IQVIA", "freseniusmedicalcare/wd3/fme": "Fresenius Medical Care",
  "bristolmyerssquibb/wd5/BMS": "Bristol Myers Squibb", "syneoshealth/wd12/Syneos_Health_External_Site": "Syneos Health",
  "generalmotors/wd5/Careers_GM": "General Motors", "jj/wd5/JJ": "Johnson & Johnson", "philips/wd3/jobs-and-careers": "Philips",
  "hp/wd5/ExternalCareerSite": "HP", "broadcom/wd1/External_Career": "Broadcom", "micron/wd1/External": "Micron",
  "mastercard/wd1/CorporateCareers": "Mastercard", "clarivate/wd3/Clarivate_Careers": "Clarivate",
  // CyberArk is now Palo Alto Networks's ("Idira"); cyberark.com/careers leads here. From the Haredi sheet, 16.12.2026.
  "paloaltonetworks/wd5/panwexternalcareers": "Palo Alto Networks (CyberArk)",
};
const ASHBY = {
  "4m": "4M", acentecom: "Acentecom", "1password": "1Password (Apono)", aquant: "Aquant", bay: "Bay AI", april: "April",
  brandlight: "Brandlight", airwallex: "Airwallex", candex: "Candex", camunda: "Camunda", chalk: "Chalk", chamelio: "Chamelio",
  crusoe: "Crusoe", finout: "Finout", empathy: "Empathy", glow: "Glow", harmony: "Harmony", higgsfieldai: "Higgsfield",
  honeybook: "HoneyBook", human: "HUMAN", hypercore: "Hypercore", irregular: "Irregular", jiga: "Jiga", huskeys: "Huskeys",
  ledge: "Ledge", levhaolam: "Lev Haolam", loora: "Loora", lumana: "Lumana", nexxen: "Nexxen", novidea: "Novidea", oak: "Oak",
  omnea: "Omnea", ourritual: "OurRitual", pointfive: "PointFive", semperis: "Semperis", singular: "Singular",
  spacial: "Spacial AI", stigg: "Stigg", snowflake: "Snowflake", shield: "Shield AI", traysar: "Traysar", unit: "Unit",
  wayve: "Wayve", windward: "Windward", wonderful: "Wonderful", zip: "Zip", lemonade: "Lemonade", sisense: "Sisense",
  "echo.ai": "Echo", "viz.ai": "Viz.ai", "reindeer-ai": "Reindeer", ora: "Ora Labs", voodoo: "Voodoo", clickhouse: "ClickHouse",
  paxos: "Paxos",
  // Abroad, with remote jobs open to Israel.
  supabase: "Supabase", posthog: "PostHog", zapier: "Zapier", "duck-duck-go": "DuckDuckGo", circle: "Circle", railway: "Railway",
  oyster: "Oyster",
};
const WORKABLE = { tomax: "Tomax", nuvei: "Nuvei", autofleet: "Autofleet", humanz: "Humanz", eumedical: "Eumedical" };
const BAMBOOHR = { miggo: "Miggo", cyabra: "Cyabra", glassesusa: "GlassesUSA", israaid: "IsraAID", theator: "Theator" };
const BREEZY = { citybook: "CityBook" };
const RECRUITEE = { ib1: "Ibex Medical Analytics", ontarget: "OnTarget", tether: "Tether" };

// Careers sites that have no jobs system, read from their own page. These two staffing
// companies place many people in government ministries; both pages were checked in December 2026.
const SITES = {
  "https://www.matrix.co.il/jobs/%D7%9E%D7%A9%D7%A8%D7%95%D7%AA/%D7%9E%D7%A9%D7%A8%D7%93%D7%99-%D7%9E%D7%9E%D7%A9%D7%9C%D7%94/": "Matrix – משרדי ממשלה",
  "https://www.one1.co.il/careers/": "ONE",
  // From the Haredi sheet's hand list (16.12.2026): a plain page whose job links the generic reader finds.
  "https://jeen.ai/careers": "Jeen.ai",
  // Followed by hand and moved here for everyone (28.12.2026); each was read with the generic reader that day.
  "https://ozsoftware.com/he/careers/": "Oz Software (עוז)",
  "https://play-perfect.com/careers/": "PlayPerfect",
  "https://www.hibob.com/careers/": "HiBob",
  "https://www.moveo.group/careers": "Moveo Group",
};

// Boards of remote jobs from many companies, kept only when open to Israel (lib/sources.js).
// Remote OK shows only its newest 100, so a job missing from it is closed only after some days.
const REMOTE_BOARDS = [
  { key: "weworkremotely:all", system: "weworkremotely", id: "weworkremotely.com", name: "We Work Remotely" },
  { key: "remoteok:all", system: "remoteok", id: "remoteok.com", name: "Remote OK", partial: true },
  // The Civil Service Commission's IT tenders (lib/civil-service.js); each job's company is the ministry or office.
  { key: "civilservice:all", system: "civilservice", id: "merkava.mrp.gov.il", name: "נציבות שירות המדינה (מכרזים)" },
];

// Other names of companies read through a jobs system, so a posting by that name leads to them (sameCompany in lib/boards.js).
const ALSO_NAMED = {
  "workday:paloaltonetworks/wd5/panwexternalcareers": ["CyberArk", "Palo Alto Networks", "Idira", "סייברארק", "פאלו אלטו"],
  "workday:clarivate/wd3/Clarivate_Careers": ["Ex Libris", "אקס ליבריס", "ProQuest"],
  "lever:eu/mobileye": ["מובילאיי"],
  "smartrecruiters:CheckPointSoftwareTechnologies2": ["Check Point Software", "צ'ק פוינט", "צק פוינט"],
  "greenhouse:teads1": ["Outbrain", "Teads", "אאוטבריין"],
  "comeet:audiocodes/85.004": ["אודיוקודס"],
  "comeet:tandemg/92.00D": ["TandemG", "טנדם"],
};
const list = (system, boards) =>
  Object.entries(boards).map(([id, name]) => {
    const key = `${system}:${id}`;
    return ALSO_NAMED[key] ? { key, system, id, name, aliases: ALSO_NAMED[key] } : { key, system, id, name };
  });

export const COMPANIES = [
  ...list("greenhouse", GREENHOUSE),
  ...list("lever", LEVER),
  ...list("smartrecruiters", SMARTRECRUITERS),
  ...list("comeet", COMEET),
  ...list("workday", WORKDAY),
  ...list("ashby", ASHBY),
  ...list("workable", WORKABLE),
  ...list("bamboohr", BAMBOOHR),
  ...list("breezy", BREEZY),
  ...list("recruitee", RECRUITEE),
  ...list("site", SITES),
  ...REMOTE_BOARDS,
  ...AGENCY_SITES,
  ...OWN_SITES,
].sort((a, b) => a.name.localeCompare(b.name, "he"));

const LINKS = [
  ["greenhouse", /(?:boards|job-boards)\.greenhouse\.io\/(?:embed\/job_board\?for=)?([\w-]+)/i],
  ["lever", /jobs\.(eu\.)?lever\.co\/([\w-]+)/i],
  ["smartrecruiters", /(?:careers|jobs)\.smartrecruiters\.com\/([\w-]+)/i],
  ["comeet", /comeet\.com?\/jobs\/([\w-]+\/[\w.]+)/i],
  // "https://intel.wd1.myworkdayjobs.com/en-US/External/job/..." → "intel/wd1/External".
  ["workday", /\/\/([\w-]+)\.(wd\d+)\.myworkdayjobs\.com\/(?:[a-z]{2}-[a-z]{2}\/)?(?!wday\b)([\w-]+)/i],
  ["ashby", /jobs\.ashbyhq\.com\/(?!api\b)([\w.-]+)/i],
  ["workable", /apply\.workable\.com\/(?!(?:j|api)\b)([\w-]+)|\/\/(?!(?:www|apply|jobs|resources)\.)([\w-]+)\.workable\.com/i],
  ["bamboohr", /\/\/(?!(?:www|api|app)\.)([\w-]+)\.bamboohr\.com/i],
  ["breezy", /\/\/(?!(?:www|app|api|assets-cdn)\.)([\w-]+)\.breezy\.hr/i],
  ["recruitee", /\/\/(?!(?:www|app|api|blog|support)\.)([\w-]+)\.recruitee\.com/i],
];

/** Recognizes a company from a link to its jobs page or to one of its jobs. */
export function companyFromLink(link) {
  for (const [system, regex] of LINKS) {
    const match = link.match(regex);
    if (!match) continue;
    const parts = match.slice(1).filter(Boolean);
    // Workday names a company by three parts; the others by one (a Workable link has two forms).
    // Lever's European server: "eu/<company>".
    if (system === "lever") return { key: `lever:${match[1] ? "eu/" : ""}${match[2]}`, system, id: `${match[1] ? "eu/" : ""}${match[2]}`, name: match[2] };
    const id = system === "workday" ? parts.join("/") : parts[0];
    if (id) return { key: `${system}:${id}`, system, id, name: id.split("/")[0] };
  }
  return null;
}

/** A careers site followed from its own page. */
export function siteCompany(url, name) {
  const page = new URL(url);
  page.hash = "";
  return { key: `site:${page.href}`, system: "site", id: page.href, name };
}
