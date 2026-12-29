# Package 9 live QA: snapshot, prices with FX, public pages, legal drafts

Verdict: PASS. Commit `15dd0ccc` (branch feat/monitoring-subscription), 2026-12-29 (Kyiv). Loopback only,
synthetic accounts (`qa9-*@example.test`), fake assistants. The only real network calls were the public
NBU and NBP rate endpoints.

## Harness

- APFS clone of the worktree, packages and web built there; no file in the worktree changed outside this folder.
- Own tmpfs Postgres 17 container, `pnpm exec prisma migrate deploy` (42 migrations), seeded accounts and profiles;
  `scripts/monitoring-qa-seed.ts` for the subscriber, `scripts/monitoring-fixture-site.ts` as its site.
- API `node src/index.ts` on loopback with `MONITORING_ENABLED=true MONITORING_SNAPSHOT_ENABLED=true
  MONITORING_PROVIDERS=fake`, test product ids for the three tiers, `TRUST_PROXY=1`; every process loaded a
  preload that logs outbound calls and blocks all hosts except loopback, bank.gov.ua and api.nbp.pl (nothing was blocked).
- Web: the built `dist` behind a small static server that follows the `try_files` rules of `deploy/nginx.conf`
  (its redirects are not reproduced).
- For some cases a QA-only entry started the same app with the worker off, or with a fake script that fails every
  ask; in the pre-billing case it also dropped the provider limiter's back-off waits.
- Simulated states (DB edits in the throwaway database) are named where used. The system clock was not touched.

## Results

| # | Scenario | Result | Evidence |
|---|---|---|---|
| 1 | Kill switch: flags unset | PASS | s1-*.jpg. `monitoring-prerender-golden.test.ts` 2/2; all 6 pinned files equal; `/billing/prices` has `monitoringEnabled:false, subscriptions:null`; snapshot routes 404 with and without session; no outbound call |
| 2 | Pricing with offers, FX line | PASS | s2-*.jpg. First read after boot `fx:null`, second UAH 44.969 (NBU 2026-12-29) and PLN 4.1433 (NBP 2026-12-28), equal to a direct call of both endpoints; $29/$79/$249, yearly $290/$790/$2,490, extra site $15/$150; rounding checked; no overflow at 375 |
| 3 | Snapshot happy path | PASS | s3-*.jpg; queries in "3" below. Mentions, named instead and domains shown; no monitoring rows; ledger only on snapshot and service days |
| 4 | Abuse and limits | PASS | s4-*.jpg; "4" below |
| 5 | Failures | PASS | s5-*.jpg; "5" below |
| 6 | Methodology on /checks, landing, cabinet line | PASS | s6-*.jpg. en/uk/ru on `/checks`, `/uk/checks`, `/ru/checks`, `/monitoring/ai-visibility#method`; cabinet line links to `#method`; no overflow at 375 |
| 7 | Retention | PASS | "7" below |
| 8 | Legal drafts not served | PASS | s8-*.jpg; "8" below |
| b | `MONITORING_SNAPSHOT_ENABLED=false` mid-run | PASS | s8b-*.jpg; `paused` stored; released / partial / kept each shown on the page |
| c | Dead job | PASS | "c" below |
| d | Monthly-scan limit line, no search claim | PASS | s9d-*.jpg; web en/uk/ru, scan PDF en/uk |
| e | Held grant scan on retry | PASS | s9e-held-retry-en-1280.jpg; 409 `MONITORING_GRANT_HELD` for retry and process, page explains |

## Seen on the way (not failures of the scenarios)

1. Methodology "Claude monthly" joins tier names with a comma only: "On Pro, Agency, Claude ...",
   "На тарифах Pro, Agency Claude ..." (`apps/web/src/MonitoringMethodology.tsx:16`).
2. A signed-in account whose tour is still pending, opening `/monitoring/...` by address, lands on `/profiles`
   (`apps/web/src/app-session.ts`, onboarding branch; the same branch is on main). Once the tour is closed the
   address works. A new account following the snapshot link from pricing can hit this.
3. With every ask answered 429, the limiter's back-off (up to 5 minutes per provider,
   `apps/api/src/monitoring/queue/provider-limiter.ts:29`) keeps a snapshot "running": 1 of 10 questions after
   3 minutes. Seen with the fake script only.
4. The seeded monthly scan is `Partial` in the database; its score card reads "Completed" above the
   "A section could not be read" box. Not investigated.

## Not measured

- Parsing of real assistant answers (OWNER-QUEUE 23); no real provider, Creem or Telegram call.
- The monthly report PDF (no finished service month); its limit label was not rendered.
- nginx redirects such as `/checks?lang=uk` to `/uk/checks`.

## Commands and queries

Snapshot POST: `POST /monitoring/snapshot` with profile id, market language and consent, one `X-Forwarded-For`
per case. Retention: `node scripts/monitoring-qa-clock.ts --now <ISO>`. Monthly scan:
`scripts/monitoring-qa-clock.ts --now <ISO> --weeks 4 --drain-scans` with `MONITORING_QA_ORIGIN_MAP`.
Built web search: `grep -rlF <draft marker> apps/web/dist`. PDF text: `pdftotext -layout`.
Queries are on `VisibilitySnapshot` (status, `resultsJson->>'statusReason'`, `costMicroUsd`), `MonitoringJob`,
`VisibilitySnapshotClaim`, `VisibilitySnapshotAccountClaim`, `ServiceBudgetDay`.

### 3

```
         t          | count 
--------------------+-------
 ExtractionCache    |     0
 MonitoredQuestion  |     0
 MonitoredSite      |     0
 MonitoringBudget   |     0
 MonitoringConsent  |     0
 ServiceBudgetDay   |     2
 VisibilityAnswer   |     0
 VisibilityResult   |     0
 VisibilityRun      |     0
 VisibilitySnapshot |     1
(10 rows)

    day     |   kind   | capMicroUsd | committedMicroUsd 
------------+----------+-------------+-------------------
 2026-12-28 | all      |    30000000 |            180867
 2026-12-28 | snapshot |     5000000 |            180867
(2 rows)

  status   |        domain        | costMicroUsd | rlen | has_url | ip |  kept   
-----------+----------------------+--------------+------+---------+----+---------
 completed | dniprovski-zori.test |       180867 | 3571 | f       | t  | 30 days
(1 row)

        kind         | status | attempts | statusReason 
---------------------+--------+----------+--------------
 visibility-snapshot | done   |        1 | 
(1 row)

 domain_claims | account_claims 
---------------+----------------
             1 |              1
(1 row)

                                         consent                                         
-----------------------------------------------------------------------------------------
 {"providers":["openai","perplexity"],"noticeVersion":"monitoring-processing-notice-v1"}
(1 row)
```

### 4: account, www/m. twins, unverified, pl

```
### 4a second snapshot, same account
200
-- other domain:
{"success":false,"data":null,"error":{"code":"SNAPSHOT_USED","message":"your account has already had its free snapshot"}}
HTTP 409
-- same domain:
{"success":false,"data":{"claimedAt":"2026-12-28T22:10:58.097Z"},"error":{"code":"SNAPSHOT_DOMAIN_USED","message":"this domain has already had a free snapshot"}}
HTTP 409
### 4b www / m. twins
200
200
200
twin1 True twin-shop.test queued HTTP 202
-- before twins
 snaps | dom | acc | jobs | snapshot_committed 
-------+-----+-----+------+--------------------
     2 |   2 |   2 |    2 |             240704
(1 row)

-- twin2 (www.)
{"success":false,"data":{"claimedAt":"2026-12-28T22:12:33.194Z"},"error":{"code":"SNAPSHOT_DOMAIN_USED","message":"this domain has already had a free snapshot"}}
HTTP 409
-- twin3 (M. :443 trailing dot)
{"success":false,"data":{"claimedAt":"2026-12-28T22:12:33.194Z"},"error":{"code":"SNAPSHOT_DOMAIN_USED","message":"this domain has already had a free snapshot"}}
HTTP 409
-- after twins
 snaps | dom | acc | jobs | snapshot_committed 
-------+-----+-----+------+--------------------
     2 |   2 |   2 |    2 |             252564
(1 row)

-- twin2 reads twin1 snapshot by id
{"success":false,"data":null,"error":{"code":"NOT_FOUND","message":"snapshot not found"}}
HTTP 404
{"success":true,"data":{"emailVerified":true,"accountClaimed":false,"snapshot":null},"error":null}
HTTP 200
### 4c unverified
200
{"success":false,"data":null,"error":{"code":"EMAIL_NOT_VERIFIED","message":"confirm your email address first"}}
HTTP 403
{"success":true,"data":{"emailVerified":false,"accountClaimed":false,"snapshot":null},"error":null}
HTTP 200
### 4d pl
200
-- pl on .com
{"success":false,"data":null,"error":{"code":"VALIDATION","message":"Polish is offered only for .pl domains"}}
HTTP 400
 snaps | dom | acc | jobs | snapshot_committed 
-------+-----+-----+------+--------------------
     2 |   2 |   2 |    2 |             252564
(1 row)

-- pl on .pl
klinika-qa.pl pl queued HTTP 202
```

### 4: IP and registrable domain

```
### 4e IPv4 limit (same address 203.0.113.7)
ip1 203.0.113.7 -> 202 ip1-qa.test
ip2 203.0.113.7 -> 202 ip2-qa.test
ip3 203.0.113.7 -> 202 ip3-qa.test
ip4 203.0.113.7 -> 429 SNAPSHOT_IP_LIMIT: too many free snapshots from this network
ip4 203.0.113.8 -> 202 ip4-qa.test
### 4e IPv6 /56
c1 2001:db8:abcd:1200::1 -> 202 c1-qa.test
c2 2001:db8:abcd:12ff::2 -> 202 c2-qa.test
c3 2001:db8:abcd:1234::3 -> 202 c3-qa.test
c4 2001:db8:abcd:12aa:ffff::9 -> 429 SNAPSHOT_IP_LIMIT: too many free snapshots from this network
c4 2001:db8:abcd:1300::1 (next /56) -> 202 c4-qa.test
### 4f registrable domain cap (shop-r*.example.com)
r1 -> 202 shop-r1.example.com
r2 -> 202 shop-r2.example.com
r3 -> 202 shop-r3.example.com
r4 -> 429 SNAPSHOT_DOMAIN_LIMIT: too many free snapshots for this domain
 r4_account_claims | r4_domain_claims | distinct_ip_hashes 
-------------------+------------------+--------------------
                 0 |                0 |                 10
(1 row)

   domain    |   ip_hash    | hmac 
-------------+--------------+------
 ip1-qa.test | d2b92143be16 | t
 ip2-qa.test | d2b92143be16 | t
 ip3-qa.test | d2b92143be16 | t
 ip4-qa.test | 03999974e3ac | t
 c1-qa.test  | b267c55ee7fd | t
 c2-qa.test  | b267c55ee7fd | t
 c3-qa.test  | b267c55ee7fd | t
 c4-qa.test  | b0491129667d | t
(8 rows)

raw addresses in server log:
0
```

### 4: ledger after all runs

```
  status   | reason | count |  cost   |  min   |  max   
-----------+--------+-------+---------+--------+--------
 completed |        |    14 | 2532127 | 180856 | 180867
(1 row)

    day     |   kind   | committedMicroUsd 
------------+----------+-------------------
 2026-12-28 | snapshot |           2532127
 2026-12-28 | all      |           2532127
(2 rows)

         t          | count 
--------------------+-------
 ExtractionCache    |     0
 MonitoredQuestion  |     0
 MonitoredSite      |     0
 MonitoringBudget   |     0
 MonitoringConsent  |     0
 ServiceBudgetDay   |     2
 VisibilityAnswer   |     0
 VisibilityResult   |     0
 VisibilityRun      |     0
 VisibilitySnapshot |    14
(10 rows)
```

### 4: daily count (limit 3)

```
### 4g daily limit = 3
d1 -> 202 d1-qa.test
d2 -> 202 d2-qa.test
d3 -> 202 d3-qa.test
d4 -> 503 SNAPSHOT_DAILY_LIMIT: today’s free snapshots are all taken, try again tomorrow
HTTP/1.1 503 Service Unavailable
Retry-After: 6022
Mon Dec 28 22:19:38 UTC 2026
 d4_claims 
-----------
         0
(1 row)
```

### 4: USD cap, sub-cap to partial

```
### 4h queued snapshots against a 0.60 USD snapshot-day cap (no worker), bound 0.239
s1 -> 202 s1-qa.test queued
s2 -> 202 s2-qa.test queued
p1 -> 503 SNAPSHOT_DAILY_LIMIT: today’s free snapshots are all taken, try again tomorrow
   domain   | status 
------------+--------
 s1-qa.test | queued
 s2-qa.test | queued
(2 rows)

 p1_claims 
-----------
         0
(1 row)

 day | kind | capMicroUsd | committedMicroUsd | ownerAlertedAt | createdAt | updatedAt 
-----+------+-------------+-------------------+----------------+-----------+-----------
(0 rows)

### 4h USD sub-cap mid-run -> partial (snapshot day shifted to 520000 of 600000 after POST)
p1 POST -> 202 p1-qa.test queued
INSERT 0 1
   domain   | status  | reason | costMicroUsd | job  
------------+---------+--------+--------------+------
 p1-qa.test | partial | budget |        72477 | done
(1 row)

    day     |   kind   | capMicroUsd | committedMicroUsd 
------------+----------+-------------+-------------------
 2026-12-28 | snapshot |      600000 |            592477
 2026-12-28 | all      |    30000000 |             72477
(2 rows)

 p1_domain_claim 
-----------------
               1
(1 row)

partial budget claimed True [{'engine': 'chatgpt', 'answered': 4, 'mentioned': 2}, {'engine': 'perplexity', 'answered': 4, 'mentioned': 2}]
```

### 4: scheduler stop

```
### 4i scheduler stop (MONITORING_SCHEDULER_ENABLED=false)
{"time":"2026-12-28T22:21:10.946Z","level":"info","message":"monitoring configuration","enabled":true,"scheduler":false,"snapshot":true,"providers":"fake"}
p1 POST -> 503 SNAPSHOT_PAUSED: free snapshots are paused for now, try again later
s1 GET queued -> 200 queued reason=paused
       domain        |  status   |   job   | attempts 
---------------------+-----------+---------+----------
 shop-r1.example.com | completed | done    |        1
 shop-r2.example.com | completed | done    |        1
 shop-r3.example.com | completed | done    |        1
 s1-qa.test          | queued    | pending |        0
 s2-qa.test          | queued    | pending |        0
(5 rows)

-- after the scheduler is back
   domain   |  status   | costMicroUsd 
------------+-----------+--------------
 s1-qa.test | completed |       180867
 s2-qa.test | completed |       180867
(2 rows)

    day     |   kind   | capMicroUsd | committedMicroUsd 
------------+----------+-------------+-------------------
 2026-12-28 | snapshot |      600000 |            361734
 2026-12-28 | all      |    30000000 |            361734
(2 rows)
```

### 4: IP limit on the page

```
### 4 IP limit from the browser's own address (three POSTs sent as ::1, then the page)
ui6 -> 202 ui6-qa.test queued
ui7 -> 202 ui7-qa.test queued
ui8 -> 202 ui8-qa.test queued
```

### 5

```
### 5a every ask fails before billing (fake preBilling=1; harness drops the limiter's 429 backoff waits)
ui4 POST -> 202 ui4-qa.test queued
open=0
   domain    | status |  reason   | costMicroUsd | answer_cost | job  | attempts | dom_claim | acc_claim 
-------------+--------+-----------+--------------+-------------+------+----------+-----------+-----------
 ui4-qa.test | failed | providers |          217 |           0 | done |        1 |         0 |         0
(1 row)

state: failed providers accountClaimed False
-- immediate re-ask from the page after the released failure
 status  |        createdAt        
---------+-------------------------
 failed  | 2026-12-28 22:28:35.342
 running | 2026-12-28 22:29:00.755
(2 rows)

### 5b every ask settled at its bound (fake maybeBilled=1)
   domain    | status |  reason   | costMicroUsd | answer_cost | job  | attempts | dom_claim | acc_claim 
-------------+--------+-----------+--------------+-------------+------+----------+-----------+-----------
 ui3-qa.test | failed | providers |       224967 |      224750 | done |        1 |         1 |         1
(1 row)

stopped 47866
s5b2 pid 48044
ui3 POST again -> 409 SNAPSHOT_DOMAIN_USED: this domain has already had a free snapshot
state: failed providers accountClaimed True

### 5c service day cap reached after the POST, before generation (ServiceBudgetDay 'all' set to the cap)
ui5 POST -> 202 ui5-qa.test queued
INSERT 0 1
   domain    | status | reason | costMicroUsd | job  | attempts | dom_claim | acc_claim 
-------------+--------+--------+--------------+------+----------+-----------+-----------
 ui5-qa.test | failed | budget |            0 | done |        1 |         0 |         0
(1 row)

    day     | kind | capMicroUsd | committedMicroUsd 
------------+------+-------------+-------------------
 2026-12-28 | all  |    30000000 |          30000000
(1 row)

ui5 POST again while the cap is full -> 503 SNAPSHOT_DAILY_LIMIT: today’s free snapshots are all taken, try again tomorrow
```

### b: snapshots switched off

```
### 8(b) MONITORING_SNAPSHOT_ENABLED=false with queued (f1), mid-run (f2, worker killed) and in-flight (f3, DB-simulated) snapshots
snapshot route while off: 404
   domain   | status  | reason | q | costMicroUsd | job  | attempts | dom_claim | acc_claim 
------------+---------+--------+---+--------------+------+----------+-----------+-----------
 f1-qa.test | failed  | paused | 0 |            0 | done |        1 |         0 |         0
 f2-qa.test | partial | paused | 3 |        54412 | done |        2 |         1 |         1
 f3-qa.test | failed  | paused | 0 |            0 | done |        1 |         1 |         1
(3 rows)
```

### c: dead job

```
### 8(c) dead job: lease expired on attempt 3 (job state shifted in DB); f4 never asked, f5 worker killed mid-run, ui1 question in flight (DB-simulated)
   domain    | status  |   reason   | q | costMicroUsd |  job   |  job_reason   | dom_claim | acc_claim 
-------------+---------+------------+---+--------------+--------+---------------+-----------+-----------
 f4-qa.test  | failed  | generation | 0 |            0 | failed | lease-expired |         0 |         0
 f5-qa.test  | partial | providers  | 3 |        54412 | failed | lease-expired |         1 |         1
 ui1-qa.test | failed  | generation | 0 |            0 | failed | lease-expired |         1 |         1
(3 rows)
```

### d: limit line

```
### update (d): monthly scan limit line in web report and PDF
PDF en -> HTTP 200
11:Subscription monthly scan: up to 100 assistant requests, a lower ceiling than a one-time scan
12-
PDF uk -> HTTP 200
11:Місячне сканування за підпискою: до 100 запитів до асистентів — це нижча межа, ніж у разового
12-сканування
PDF ru -> HTTP 400
```

### e: held grant scan

```
### update (e): retry of a held grant scan (MONITORING_SCHEDULER_ENABLED=false)
200
 status  |   plan   
---------+----------
 Partial | Complete
(1 row)

POST /scans/{grantScan}/retry -> {"success":false,"data":null,"error":{"code":"MONITORING_GRANT_HELD","message":"paused, retry later"}} HTTP 409 
POST /scans/{grantScan}/process -> {"success":false,"data":null,"error":{"code":"MONITORING_GRANT_HELD","message":"paused, retry later"}} HTTP 409 
 status  
---------
 Partial
(1 row)
```

### 7: retention

```
### 7 retention, clock script at shifted --now (system clock untouched)
-- before
 snapshots | unexpired | account_claims | domain_claims | jobs 
-----------+-----------+----------------+---------------+------
        30 |        30 |             26 |            26 |   30
(1 row)

-- after monitoring-qa-clock.ts --now 2027-01-25T22:31:06Z (+28 days)
{"now":"2027-01-25T22:31:06.000Z", deletedSnapshotCount:0, deletedSnapshotDomainClaimCount:0}
 snapshots | unexpired | account_claims | domain_claims | jobs 
-----------+-----------+----------------+---------------+------
        30 |        30 |             26 |            26 |   30
(1 row)

-- after monitoring-qa-clock.ts --now 2027-01-28T22:31:06Z (+31 days)
{"now":"2027-01-28T22:31:06.000Z", deletedSnapshotCount:30, deletedSnapshotDomainClaimCount:0}
 snapshots | unexpired | account_claims | domain_claims | jobs 
-----------+-----------+----------------+---------------+------
         0 |         0 |             26 |            26 |    1
(1 row)

-- after monitoring-qa-clock.ts --now 2028-12-26T22:31:07Z (+729 days)
{"now":"2028-12-26T22:31:07.000Z", deletedSnapshotCount:0, deletedSnapshotDomainClaimCount:0}
 snapshots | unexpired | account_claims | domain_claims | jobs 
-----------+-----------+----------------+---------------+------
         0 |         0 |             26 |            26 |    1
(1 row)

-- after monitoring-qa-clock.ts --now 2028-12-28T22:31:07Z (+731 days)
{"now":"2028-12-28T22:31:07.000Z", deletedSnapshotCount:0, deletedSnapshotDomainClaimCount:26}
 snapshots | unexpired | account_claims | domain_claims | jobs 
-----------+-----------+----------------+---------------+------
         0 |         0 |             26 |             0 |    1
(1 row)

-- after +731 days: account claim holds, domain is free for another account
happy GET -> 200 snapshot None accountClaimed True
happy POST -> 409 SNAPSHOT_USED: your account has already had its free snapshot
twin2 (www.twin-shop.test) POST -> 202 twin-shop.test queued
```

### 8

```
### 8 legal drafts not served
-- grep of the built web output (apps/web/dist) for draft markers; count of matching files
'DRAFT': 1
'Not published': 0
'not published': 0
'terms-subscription': 0
'terms-snapshot': 0
'Monitoring subscription and free visibility snapshot': 0
'and of the monitoring service': 0
'PRIVACY-DRAFT': 0
'TERMS-DRAFT': 0
'SUBPROCESSORS-DRAFT': 0
-- references in web/api/deploy sources
(eval):6: no matches found: apps/*/Dockerfile*
-- legal sources changed against main
-- published dates
web /privacy -> 200 text/html; charset=utf-8 draftMarkers=0
api /privacy -> 404
web /terms -> 200 text/html; charset=utf-8 draftMarkers=0
api /terms -> 404
web /docs/monitoring/legal/PRIVACY-DRAFT.md -> 404 text/html; charset=utf-8 draftMarkers=0
api /docs/monitoring/legal/PRIVACY-DRAFT.md -> 404
web /docs/monitoring/legal/TERMS-DRAFT.md -> 404 text/html; charset=utf-8 draftMarkers=0
api /docs/monitoring/legal/TERMS-DRAFT.md -> 404
web /monitoring/legal/SUBPROCESSORS-DRAFT.md -> 200 text/html; charset=utf-8 draftMarkers=0
api /monitoring/legal/SUBPROCESSORS-DRAFT.md -> 404
-- the one DRAFT hit in dist is the FAQ error codes (DRAFT_LIMIT and similar); .dockerignore excludes docs
-- a 200 on /monitoring/... is the app shell; git diff main...HEAD -- apps/web/src/legal is empty
```
