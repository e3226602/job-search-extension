// Runs inside the open page through chrome.scripting, so it must stay
// self-contained: no imports and no references to outer variables.
export function readPage() {
  const textOf = (el) => (el?.innerText ?? "").trim();
  // The job's heading is the one the page title repeats; boards put other headings first, like "כניסה לאיזור האישי".
  const headings = [...document.querySelectorAll("h1, h2, h3")].filter((el) => textOf(el));
  const named = headings.find((el) => textOf(el).length >= 4 && document.title.includes(textOf(el).split("\n")[0]));
  const heading = textOf(named ?? headings.find((el) => el.tagName === "H1")).split("\n")[0];
  const selected = String(window.getSelection() ?? "").trim();
  let main = textOf(document.querySelector("main, [role=main]"));
  // A page that lists many jobs beside the open one: only the open job's box.
  if (named) {
    let box = named;
    while (box.parentElement && textOf(box).length < 700) box = box.parentElement;
    const boxText = textOf(box);
    if (boxText.length >= 300 && (!main || boxText.length < main.length)) main = boxText;
  }

  // Job boards describe a job for search engines too (schema.org JobPosting), with the company's name.
  let posting = null;
  for (const script of document.querySelectorAll('script[type="application/ld+json"]')) {
    try {
      const data = JSON.parse(script.textContent);
      const items = [data].flat().flatMap((item) => [item, ...(item?.["@graph"] ?? [])]);
      const found = items.find((item) => item && [item["@type"]].flat().includes("JobPosting"));
      if (found) {
        const organization = [found.hiringOrganization].flat()[0];
        posting = { title: String(found.title ?? ""), employer: String(organization?.name ?? organization ?? ""), posted: String(found.datePosted ?? "") };
        break;
      }
    } catch {}
  }
  // Boards without it link to the company's page: "מעבר למשרות נוספות <company>" (JobMaster),
  // "Company?companyID=" (JobNet), "/Employer/" (AllJobs). Menus are left out.
  const companyLink = [...document.querySelectorAll('a[href*="checkhevra" i], a[href*="Company?companyID" i], a[href*="/Employer/" i], a[href*="/cmp/" i]')]
    .find((link) => !link.closest("nav, header, footer, aside, [role=navigation]") && textOf(link).length >= 2);
  // Indeed's job page marks the company's name in the job's header, and keeps it in the page's data too.
  const companyBox = document.querySelector('[data-testid="inlineHeader-companyName"], [data-company-name="true"], [data-testid="jobsearch-CompanyInfoContainer"] [data-company-name]');
  let companyName = textOf(companyBox?.querySelector("a") ?? companyBox).split("\n")[0].replace(/\s*[★☆]?\s*\d(?:[.,]\d)?\s*$/, "").trim();
  if (!companyName && /(^|\.)indeed\./i.test(location.hostname)) {
    for (const script of document.querySelectorAll("script:not([src])")) {
      const found = (script.textContent ?? "").match(/"jobInfoHeaderModel"\s*:\s*\{[^]{0,4000}?"companyName"\s*:\s*"((?:[^"\\]|\\.){1,100})"/);
      if (found) {
        try { companyName = JSON.parse(`"${found[1]}"`).trim(); } catch {}
        break;
      }
    }
  }

  // Indeed's search page shows the open job beside a list of 15 others: only that job, its title,
  // company and place over the description. A description written as one paragraph ("…hands on. לפחות 5 שנים
  // ניסיון ב-.Net לפחות 5 שנים ניסיון ב-React היכרות עם…") gets a line per requirement, so they can be listed.
  const description = /(^|\.)indeed\./i.test(location.hostname) ? document.querySelector("#jobDescriptionText") : null;
  let indeed = null;
  if (description && textOf(description).length >= 100) {
    const line = (selector) => textOf(document.querySelector(selector)).split("\n")[0];
    const title = line("[data-testid='jobsearch-JobInfoHeader-title'], .jobsearch-JobInfoHeader-title").replace(/\s*-\s*(?:job post|משרה)$/i, "");
    let body = textOf(description);
    if (body.split("\n").filter((row) => row.trim()).length < 4 && body.length > 400)
      body = body.replace(/\s*-\s*(יתרון|advantage)\s+/gi, " - $1\n")
        .replace(/(?<=[^\n])\s+(?<!(?:שנים|שנות|בעל|בעלת|בעל\/ת)\s)(?=(?:לפחות \d|ניסיון ב|היכרות|ידע ב|בעל(?:\/ת|ת)? ניסיון|יכולת|תואר|At least \d|\d+\+? years|Experience (?:with|in)|Knowledge of))/gu, "\n");
    const jk = new URLSearchParams(location.search).get("vjk") || new URLSearchParams(location.search).get("jk");
    indeed = {
      url: jk ? `${location.origin}/viewjob?jk=${jk}` : location.href.split("#")[0],
      title,
      text: [title, companyName || line("[data-testid='inlineHeader-companyName']"), line("[data-testid='inlineHeader-companyLocation'], [data-testid='job-location']"), "", body].join("\n").trim(),
    };
  }

  return {
    // "#/position/123" is the job itself on a one-page site (the civil service's tenders).
    url: indeed?.url ?? (/^#[!/]./.test(location.hash) ? location.href : location.href.split("#")[0]),
    site: location.hostname.replace(/^www\./, ""),
    title: indeed?.title || heading || document.title,
    pageTitle: document.title || document.querySelector('meta[property="og:title"]')?.content || "",
    posting,
    companyLink: textOf(companyLink).split("\n")[0],
    companyName,
    text: selected.length > 300 ? selected : indeed ? indeed.text : main.length > 300 ? main : textOf(document.body),
  };
}
