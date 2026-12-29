// The staffing and IT-services companies of the employment-terms sheet (lib/terms.js) whose jobs are read
// from their own careers sites (readers in lib/agency-sites.js). Kept apart from the readers, with no
// imports, because lib/companies.js and lib/boards.js need this list and the readers import the boards' code.
// `id` is the careers page (the card's link to the site); `site` picks the reader; `name` is how the card
// and the Haredi sheet name the company. `aliases`: the other names postings give it, so a board's job by it
// is matched to its own site (sameCompany in lib/boards.js). Checked 15.12.2026.
// Not read: אקסיולנס (no site found), טריבייס (perhaps 3Base, one old job), ONE (already a "site"
// in lib/companies.js, and complete).
const site = (site, name, id, aliases = []) => ({ key: `agency:${site}`, system: "agency", site, id, name, aliases });
const drushim = (code, slug) => `https://www.drushim.co.il/%D7%93%D7%A8%D7%95%D7%A9%D7%99%D7%9D-${code}-${slug}/`;

export const AGENCY_SITES = [
  site("elad", "אלעד מערכות", "https://careers.eladsoft.com/jobs/", ["אלעד", "Elad Systems", "Elad Software", "אלעד תוכנה"]),
  site("matrix", "מטריקס", "https://www.matrix.co.il/jobs/", ["Matrix", "Matrix IT", "מטריקס IT"]),
  site("ness", "נס טכנולוגיות", "https://www.ness-tech.co.il/careers/", ["Ness", "Ness Technologies", "נס"]),
  // Ness's IT-outsourcing subsidiary (her question, 16.12.2026); not in either sheet. Many placements in ministries.
  site("gness", "G-NESS", "https://g-ness.co.il/%D7%9E%D7%A9%D7%A8%D7%95%D7%AA/", ["G-Ness", "GNESS", "ג'י נס", "ג'י-נס", "ג׳י נס", "ג׳י-נס"]),
  site("hms", "HMS הלפרין", "https://hms.co.il/jobs/", ["HMS", "הלפרין", "הלפרין HMS", "הלפרין יועצים"]),
  site("aman", "אמן", "https://www.aman.co.il/careers/", ["Aman", "Aman Group", "קבוצת אמן", "Aman Computers", "אמן מחשבים", "א.מ.ן מחשבים"]),
  site("consist", "קונסיסט", "https://www.consist.co.il/jobs/", ["Consist"]),
  site("comblack", "קומבלק", "https://comblack.co.il/career/", ["ComBlack", "Comblack"]),
  site("prologic", "פרולוג'יק", "https://www.prologic.co.il/High-tech-jobs", ["Prologic", "פרולוגיק"]),
  site("gav", "גב מערכות", "https://gav.co.il/jobs/", ["GAV Systems", "GAV"]),
  site("bynet", "בינת", "https://www.bynet.co.il/career/open-positions/", ["Bynet", "בינת מערכות"]),
  site("milgam", "מילגם", "https://www.milgam.co.il/careers/", ["Milgam"]),
  site("peax", "Peax", "https://peax.co.il/career/", ["הורייזן", "Horizon Technologies", "פיקס"]),
  site("razel", "רזאל", "http://www.razel.co.il/html5/?_id=9177&did=8843&G=9177", ["Razel", "רזאל מערכות"]),
  site("tigbur", "תגבור", "https://tigbur.co.il/%D7%9C%D7%95%D7%97-%D7%9E%D7%A9%D7%A8%D7%95%D7%AA-%D7%A8%D7%90%D7%A9%D7%99/", ["תיגבור", "Tigbur"]),
  site("tcm", "TCM", "https://tcm.co.il/jobs/", ["TCM טכנולוגיות", "TCM Technologies"]),
  // The sheet's "לוגאן"; she gave the site on 15.12.2026 (an Indeed job of theirs).
  site("logon", "לוג-און תוכנה", "https://b.log-on.com/%D7%97%D7%99%D7%A4%D7%95%D7%A9-%D7%9E%D7%A9%D7%A8%D7%95%D7%AA-%D7%91%D7%94%D7%99%D7%99%D7%98%D7%A7/",
    ["לוג-און", "לוג און", "לוגאון", "לוגאן", "Log-On", "Log On", "LogOn", "Log-On Software", "Log On Software"]),
  // Her request, 29.12.2026: she followed two single jobs of theirs, which brought nothing new.
  site("logica", "Logica-IT", "https://logica-it.com/jobs/", ["Logica", "Logica IT", "לוג'יקה", "לוגיקה", "חברת Logica-IT"]),
  // No list of their own that can be read: their page on Drushim, read through Drushim's company API.
  site("unilink", "יונילינק", drushim(8275, "%D7%99%D7%95%D7%A0%D7%99%D7%9C%D7%99%D7%A0%D7%A7"), ["Unilink"]),
  site("taldor", "טלדור", drushim(4179623, "%D7%98%D7%9C%D7%93%D7%95%D7%A8"), ["Taldor"]),
  site("yael", "יעל תוכנה", drushim(28853, "%D7%99%D7%A2%D7%9C-%D7%AA%D7%95%D7%9B%D7%A0%D7%94"), ["קבוצת יעל", "Yael Software", "Yael Group",
    // Korentec (Haifa), bought by Yael Group in 2022; its postings say "Yael Korentec Technologies" (her Jobify card, 16.12.2026).
    "Yael Korentec Technologies", "Yael Korentec", "Korentec", "Korentec Technologies", "קורנטק", "יעל קורנטק"]),
  site("malam", "מלם תים", drushim(2928568, "malam"), ["Malam Team", "MalamTeam", "מלם", "Malam"]),
  site("amanet", "AMANET (כולל סיסנת)", drushim(5642, "amanet"), ["AMANET", "אמנת", "קבוצת AMANET", "סיסנת", "סיסנט", "Sysnet"]),
  site("octali", "אוקטאלי אינטגרציה", drushim(22863, "%D7%90%D7%95%D7%A7%D7%98%D7%90%D7%9C%D7%99"), ["אוקטלי", "Octally", "Octali"]),
  site("spl", "SPL (Software AG)", drushim(9651, "software-ag-spl"), ["SPL", "Software AG"]),
];
