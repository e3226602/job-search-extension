// Whether two company names are one company, also across languages ("אמדוקס" / "Amdocs"): sameCompany
// (lib/boards.js), else the names the extension knows from postings (namedCompany, HEBREW_KNOWN).
// Used by company-filter.js (search and hiding in the panel) and lib/matcher.js (hidden companies).

import { namedCompany, sameCompany } from "./boards.js";

const known = new Map();
/** The name the extension knows a company by, or the name itself. Kept, since it runs for every job. */
const canonical = (name) => {
  if (!known.has(name)) known.set(name, namedCompany(`חברת ${name}`) || name);
  return known.get(name);
};

export const sameName = (a, b) => Boolean(a && b && (sameCompany(a, b) || sameCompany(canonical(a), canonical(b))));
