// A hidden page that turns downloaded HTML into a document, since the
// background worker has no DOMParser. It answers messages from background.js.
import { JOB_TITLE, findJobsIn, jobPageText } from "./lib/site-jobs.js";
import { readGroupPage } from "./lib/group-page.js";

// Downloaded pages may carry inline handlers (onload="...", onerror="...").
// They never run here, but Chrome logs each one as a CSP error on the
// extensions page, so rename them before parsing; no reader uses them.
const quiet = (html) =>
  String(html || "").replace(/<[a-z][^>]*>/gi, (tag) => tag.replace(/(\s)on([a-z]+\s*=)/gi, "$1data-off-$2"));

chrome.runtime.onMessage.addListener((message, _sender, reply) => {
  if (message.target !== "offscreen") return;
  const doc = new DOMParser().parseFromString(quiet(message.html), "text/html");
  if (message.mode === "group") return reply(readGroupPage(doc)); // lib/groups.js
  reply(message.mode === "list" ? findJobsIn(JOB_TITLE, doc, message.base) : jobPageText(doc, message.title));
});
