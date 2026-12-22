// Reading a Google Groups page: a group's list of conversations, or one conversation.
// Runs in offscreen.html (the background worker has no DOMParser) and in tests, so it stays
// self-contained: no imports and no references to outer variables.
// Google's class names are scrambled and change, so only roles, tags and links are used.
// The pages are asked for with ?hl=en, so the words and dates here are English.

/**
 * { denied, title, threads: [{ id, subject, snippet }], messages: [{ date, text, mailto, links }] }.
 * `links`: [{ href, text, at }], `at` being where the link's words start in `text`, so that a message
 * listing many jobs ("להגשת מועמדות: לחצו כאן") can give each job its own link.
 * `denied`: the page says there is no permission, i.e. the account isn't signed in or isn't a member.
 */
export function readGroupPage(doc) {
  const clean = (text) => (text ?? "").replace(/\s+/g, " ").trim();
  const BLOCK = /^(?:P|DIV|LI|UL|OL|BR|H[1-6]|TR|SECTION|ARTICLE|TABLE|DT|DD|BLOCKQUOTE)$/;
  // With `links`, each link's place is marked while walking (\u0001<n>\u0002) and measured after tidying.
  const blockText = (node, links = null) => {
    let out = "";
    const walk = (current) => {
      for (const child of current.childNodes) {
        if (child.nodeType === 3) out += child.nodeValue;
        else if (child.nodeType === 1 && !/^(?:SCRIPT|STYLE|NOSCRIPT|SVG|BUTTON|IMG)$/.test(child.tagName)) {
          if (links && child.tagName === "A" && child.getAttribute("href")) {
            out += `\u0001${links.length}\u0002`;
            links.push({ href: child.getAttribute("href"), text: clean(child.textContent) });
          }
          const block = BLOCK.test(child.tagName);
          if (block) out += "\n";
          walk(child);
          if (block) out += "\n";
        }
      }
    };
    walk(node);
    let text = out.replace(/[ \t\r ]+/g, " ").replace(/ ?\n[\n ]*/g, "\n").trim();
    if (!links) return text;
    let match;
    while ((match = /\u0001(\d+)\u0002/.exec(text))) {
      links[Number(match[1])].at = match.index;
      text = text.slice(0, match.index) + text.slice(match.index + match[0].length);
    }
    return text;
  };
  const main = doc.querySelector("[role=main]") ?? doc.body;
  const pageText = clean(main?.textContent);

  const threads = [];
  const seen = new Set();
  for (const row of doc.querySelectorAll("[role=row]")) {
    const link = row.querySelector('a[href*="/c/"]');
    const id = link?.getAttribute("href").match(/\/c\/([\w-]+)/)?.[1];
    if (!id || seen.has(id)) continue;
    seen.add(id);
    // The row's texts in order: names, count, date, subject, snippet. The subject is the first
    // text the link repeats twice ("subject snippet" next to the date and again for screen readers).
    const lines = [...row.querySelectorAll("span, div")]
      .filter((node) => !node.children.length || [...node.childNodes].some((child) => child.nodeType === 3 && child.nodeValue.trim()))
      .map((node) => clean([...node.childNodes].filter((child) => child.nodeType === 3).map((child) => child.nodeValue).join(" ")))
      .filter(Boolean);
    const repeated = lines.find((line, index) => line.length > 2 && lines.indexOf(line, index + 1) > index && !/^unread,?$|^\d{1,2}:\d{2}(?:\s?[AP]M)?$|^[A-Z][a-z]{2} \d{1,2}(?:, \d{4})?$/i.test(line));
    threads.push({ id, subject: repeated ?? clean(link.textContent), snippet: lines[lines.indexOf(repeated) + 1] ?? "" });
  }

  const messages = [...doc.querySelectorAll("section[role=listitem]")].map((section) => {
    const body = section.querySelector("[role=region]");
    // "Dec 9, 2026, 12:19:37 AM (7 days ago)": the full date is the longest date-like text.
    const date = [...section.querySelectorAll("span")]
      .map((span) => clean(span.textContent))
      .filter((text) => /\d{1,2}:\d{2}/.test(text) && /\b\d{4}\b|[AP]M|ago/i.test(text) && text.length < 60)
      .sort((a, b) => b.length - a.length)[0] ?? "";
    const mailto = body ? [...body.querySelectorAll('a[href^="mailto:" i]')].map((a) => a.getAttribute("href").slice(7).split("?")[0]) : [];
    const links = [];
    const text = body ? blockText(body, links) : "";
    return { date: date.replace(/\s*\(.*\)\s*$/, ""), text, mailto, links };
  });

  // Only a page with nothing in it counts: a member's menus also say "You do not have permission to delete".
  const denied = !threads.length && !messages.length && /You don't have permission to access this content|Content unavailable|Sign in to view/i.test(pageText);
  return { denied, title: clean(doc.querySelector("h1")?.textContent ?? ""), threads, messages };
}
