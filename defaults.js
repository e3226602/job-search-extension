// Starting values for the settings screen. A value changed there wins over this file.
export const DEFAULTS = {
  // Job titles to look for, separated by commas. Empty = all fields.
  titles: "",
  // Years of experience, or null when not given.
  years: null,
  // student, junior, regular, senior, lead, manager
  levels: ["student", "junior", "regular", "senior", "lead", "manager"],
  // Skills that the resume doesn't mention or that weren't recognized in it.
  extraSkills: "",
  // Skills recognized in the resumes that the user took off under them (studied, never worked with): not counted anywhere.
  removedSkills: [],

  // Cities, or regions: ירושלים והסביבה, מרכז, שרון, שפלה, צפון, דרום
  // Empty = the place doesn't change the score.
  placesPreferred: "",
  placesPossible: "",
  placesExcluded: "",
  remoteOk: true,
  // A hybrid job with at most this many days a week in the office fits from any place. 0 = no.
  hybridDays: 2,

  // Google Groups of job postings to read, one per line: a name and the group's address,
  // e.g. "משרות | https://groups.google.com/u/1/g/some-group" (lib/groups.js parseGroups). Empty = none.
  groups: "",

  // Company key (see lib/companies.js) -> "high" or "off"
  companyPriority: {},
  // Companies whose jobs are hidden from the cards, as shown on the card (company-filter.js).
  hiddenCompanies: [],

  // Years the user wrote by hand per skill, under the resumes ("בפועל", experience-panel.js): { "C#": 8 }. They
  // count in the fit instead of the years the resume's dated jobs show (lib/recruiter.js depthOf).
  skillActual: {},

  // Words that rule out a job when they appear in its title.
  blockedWords: "",
  // Her choice (15.12): no more than two weeks back.
  maxAgeDays: 14,
  // From this score a job counts as a match; up to 20 points below it is "worth a look".
  minScore: 65,
};
