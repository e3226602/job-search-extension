// Which reports of the Haredi workplaces sheet go with a job. A job that a staffing agency posts for a client
// is matched by the client (the employer); the agency's own reports are kept apart, since they tell about
// the agency, not about the place she would work at. Only rank and the card use this: the score doesn't.
import { sameCompany } from "./boards.js";
import { AGENCIES } from "./government.js";
import { sheetRows } from "./sheet.js";

/** The staffing agency that posted the job, or "" when the company posted it itself. */
export function agencyOf(job) {
  const facts = job.facts ?? {};
  if (job.postedBy) return job.postedBy;
  // On an agency's own site (Matrix, ONE...) the company field is the agency.
  const onAgencySite = !facts.board && (facts.recruiter || AGENCIES.some(({ nameRegex, alsoEmployer }) => !alsoEmployer && nameRegex.test(job.company ?? "")));
  return onAgencySite ? job.company ?? "" : "";
}

/**
 * { sheet, employer, agency, agencySheet }: sheet = the employer's reports (they give the rank),
 * agencySheet = the agency's other reports, [] when no agency posted the job.
 * employer is "" when an agency posted the job without naming it.
 */
export function sheetMatch(job) {
  const posted = agencyOf(job);
  if (!posted) return { sheet: sheetRows(job.company), employer: job.company ?? "", agency: "", agencySheet: [] };
  // A known agency by its plain name: "Matrix – משרדי ממשלה" (a list on Matrix's site) is Matrix, and only "Matrix"
  // finds all its reports ("מטריקס תלפיות" too).
  const agency = AGENCIES.find(({ nameRegex }) => nameRegex.test(posted))?.name ?? posted;
  const facts = job.facts ?? {};
  // The agency's own name is not the employer ("Matrix" read from a Matrix posting).
  const employer = [facts.employer, job.employer, job.company].find((name) => name && sameCompany(name, posted) === false && sameCompany(name, agency) === false) ?? "";
  const sheet = employer ? sheetRows(employer) : [];
  // A report such as "רפאל-Matrix Talpiot" is about the employer: shown once, with the employer's.
  const agencySheet = [...new Set([...sheetRows(agency), ...sheetRows(posted)])].filter((row) => !sheet.includes(row));
  return { sheet, employer, agency, agencySheet };
}
