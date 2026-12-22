// Reading jobs from an ordinary careers site: one that has no known jobs system.
// Both functions also run inside an open page through chrome.scripting, so each must
// stay self-contained: no imports and no references to outer variables.

// Looks like a job title: Hebrew gender forms such as "מפתח/ת", or a role word.
export const JOB_TITLE = String.raw`[א-ת]\s?[/.]\s?(?:ת|ית|ה|יות|ות)(?![א-ת])|דרוש|(?<![א-ת])[ולה]?(?:מפתח|מהנדס|מנהל|רכז|מיישם|בודק|טכנאי|אנליסט|מנתח|ראש צוות|ארכיטקט|יועץ|מזכיר|נציג|פקיד|מתכנת|מדריך|מטמיע|חשב)|\b(?:developer|engineer|manager|analyst|specialist|architect|designer|administrator|consultant|scientist|intern|director|coordinator|tester|devops|representative|team lead)\b`;

/**
 * The jobs listed on a page: [{ id, title, url, text }]. `url` is the job's own page,
 * or null when the job is shown only inside the list (an accordion, for example).
 */
export function findJobsIn(titleSource, doc = document, base = location.href) {
  const looksLikeJob = new RegExp(titleSource, "iu");
  const NOT_A_TITLE = /קרא(?:ו)? עוד|לפרטים|מעבר למשרה|read more|apply now|הגשת מועמדות|כל המשרות/i;
  const BLOCK = /^(?:P|DIV|LI|UL|OL|BR|H[1-6]|TR|SECTION|ARTICLE|HEADER|FOOTER|TABLE|DT|DD)$/;
  const blockText = (node) => {
    let out = "";
    const walk = (current) => {
      for (const child of current.childNodes) {
        if (child.nodeType === 3) out += child.nodeValue;
        else if (child.nodeType === 1 && !/^(?:SCRIPT|STYLE|NOSCRIPT|SVG|BUTTON|IMG)$/.test(child.tagName)) {
          const block = BLOCK.test(child.tagName);
          if (block) out += "\n";
          walk(child);
          if (block) out += "\n";
        }
      }
    };
    walk(node);
    return out.replace(/[ \t ]+/g, " ").replace(/ ?\n[\n ]*/g, "\n").trim();
  };
  const clean = (text) => text.replace(/\s+/g, " ").trim();
  const pageUrl = base.split("#")[0];

  const candidates = [];
  for (const link of doc.querySelectorAll("a")) {
    // Menus and filters hold links to job fields, not to jobs. Body classes often name the page type, so they don't count.
    const area = link.closest("nav, header, footer, aside, form, [role=navigation], [class*=filter i], [class*=menu i], [class*=categor i]");
    if (area && area !== doc.body && area !== doc.documentElement) continue;
    const heading = link.querySelector("h1, h2, h3, h4, h5, [class*=title], [class*=Title]");
    const title = clean((heading ?? link).textContent).slice(0, 160);
    if (title.length < 6 || title.length > 150 || NOT_A_TITLE.test(title) || !looksLikeJob.test(title)) continue;
    let url = null;
    try {
      const target = new URL(link.getAttribute("href") ?? "", base);
      target.hash = "";
      if (/^https?:$/.test(target.protocol) && target.href !== pageUrl && !/whatsapp|facebook|twitter|linkedin\.com\/share|mailto/i.test(target.href)) url = target.href;
    } catch {}
    candidates.push({ link, title, url });
  }

  const jobs = new Map();
  for (const { link, title, url } of candidates) {
    // Widen to the job's own box: the largest one that holds no other job.
    let box = link;
    while (box.parentElement && box.parentElement !== doc.body) {
      const parent = box.parentElement;
      if (candidates.some((other) => other.title !== title && parent.contains(other.link))) break;
      if (blockText(parent).length > 6000) break;
      box = parent;
    }
    const id = url ?? `${pageUrl}#${title}`;
    if (!jobs.has(id)) jobs.set(id, { id, title, url, text: blockText(box) });
  }
  return [...jobs.values()];
}

/** The text of a single job's page, without menus and forms. */
export function jobPageText(doc, title) {
  for (const node of doc.querySelectorAll("nav, header, footer, aside, form, script, style, noscript, [role=navigation]")) node.remove();
  const BLOCK = /^(?:P|DIV|LI|UL|OL|BR|H[1-6]|TR|SECTION|ARTICLE|TABLE|DT|DD)$/;
  const blockText = (node) => {
    let out = "";
    const walk = (current) => {
      for (const child of current.childNodes) {
        if (child.nodeType === 3) out += child.nodeValue;
        else if (child.nodeType === 1 && !/^(?:BUTTON|IMG|SVG)$/.test(child.tagName)) {
          const block = BLOCK.test(child.tagName);
          if (block) out += "\n";
          walk(child);
          if (block) out += "\n";
        }
      }
    };
    walk(node);
    return out.replace(/[ \t ]+/g, " ").replace(/ ?\n[\n ]*/g, "\n").trim();
  };
  const clean = (text) => text.replace(/\s+/g, " ").trim();
  const start =
    [...doc.querySelectorAll("h1, h2")].find((heading) => clean(heading.textContent) === clean(title)) ?? doc.querySelector("h1");
  let box = start ?? doc.body;
  while (box.parentElement && blockText(box).length < 400) box = box.parentElement;
  return blockText(box);
}
