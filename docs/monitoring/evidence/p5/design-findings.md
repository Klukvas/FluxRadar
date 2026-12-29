# Design spot check of the fixed dashboard (commit 93e3dd95)

Setup: detached worktree on 93e3dd95, docker postgres:17-alpine on 127.0.0.1:55731, seed `--set all --period year --now 2027-01-11T09:00:00Z`, `monitoring-qa-clock.ts --weeks 8 --fake-script flip`, onboardingSkippedAt set by SQL, API with Date-shift to 2027-03-10 (MONITORING_PROVIDERS=fake, scheduler off), vite dev server. Run states by SQL on W09 (2027-03-01): Pro site 1 budget-stopped/bound-violation (7 of 10), Pro site 2 budget-stopped/budget (7 of 10), Pro site 3 running (7 of 10), Agency site 1 pending with no plan (not started), Agency site 3 empty window (all weekly runs W04-W09 + monthly stopped, no answers). Viewports 360 and 1440; en, uk, ru. Measurements by script (targets, overflow, WCAG contrast, Tab-key focus ring, clipped text).

## Verdict: PASS (0 HIGH, 1 MEDIUM)

## Earlier findings
- M1 FIXED. "Where to appear" panel now at y = 2,197 px (1440 en; 7,219 before) and 4,130-4,400 px at 360 (13,123 before). A 105x44 (en) / 83x44 (uk) jump link sits in the first screen (y = 366 at 1440, 563-634 at 360), moves the view to the panel and focuses its heading. Every link in the panel and every citation link in question detail is 44 px high (0 targets under 44 px on any checked page). PNGs: pro-bound-en-1440-top, pro-bound-uk-360-top, appear-en-1440, appear-en-360, appear-uk-360, appear-ru-360, qcite-links-uk-360, qcite-links-en-1440, jump-after-en-360, jump-after-uk-1440. Residual (LOW): at 360 the panel itself is still ~5 screens down; only the link is near the top.
- M2 FIXED. Rendered pages and a direct call of the copy functions for 0,1,2,3,4,5,11,12,14,21,22,25,100,101,102 (uk, ru): competitor sentence ("названо 1 раз / 2 рази / 5 разів / 21 раз ... із 21 згадки / 22 згадок"), chart summary ("за 1 тиждень / 2 тижні / 5 тижнів / 21 тиждень"), run sentences ("із 1/21 запитання, із 2 запитань"), ru likewise. No wrong form found. PNGs: pro-bound-uk-1440-top, usage-bound-uk-360, usage-bound-ru-360.
- L1 FIXED. Empty window shows "No answers in this window yet." and no "named 0 times out of 0 mentions" (agency-emptywin-en-1440-top, agency-emptywin-uk-360-top). The stopped notice stays on top even though the latest check has 0 answers ("0 of 10 questions were asked").
- L2 FIXED. The hint appears once above the list; each row shows its domain once (appear-en-1440, appear-en-360).
- L7 FIXED. Foreign/unknown site: only "Back to sites" and the alert, no "Manage questions" (notfound-en-360-top); foreign question: "Back to results" and the alert (notfound-q-en-360-top).

## New run lines (all correct)
- In progress: "Latest check, Week 9...: Running. In progress: 7 of 10 questions so far." (uk "У процесі: поки що 7 із 10 запитань."); table row "Running / 7 of 10 / Not finished" (pro-running-en-360-top, usage-running-uk-360).
- Not started: "Waiting. Not started yet." and table cell "Not started yet" instead of "0 of 0" (usage-notstarted-en-360).
- Cost pause vs allowance: bound-violation = "Paused early (cost protection)" with the "provider's answer cost more than expected" notice; budget = "Stopped early (allowance)" with the "plan's checking allowance" notice; both in en/uk/ru, notice on top (pro-bound-en-1440-top, pro-bound-uk-360-top, usage-budget-en-1440, usage-bound-en-360).
- Monthly and weekly Gemini cards, and question detail: "Model knowledge, no web search" (en/uk/ru; qdetail-en-1440-full, pro-bound-en-1440-full).

## No regressions
- No horizontal overflow (document width = viewport) on 7 page types x 3 languages x 2 viewports.
- Text contrast: 0 failures in 319-555 text nodes per page.
- Tab-key focus: every focusable control shows the 2 px dotted #339 ring (0 without ring over 68 Tab stops; focus order unchanged).
- Trend chart, gap legend, table fallback, competitor list unchanged (pro-bound-en-1440-full).

## NEW MEDIUM
N1. The new status label "Paused early (cost protection)" is clipped in the Recent checks card at narrow widths. The chip is wider than its cell and the table wrapper cuts it: en 360 "Paused early (cost protec", uk 360 "Призупинено раніше (захис", ru "Приостановлено раньше (защита бюджета)" (text ends 84 px past the edge at 360, still 24-44 px at 400 uk/ru); ru "Остановлено раньше (лимит)" 5 px at 360. The full wording is still in the notice and the "Latest check" sentence, so nothing is lost, but the chip reads as broken.
 Screen: Pro site dashboard, Recent checks, bound-violation run. Viewports 360 (and 400 uk/ru). Languages en, uk, ru. PNGs: usage-bound-en-360.png, usage-bound-uk-360.png, usage-bound-ru-360.png.
 Fix: let the status chip wrap (`white-space: normal`, `max-width: 100%`, `overflow-wrap: anywhere`) in the card layout of the checks table, or shorten the label ("Paused (cost)"); the check is `.status-chip` inside `.table-wrap` in apps/web/src/styles/monitoring-dashboard.css.

## LOW
L-a. At 360 the "Where to appear" panel is still about 5 screens down (jump link covers the first screen).
L-b. Seed questions are English inside uk/ru pages (test data, not product).
L-c. 1440: the left headline card still leaves an empty column under it while the competitors card runs on (not part of this fix, unchanged).

## Not measured
Real provider data; screen reader output; 768 px; model-switch and gap variants (unchanged by this fix).
