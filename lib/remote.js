// Remote jobs: from where they can be done, their hours, and whether the work is as a freelancer.
// Pure functions, used by lib/sources.js (which remote jobs abroad to keep) and lib/matcher.js (facts).
import { isInIsrael } from "./places.js";

// Places a remote job is open to that include Israel.
const OPEN_PLACE = /\b(?:world\s?wide|anywhere|global(?:ly)?|emea|middle east|any (?:country|location|time ?zone))\b|ישראל|מכל מקום|מכל העולם/i;
// Europe alone usually needs the right to work there: worth a look, not a fit.
const EUROPE = "europe|european union|\\bEU\\b|cet|cest|nordics|dach|benelux";
const OTHER =
  "united states|north america|latin america|americas?|canada|mexico|brazil|argentina|colombia|chile|peru|costa rica|united kingdom|great britain|england|scotland|wales|ireland|germany|france|spain|portugal|italy|netherlands|belgium|switzerland|austria|poland|romania|czech(?:ia| republic)?|slovakia|hungary|greece|cyprus|sweden|norway|denmark|finland|estonia|lithuania|latvia|ukraine|serbia|croatia|bulgaria|turkey|india|pakistan|bangladesh|sri lanka|philippines|singapore|japan|china|hong kong|taiwan|korea|vietnam|thailand|malaysia|indonesia|australia|new zealand|south africa|nigeria|kenya|egypt|morocco|uae|united arab emirates|dubai|saudi arabia|qatar|asia|apac|latam|amer|namer";
// Short names are read as written, so "us" in a sentence is not the United States.
const SHORT = /(?<![\w.])(?:US|USA|U\.S\.A?\.?|UK|U\.K\.|EU)(?![\w])|,\s*(?!IL\b)[A-Z]{2}\b/;
const placeRegex = (names) => new RegExp(`(?<![\\p{L}])(?:${names})(?![\\p{L}])`, "iu");
const OTHER_PLACE = placeRegex(OTHER);
const EUROPE_PLACE = placeRegex(EUROPE);

// A posting that limits who may work from home: "US only", "must reside in Canada",
// "authorized to work in the United States", "Remote within the UK".
function limitRegex(names) {
  const place = `(?:the\\s+)?(?:${names})`;
  return new RegExp(
    [
      `(?:${names})\\s*[-–(]?\\s*(?:only|based only|residents? only)\\b`,
      `\\bonly\\s+(?:open\\s+to|available\\s+to|for|hiring\\s+in|accepting)?\\s*(?:candidates|applicants|people|residents|those)?\\s*(?:who\\s+are\\s+)?(?:based|located|living|residing)?\\s*(?:in|within|from)\\s+${place}`,
      `\\b(?:must|should|need\\s+to|needs\\s+to|required\\s+to|have\\s+to|has\\s+to)\\s+(?:be\\s+)?(?:currently\\s+)?(?:based|located|reside|residing|live|living|a\\s+resident|resident)\\s+(?:in|within|of)\\s+${place}`,
      `\\b(?:authori[sz]ed|authori[sz]ation|eligible|eligibility|legally\\s+(?:able|allowed|entitled)|right|permit)\\s+to\\s+work\\s+(?:in|within|for)\\s+${place}`,
      `(?:${names})\\s+(?:citizens?|citizenship|residents?|residency|work\\s+authori[sz]ation|work\\s+permit|persons?)\\b`,
      `\\bremote\\s*(?:\\(|[-–,:]\\s*|\\s+(?:in|within|from)\\s+(?:the\\s+)?)(?:${names})(?![\\p{L}])`,
    ].join("|"),
    "iu",
  );
}
const OTHER_LIMIT = limitRegex(`${OTHER}|(?-i:US|USA|U\\.S\\.A?\\.?|UK|U\\.K\\.)`);
const EUROPE_LIMIT = limitRegex(EUROPE);
const OPEN_TEXT =
  /work\s+from\s+anywhere|anywhere\s+in\s+the\s+world|(?:based|located|live|living|work)\s+anywhere|fully\s+distributed|\bworld\s?wide\b|globally\s+remote|remote\s*[-–,(]\s*(?:global|worldwide|anywhere|emea|israel)|\b(?:in|from|across)\s+(?:the\s+)?(?:emea|middle\s+east)\b|\b(?:in|from)\s+israel\b|מכל מקום|מכל העולם/i;

/** The place a text names, as written there, for the card. */
const named = (text, ...regexes) => regexes.map((regex) => text.match(regex)?.[0]).find(Boolean)?.replace(/^[,\s]+/, "").trim() ?? "";

function placeScope(place) {
  if (!place.trim()) return "";
  if (isInIsrael(place) || OPEN_PLACE.test(place)) return "open";
  if (OTHER_PLACE.test(place) || SHORT.test(place)) return "other";
  return EUROPE_PLACE.test(place) ? "europe" : "";
}

/**
 * From where a remote job can be done.
 * "open": Israel, worldwide, anywhere, EMEA. "europe": Europe only, so worth checking.
 * "other": only from another country, with `from` naming it. "": the posting does not say.
 * The location field decides first, by its remote parts ("Jerusalem; Remote - US" is remote only
 * from the US), then the whole of it; the text only when the location names no place.
 */
export function remoteScope({ location = "", text = "" }) {
  const remoteParts = location.split(/[,;|\n•]/).filter((part) => /remote|anywhere|world\s?wide|מהבית/i.test(part));
  const scopes = remoteParts.map(placeScope);
  for (const scope of ["open", "other", "europe"]) {
    const part = remoteParts[scopes.indexOf(scope)];
    if (part) return { scope, from: scope === "open" ? "" : named(part, OTHER_PLACE, SHORT, EUROPE_PLACE) };
  }
  const whole = placeScope(location);
  if (whole) return { scope: whole, from: whole === "open" ? "" : named(location, OTHER_PLACE, SHORT, EUROPE_PLACE) };
  const limit = text.match(OTHER_LIMIT);
  if (limit) return { scope: "other", from: named(limit[0], OTHER_PLACE, SHORT) || limit[0].slice(0, 40) };
  if (OPEN_TEXT.test(text)) return { scope: "open", from: "" };
  if (EUROPE_LIMIT.test(text)) return { scope: "europe", from: "" };
  return { scope: "", from: "" };
}

/** A remote location that is open to Israel by its name alone, for keeping a listed job of a company abroad. */
export const openFromIsrael = (location) => Boolean(location) && remoteScope({ location }).scope === "open";

// Working hours or a time zone the posting asks for.
const HOURS = [
  /\b(?:UTC|GMT)\s?[+\-−–]\s?\d{1,2}(?::\d\d)?(?:\s?(?:to|-|–|and)\s?(?:UTC|GMT)?\s?[+\-−–]\s?\d{1,2}(?::\d\d)?)?/,
  /\b(?:overlap|working hours|business hours|work hours|core hours|time ?zones?)\b[^.\n]{0,50}?\b(?:EST|EDT|PST|PDT|CST|CDT|MST|CET|CEST|EET|GMT|UTC|BST|Eastern|Pacific|Central|Mountain|American|European)\b(?:\s+(?:time|time ?zones?|hours|business hours))?/i,
  /\b(?:EST|EDT|PST|PDT|CET|CEST|Eastern|Pacific|Central European|European|American)\s*(?:\/\s*\w+\s*)?(?:time ?zones?|business hours|working hours|hours)\b/,
  /\bUS (?:hours|time ?zones?|business hours|working hours)\b|\b(?:in|within|overlap with) (?:the )?US time ?zones?/,
  /שעות (?:עבודה )?(?:אמריקאיות|אמריקה|ארה["״]ב|אירופה|אירופאיות)|(?:לפי |ב)?שעון (?:ארה["״]ב|אמריקה|אירופה|החוף המערבי|החוף המזרחי)|(?:עבודה |לעבוד )?(?:בשעות|מול) (?:ארה["״]ב|אמריקה|החוף המערבי|החוף המזרחי)/,
];

/** The hours or time zone a posting names, as written there (shortened), or "". */
export function workHours(text) {
  for (const regex of HOURS) {
    const found = text.match(regex)?.[0];
    if (found) return found.length > 60 ? `${found.slice(0, 57).replace(/\s+\S*$/, "")}…` : found.trim();
  }
  return "";
}

// Work as an independent contractor or freelancer, not as an employee.
const CONTRACTOR =
  // Not a privacy notice's "apply for a job or an independent contractor/agent position".
  /\b(?:is|be|as|hired\s+as|engaged\s+as|work\s+as|join\s+(?:us\s+)?as)\s+an?\s+(?:independent\s+)?(?:contractor|freelancer)\b(?!\s*\/)|\bindependent\s+contractor\s+(?:role|position|basis|agreement|engagement|relationship|contract)\b|\bcontractor\s+(?:role|position|basis|agreement|engagement|relationship|contract)\b|\bon\s+an?\s+(?:contract|contractor|freelance)\s+basis|\bfreelance\s+(?:role|position|basis|contract|job|work|opportunity|engagement)\b|\b1099\s+(?:contract|contractor|basis|position|role)\b|\(1099\)|\bB2B\s+(?:contract|agreement|basis)\b|self[- ]employed|כפרילנס(?:ר|רית)?|בפרילנס|משרת פרילנס|עבודת פרילנס|על בסיס פרילנס|כעצמאי(?:ת)?(?![א-ת])|עוסק(?:ת)? (?:מורשה|מורשית|פטור)|תמורת חשבונית|מול חשבונית|העסקה (?:דרך|מול) חשבונית/i;

export const isContractor = (text) => CONTRACTOR.test(text);
