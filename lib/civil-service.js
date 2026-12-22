// The Civil Service Commission's tenders (נציבות שירות המדינה), her request 16.12.2026. gov.il itself answers
// any automated reader with a Cloudflare check, but the tenders are on the Commission's own jobs site
// (ejobs.gov.il/gius → merkava.mrp.gov.il/giusp), a SAP app whose public OData service gives every open
// tender in one GET, with its full text, without a sign-in. Checked 16.12.2026: 312 open tenders.
// Only computing and information-systems tenders are kept (the site's "מחשוב ותמיכה" category, or such words in
// the title); the matcher scores them like any other job. Applying is through the site's personal area, with a
// government sign-in: the card only opens the tender's page, nothing is filled or sent there.
import { checkResponse } from "./filtered.js";
import { htmlToText, tidy } from "./text.js";

const SITE = "https://merkava.mrp.gov.il";
export const CIVIL_SERVICE_HOST = /^merkava\.mrp\.gov\.il$/i;
/** The site's search page: the card's link to the source. */
export const CIVIL_SERVICE_PAGE = `${SITE}/giusp/index.html#/search-results`;
const FIELDS = [
  "RequestId", "JobName", "TenderNumber", "OfficeName", "OfficeUnitName", "LocationName", "Area", "JobPercent",
  "NumberOfJobs", "RankFrom", "RankTo", "JobRatingName", "PublishmenTypeName", "TenderPublicationDate",
  "LastSubmittingDate", "Tags1", "Tags2", "Tags3", "Tags4", "Tags5", "JobDes", "JobRequirements", "JobRemarks",
];
const API = `${SITE}/sap/opu/odata/ILG/GIUS_PUBLIC_AREA_SRV/TenderDataSet?$format=json&sap-client=470&$select=${FIELDS.join(",")}`;

// The site's own category for IT work.
const IT_TAG = /מחשוב|מערכות\s+מידע|סייבר|תקשוב/;
// Titles of IT work in other categories ("מרכז/ת (יישום מערכות מידע)" may sit under "שירות"). Not "פיתוח עסקי"
// or "פיתוח ארגוני", which are not software.
const IT_TITLE =
  /מערכות\s+מידע|מע['׳]\s*מידע|תוכנה|מחשוב|תקשוב|סייבר|אבטחת\s+מידע|דיגיטל|יישומים|מפתח|תכנ(?:ו|ת)ת|פיתוח(?!\s+(?:עסקי|ארגוני|הון|כלכלי|קהילתי|מקצועי|תעשי|אזורי|תשתיות))|נתונים|דאטה|ענן|\b(?:BI|IT|QA|DevOps|data|software|developer|cyber)\b/i;

/** "/Date(1797379200000)/" → milliseconds, or null. */
const sapDate = (value) => Number(String(value ?? "").match(/\/Date\((\d+)\)\//)?.[1]) || null;
const dayMonthYear = (ms) => new Date(ms).toLocaleDateString("he-IL", { timeZone: "Asia/Jerusalem" });
const field = (value) => String(value ?? "").trim();
/**
 * The site's texts are wrapped at a fixed width with "<br>" (about 75 characters), and a blank line between
 * paragraphs. A long line is joined to the next, so a sentence stays whole; short lines (headings, list items)
 * stay apart.
 */
function unwrapped(html) {
  const lines = String(html ?? "").split(/<br\s*\/?>/i).map((line) => htmlToText(line).trim());
  const out = [];
  let joining = false;
  for (const line of lines) {
    if (joining && line) out[out.length - 1] += ` ${line}`;
    else out.push(line);
    joining = line.length >= 60 && !/[:.]$/.test(line);
  }
  return out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
}

/** Whether a tender is IT work. */
export function isItTender(raw) {
  return [1, 2, 3, 4, 5].some((n) => IT_TAG.test(field(raw[`Tags${n}`]))) || IT_TITLE.test(field(raw.JobName));
}

/** The IT tenders of the service's answer, as jobs. */
export function civilServiceJobs(data) {
  return (data?.d?.results ?? [])
    .filter((raw) => field(raw.RequestId) && field(raw.JobName) && isItTender(raw))
    .map((raw) => {
      const office = field(raw.OfficeName);
      const unit = field(raw.OfficeUnitName).replace(/\s+/g, " ");
      const deadline = sapDate(raw.LastSubmittingDate);
      const percent = Number(raw.JobPercent);
      const ranks = [field(raw.RankFrom), field(raw.RankTo)].filter((rank) => rank && rank !== "0");
      const city = field(raw.LocationName);
      // The first lines carry what the card and the government facts (lib/government.js) read: the tender
      // number after "מכרז מס'", the office, and "שירות המדינה".
      const head = [
        `מכרז מס' ${field(raw.TenderNumber)} של נציבות שירות המדינה${field(raw.PublishmenTypeName) ? ` (${field(raw.PublishmenTypeName)})` : ""}`,
        `משרד: ${office}${unit && unit !== office ? ` (${unit})` : ""}`,
        `מקום: ${[...new Set([city, field(raw.Area)].filter(Boolean))].join(", ")}`,
        percent ? `היקף משרה: ${percent}%` : "",
        Number(raw.NumberOfJobs) > 1 ? `מספר משרות: ${Number(raw.NumberOfJobs)}` : "",
        ranks.length ? `דירוג ודרגות: ${[field(raw.JobRatingName).replace(/^\d+\s*/, ""), ranks.join("-")].filter(Boolean).join(" ")}` : "",
        deadline ? `הגשה עד: ${dayMonthYear(deadline)}` : "",
      ];
      const parts = [
        ["תיאור התפקיד", raw.JobDes],
        ["דרישות", raw.JobRequirements],
        ["הערות", raw.JobRemarks],
      ].map(([name, html]) => (field(html) ? `${name}:\n${unwrapped(html)}` : ""));
      const url = `${SITE}/giusp/index.html#/position/${field(raw.RequestId)}`;
      return {
        id: `civilservice:${field(raw.RequestId)}`,
        title: field(raw.JobName),
        company: office,
        employer: office,
        location: city || field(raw.Area),
        url,
        applyUrl: url,
        postedAt: sapDate(raw.TenderPublicationDate),
        // The last day to apply: the card shows it, and the age limit doesn't hide an open tender. The service
        // gives the day at 00:00 UTC; its end in Israel is 21:00/22:00 UTC (summer/winter), so 21:00 keeps the day.
        deadline: deadline ? deadline + 21 * 3_600_000 - 1 : null,
        text: tidy([...head, ...parts].filter(Boolean).join("\n")),
      };
    });
}

/** The open IT tenders: one GET, no cookies. */
export async function readCivilService() {
  const response = await fetch(API, { credentials: "omit", headers: { Accept: "application/json" }, signal: AbortSignal.timeout(60_000) });
  checkResponse(response, API);
  return civilServiceJobs(await response.json());
}
