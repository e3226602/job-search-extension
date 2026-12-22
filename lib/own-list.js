// Companies from the Haredi sheet whose jobs are on their own careers sites, with no jobs system the
// extension reads (her request, 16.12.2026: "read them all automatically" instead of the hand list).
// The readers are in lib/own-sites.js; this list has no imports, because lib/companies.js and
// lib/boards.js need it and the readers import other code. `id` is the careers page (the card's link
// to the site), `site` picks the reader, `name` is how the sheet names the company. Checked 16.12.2026.
// The others of the old hand list are read through their jobs systems (lib/companies.js): Mobileye
// (Lever EU), Check Point (SmartRecruiters), Outbrain-Teads (Greenhouse), AudioCodes, AlgoSec, Skai and
// Tandem G (Comeet), CyberArk (now Palo Alto's Workday), NVIDIA, Genpact and Ex Libris/Clarivate (Workday),
// Jeen.ai (an ordinary "site"), Matrix and NESS (lib/agency-list.js).
const own = (site, name, id, aliases = []) => ({ key: `own:${site}`, system: "own", site, id, name, aliases });

export const OWN_SITES = [
  own("solaredge", "SolarEdge", "https://corporate.solaredge.com/en/careers/open-positions?country=Israel", ["סולאראדג'", "סולאראדג"]),
  own("monday", "monday.com", "https://monday.com/careers", ["monday", "מאנדיי"]),
  own("redis", "Redis", "https://redis.io/company/careers/current-job-openings/"),
  own("hyp", "Hyp", "https://hyp.co.il/career-in-hyp/", ["היפ", "CreditGuard", "קרדיט גארד"]),
  own("compie", "Compie", "https://www.compie.co.il/he/work/jobs/", ["קומפי"]),
  own("qualitest", "Qualitest", "https://careers.quality-ai.com/search/?q=&locationsearch=Israel", ["קוואליטסט", "Quality AI"]),
];
