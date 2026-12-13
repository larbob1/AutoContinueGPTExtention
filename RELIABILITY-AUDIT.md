# Reliability audit: release blockers

Status: source inspection and synthetic reproductions, not a live-site certification.

| ID | Severity | Evidence / failure mechanism | Required verification |
|---|---|---|---|
| R-01 | Critical | Firefox panel mounted but initialization failed. Default timer helpers invoked native Window timers with a plain object receiver, a credible browser-specific failure that Node tests did not model. Both defaults now use wrapper functions. | Verified: run 49045213875 passed startup and reached settings submission; Selenium then failed on Boolean.click(). Full offline smoke subsequently passed in run 49045622139. |
| R-02 | Critical | In page-observer.js serviceAvailable is always false. Once core sets serviceHold, it cannot automatically clear under current observations. | Status now explicitly identifies the hold and explains user-controlled re-enable only once service is available. Automatic clearance remains intentionally unavailable without reliable positive evidence. |
| R-03 | High | submitRejected and navigationRejected are hardcoded false; core's positive-evidence recovery paths are therefore unreachable through the real adapter. | Scoped DOM evidence tests; never treat a missing response as proof of failed submission. |
| R-04 | High | After full-document starter navigation, in-memory blank-page evidence disappears; durable submission baseline currently requires previous user and assistant IDs. | Existing-conversation reload evidence is tested synthetically; a real Firefox scenario now reloads during the second accepted response, restores the same conversation and baseline IDs, and checks verified completion and resumed continuation (passed in run 49049829966). Live adapter now requires the immediately adjacent submitted user turn after both baseline IDs (or the first turn on a blank page), rejecting later identical prompts. Ten new attribution checks passed. Confirmed starter acceptance now persists the exact conversation and first user-message identity once observed, allowing a subsequent same-conversation reload to recover without text-only guessing. Fourteen synthetic checks pass. Added a dedicated Firefox job reloading after confirmed starter acceptance and before completion; it must preserve the first user ID, verify the response and continue without another starter submission. Starter reload passed in run 49050634666. A redirect before any acceptance is observed remains unresolved. |
| R-05 | High | content.js invalidates the adapter on trusted input; native contenteditable editing can generate trusted events. Resetting the adapter discards ownership and its guard revision restarts from zero. | Scoped synchronous native input suppression and unique adapter guard identities implemented; seven added checks pass. Manual invalidation now revokes draft ownership and stale guards while retaining only already-confirmed acceptance pinned to the original user turn and document. Eight new synthetic checks pass; run 49046361831 passed textarea Firefox smoke. Native contenteditable and protected-draft browser scenario passed in run 49046547437. |
| R-06 | High | bridge/store serialized queues await underlying storage operations without a bounded reconciliation protocol. Content timeouts alone cannot release a permanently hung backend queue. | Added immediate validated per-tab Stop admission latch and generation checks: pending Stop invalidates in-flight and queued action authorization and rejects new arm/checkpoint/action requests. Eight synthetic Stop checks passed. Duplicate command admission is bounded per tab/type, repeated Stop requests share one pending operation, and non-Stop commands expire before late mutations or authorizations. Seven new synthetic checks passed; full Firefox regression passed in run 49048593310. Tab-close events now synchronously revoke command admission before queued cleanup, invalidate in-flight authorization, and coalesce removal requests. Eight synthetic close checks passed. Active content initialization no longer requires optional preset-library reads; pending Stop is handled before optional initialization. Eight synthetic dependency-isolation checks passed. Local authoritative reads now have a 2.5-second deadline; a late read cannot resume a failed mutation. Eight synthetic checks passed, including retaining queue ownership for an unsettled write. Tab identity, session lease and scheduler lookups now share the bounded read-only deadline, with ten synthetic checks. Permanently unsettled writes and repeated browser API failures remain blockers. |
| R-07 | High | progress-supervisor scan still awaits bridge/storage calls without bounds. Entirely frozen documents can be reported, but cannot be repaired by advisory wake alone. | Bounded discovery and state lookup implemented; seven synthetic checks passed across R-07 and R-10. Monitor writes/removals now have bounded waits and per-key quarantine until settlement, with nine new synthetic checks. Watchdog initialization now preserves an already scheduled valid one-minute alarm across background restarts rather than replacing it; eight synthetic alarm lifecycle checks pass. Failed alarm registration now retries on confirmed state activity at most once per minute, with coalescing and quarantine of uncertain creations; ten new checks passed. Supervisor now validates authoritative progress, explicitly reports missing/invalid authority and reversed clocks, and rebuilds inconsistent secondary monitors from validated durable evidence without requesting a wake on that scan. 13 new synthetic checks passed. Fully frozen documents, background restarts during uncertain writes, and underlying authoritative storage queue stalls remain unresolved. |
| R-08 | High | DOM detection depends on exact selectors and completion markers; unknown generation can stall by design. | Native contenteditable and real typed-draft fixture coverage passed alongside textarea in run 49046547437. DOM observer now treats a visible Stop anywhere in the document as active generation and requires an identified nonempty assistant turn with a preceding user turn before using completion controls as idle evidence. Ten synthetic DOM checks pass. Real Firefox fault scenario passed in run 49049038163. Final DOM effect now rechecks document identity, loaded/known conversation, turn contents, completion/error/limit evidence, and Send readiness immediately before effects, including after focus. Fourteen synthetic checks passed; all six browser/component jobs passed in run 49049445643. |
| R-09 | Medium | Scheduler requires a poll every 15 seconds; inactive tabs may be throttled beyond this interval. | Added independent three-tab Firefox fixture with mixed editors, unattended observation windows, per-tab prompt isolation, and isolated Stop. Three-tab CI run 49046948608 passed all assertions; three-tab regression also passed in run 49050634666. Added eight-tab offline stress job with 240-second initial and 120-second post-Stop observation windows; verifies response-count advancement in addition to submissions. Eight-tab stress passed in run 49051091444. Added a twenty-tab offline stress gate with ten-minute initial and five-minute post-Stop observation windows, maintaining per-tab verified progress and isolation assertions. Twenty-tab run 49052358918 failed: all twenty tabs recorded zero submissions, with rejected actions approximately 103 seconds apart. Preparation expired after 60 seconds even for an exact owned ready draft waiting for its action window. Core now prioritizes fresh stable readiness of such a draft over expiry; 11 synthetic checks passed, browser retest pending. Fixture navigation is restricted by default and may also contribute. Integrated deterministic reproduction using the actual core, runtime and scheduler fails on the old core and passes all five assertions using production durable state with the correction; browser confirmation pending. Runtime now reports action type and sanitized guard failure category to distinguish rejected insertions, sends and navigation from expired windows. Nine new checks passed. Added ten integrated interrupted-preparation assertions covering manual interference, prolonged queue contention, service hold, Stop and fresh lease. Twenty-tab real Firefox gate passed in run 49053858473: 77 submissions, isolated Stop, and verified progress across all twenty tabs. Extended endurance remains outstanding. |
| R-10 | High | Watchdog uses controller record cached before checkpoint transitions; health observations can use stale phase data. | Controller now updates health checkpoint cache only after acknowledged matching-lease checkpoint writes. Synthetic verification passed. Health evaluation now uses a fresh post-request timestamp and rejects intervening clock reversal; equal-time verified sequence advancement matches durable store rules. Six new timing checks passed; live health behavior remains pending. |
| R-11 | High | Progress accounting accepts an assistant ID only on a specific checkpoint transition. It measures completed responses, not external work completion. | Added visible durable verified-response count and 30-minute overdue indication. Nine synthetic checks passed; both Firefox composer count assertions passed in run 49047505413. Independent supervisor reporting and external-work measurement remain distinct. |
| R-12 | High | Offline smoke fixture only patches bridge host validation, not supervisor URL selection or navigation origin. The test cannot validate those paths as written. | Added optional exact loopback navigation-origin substitution in the disposable fixture only. New Firefox test covers explicit synthetic conversation-end navigation and retained stopped settings after full-document navigation. Navigation job passed in run 49049222804; New real watchdog fixture uses an exact loopback filter and read-only synthetic monitor probe to verify actual one-minute alarms, progression and Stop cleanup. Initial watchdog browser run 49050126788 failed to observe monitor state despite 14 verified responses. Fixture used a port-bearing URL match pattern, which Firefox does not support (MDN Match patterns). Corrected the disposable query to a portless loopback pattern followed by an exact-origin filter. Added alarm-registration, tab-discovery and storage-read diagnostics; corrected watchdog passed in runs 49050499586 and 49050634666. Production supervisor uses portless patterns already. Full-document starter acceptance remains separate. |
| R-13 | Medium | Full Firefox restart intentionally revokes session leases; enabled automation does not resume without explicit re-enable. | New Firefox navigation test checks stopped settings and no reactivation after full-document navigation. Stopped-state navigation assertions passed in run 49049222804. Added a real Firefox restart gate with a disposable persistent profile, restored tab and temporary addon reinstall; verifies settings retention, no silent rearm and successful explicit enable. Full restart gate passed in run 49054718838; crash recovery remains separate. |
| R-14 | High | First offline Firefox smoke passed (49045622139); live interface and endurance gates have not passed. | Added separate 35-minute real Firefox offline endurance workflow with one healthy background fixture and one deliberately unavailable composer; verifies recent healthy response completion, no false critical incident, and independent 30-minute incident plus overdue indicator for the blocked fixture. CI pending; live compatibility and external-work measurement remain outstanding. |

Priorities: R-01 first, then offline integration evidence for R-04/R-05/R-08; address service-hold visibility, uncertain writes and watchdog reporting before release. No release until the browser smoke gate passes. Do not bypass service limits or discard active generation to satisfy a timer.

### CI infrastructure incident
Run 49051480813 contenteditable smoke failed before addon installation with a Marionette NEW_SESSION decode error. A bounded, startup-only retry and separate diagnostic logs are now implemented for this specific error in the smoke harness. This is not a production extension change, nor a fix for frozen Firefox sessions. Retest required.


### Optional preset write isolation
The optional preset library now has a separate serialized storage and bridge lane. Sender and identity admission, freshness, closed-tab admission and revision checks remain in force. 12 integrated assertions passed, including unrelated checkpoint and Stop during a pending preset write. This is not isolation from a globally blocked storage backend or an authoritative run mutation.


### Authoritative storage lane separation (first stage)
Local store transactions are now ordered per tab record, with independent preset library access. 12 new assertions passed. Global bridge admission/dispatch is unchanged in this stage, so end-to-end isolation and globally stalled backend recovery remain unresolved.


### Authoritative bridge lane separation (second stage)
Per-browser-tab command and close-cleanup lanes now complement per-record store lanes. Shared identity admission and global action reservation remain serialized. 14 integrated assertions passed, including unrelated authorization and durable Stop during a pending authoritative write. Full browser validation of this change remains pending. The earlier 35-minute endurance run 49055968167 passed, with 150 verified healthy responses and correct zero-progress incident detection in the blocked fixture.


### Stop versus optional scheduler cleanup
Confirmed durable revocation is no longer delayed by optional scheduler cancellation. Pending cancellations are coalesced per identity and the existing scheduler serialization remains authoritative. 10 integrated checks passed. A stalled in-flight acquisition and globally stalled scheduler remain unresolved.


### Pending scheduler acquisition isolation
The per-tab command lane is released while the shared scheduler owns a pending reservation mutation. Same-tab durable Stop and close can proceed; late reservation results are revalidated against current authority before being returned. 12 integrated checks passed. The shared scheduler is not force-unlocked and global scheduler mutation failure remains a blocker to further submissions.


### Identity write isolation
Identity admission now uses a synchronous check-and-claim before asynchronous per-tab persistence, preserving duplicate exclusion without a global identity write lock. 10 integrated assertions passed; real browser validation is pending. Globally blocked browser APIs and background loss during uncertain writes remain open risks.


### Startup recovery regression (run 49060523726)
Startup diagnostics failed after identity isolation because an unsuccessful write left a reserved claim that a retry could reject. The fix retains and reuses the original per-tab pending identity, including uncertain acknowledgements, with duplicate exclusion preserved. The mock now retains the successfully written identity without changing assertions. 18 new assertions and all seven existing startup diagnostic assertions passed in targeted execution. Full CI pending.


### Unexpected Firefox process exit gate
Added an independent abrupt-crash variant of the disposable profile restart harness, restricted to the verified test process via Linux pidfd, with exact restored-tab, saved-prompt, no-silent-rearm and explicit recovery assertions. No production changes. CI result pending; this is not automatic resumption after a full browser process crash.


### Accepted starter pin integrity
Prevented removal or replacement of an accepted starter identity while the response phase is ongoing. 11 new assertions passed and the original accepted-starter reload regression remains intact. This does not solve unobserved starter acceptance before navigation.


### Crash gate and continuous-gap endurance
Abrupt crash recovery passed independently in runs 49062239711 and 49062369469. Added fixture-only completion timestamp accounting, five-minute maximum gap assertions including start and end, and optional 120-minute offline endurance. New gate execution pending. The earlier 35-minute success does not retroactively establish the stronger gap assertion. No live service used.


### Confirmed alarm integrity
Periodic activity-triggered revalidation now detects a subsequently missing or malformed alarm without replacing a valid one. 10 new assertions passed. No independent repair is possible if the alarm disappears and all browser activity ceases.


### Closed-tab monitor cleanup
The supervisor rejects stale discovery/health results for closed tabs and coalesces removal of their secondary monitor keys after pending writes settle. 11 integrated assertions passed; other tabs keep monitoring. A permanently pending write or lost background can still leave stale secondary metadata, but cannot authorize a run.


### Scheduler request expiry before mutation
Stopped, closed and expired requests are rejected before touching scheduler state when still queued or awaiting a read. 10 new assertions passed. Already-started mutations remain serialized until actual settlement; no force-unlock or early release is introduced.


### Avoiding unnecessary scheduler cancellation writes
Cancellation of absent or expired waiters is read-only, while actual removal remains serialized and durable. 11 new assertions passed. The cancellation fault fixture explicitly creates a waiter so it still exercises the intended write failure. Unsettled shared mutations remain unresolved.


### Candidate packaging gate
Added strict manifest and file allowlists, deterministic packaging, exact-content verification, checksum, and negative package tests. The unsigned development candidate is not release approval; Mozilla signing, data consent review, live tests and owner version/identity decisions remain outstanding.


### Exact candidate installation
Original deterministic package gate passed in run 49064127439. Added a real Firefox temporary install/uninstall test for the exact production archive, with unrelated-origin non-injection and checksum assertions. New test execution pending. This is not a live ChatGPT test or a signed production installation.


### Candidate privacy inventory
Source-reviewed all fourteen production scripts and documented local settings, identifiers, progress, permissions, normal host-page submission, and retention limitations. Exact production archive installation passed in run 49064275253. No runtime privacy certification or Mozilla declaration is inferred from source inspection.


### Overdue detection while a secondary monitor write is quarantined
Critical detection can now use bounded authoritative progress without competing secondary writes or advisory wakes. 10 new assertions passed. Repeated diagnostics are possible until the original mutation settles; inaccessible authoritative state remains a blocker.


### Release-length endurance execution
Changed the dedicated offline endurance workflow's push fallback from 35 to 120 minutes, preserving its existing narrow path filters and selectable manual durations. No production changes. The preceding enhanced 35-minute test and new 120-minute test require completed CI results before certification.
