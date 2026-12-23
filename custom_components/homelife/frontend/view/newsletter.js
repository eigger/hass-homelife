import { options } from "./catalog.js";

// The monthly household newsletter (LIFE-08). The server picks the moments and says
// which part of the month it collected; this only shows them.
export function refreshNewsletter(view, ids) {
  const { copy, homeTimeZone } = view;
  const section = view.find(".newsletter");
  const issues = view.room?.newsletters;
  section.hidden = !Array.isArray(issues);
  if (section.hidden) return;
  const issue = issues.find(row => row.month === view.newsletterMonth) ?? issues[0];
  section.querySelector(".newsletter-empty").hidden = Boolean(issue);
  section.querySelector(".newsletter-issue").hidden = !issue;
  if (!issue) return;
  const locale = view.language === "ko" ? "ko-KR" : "en-US";
  const month = key => new Date(key + "-15T00:00:00Z")
    .toLocaleDateString(locale, { year: "numeric", month: "long", timeZone: "UTC" });
  const day = at => new Date(at * 1000)
    .toLocaleDateString(locale, { dateStyle: "medium", timeZone: homeTimeZone });
  options(section.querySelector(".newsletter-month"), issues.map(row => [row.month, month(row.month)]), issue.month);
  section.querySelector(".newsletter-range").textContent = copy.newsletterRange
    .replace("{from}", day(issue.from)).replace("{until}", day(issue.until))
    + (issue.final ? "" : " · " + copy.newsletterUpdating);
  section.querySelector(".newsletter-partial").hidden = !issue.partial;
  let shown = 0;
  for (const part of section.querySelectorAll("[data-section]")) {
    const rows = issue[part.dataset.section] ?? [];
    shown += rows.length;
    part.hidden = rows.length === 0;
    view.renderJournalList(part.querySelector("ul"), rows, ids, "newsletter");
  }
  section.querySelector(".newsletter-quiet").hidden = shown > 0;
}
