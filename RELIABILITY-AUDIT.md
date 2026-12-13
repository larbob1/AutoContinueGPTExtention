# Reliability audit: release blockers

Status: source inspection and synthetic reproductions, not a live-site certification.

| ID | Severity | Evidence / failure mechanism | Required verification |
|---|---|---|---|
| R-01 | Critical | Firefox panel mounted but initialization failed. Default timer helpers invoked native Window timers with a plain object receiver, a credible browser-specific failure that Node tests did not model. Both defaults now use wrapper functions. | Real Firefox CI must pass; cause is provisional until browser evidence confirms it. |
| R-02 | Critical | In page-observer.js serviceAvailable is always false. Once core sets serviceHold, it cannot automatically clear under current observations. | Explicit evidence of restored service or deliberate user re-enable after the service is available; never infer clearance or bypass limits. |
| R-03 | High | submitRejected and navigationRejected are hardcoded false; core's positive-evidence recovery paths are therefore unreachable through the real adapter. | Scoped DOM evidence tests; never treat a missing response as proof of failed submission. |
| R-04 | High | After full-document starter navigation, in-memory blank-page evidence disappears; durable submission baseline currently requires previous user and assistant IDs. | Offline reload/navigation tests covering starter acceptance without guessing or duplicating submissions. |
| R-05 | High | content.js invalidates the adapter on trusted input; native contenteditable editing can generate trusted events. Resetting the adapter discards ownership and its guard revision restarts from zero. | Distinguish extension-owned synchronous edits from user activity; preserve submission evidence and test guard identity across resets. |
| R-06 | High | bridge/store serialized queues await underlying storage operations without a bounded reconciliation protocol. Content timeouts alone cannot release a permanently hung backend queue. | Fault-inject hung reads/writes, preserve ordering, and never resume mutations until uncertain writes are reconciled. |
| R-07 | High | progress-supervisor scan still awaits bridge/storage calls without bounds. Entirely frozen documents can be reported, but cannot be repaired by advisory wake alone. | Independent watchdog failure reporting; safe, user-authorized repair and no blind reload of active work. |
| R-08 | High | DOM detection depends on exact selectors and completion markers; unknown generation can stall by design. | Representative offline fixtures for loading, contenteditable, completion, blocked service, missing elements, user drafts and attachments. |
| R-09 | Medium | Scheduler requires a poll every 15 seconds; inactive tabs may be throttled beyond this interval. | Multi-tab Firefox test and measured fairness under throttling. |
| R-10 | High | Watchdog uses controller record cached before checkpoint transitions; health observations can use stale phase data. | Verify fresh health state and non-mutating observation behavior. |
| R-11 | High | Progress accounting accepts an assistant ID only on a specific checkpoint transition. It measures completed responses, not external work completion. | Verify real end-to-end counting, duplicate prevention and accurate incident reporting. |
| R-12 | High | Offline smoke fixture only patches bridge host validation, not supervisor URL selection or navigation origin. The test cannot validate those paths as written. | Extend loopback-only test harness, explicitly isolate test origins from production. |
| R-13 | Medium | Full Firefox restart intentionally revokes session leases; enabled automation does not resume without explicit re-enable. | Document behavior, validate settings restoration and manual stop persistence. |
| R-14 | High | Real Firefox smoke and endurance gates have not passed. | Successful offline smoke, expanded fault-injection suite, and measured long-run reliability. |

Priorities: R-01 first, then offline integration evidence for R-04/R-05/R-08; address service-hold visibility, uncertain writes and watchdog reporting before release. No release until the browser smoke gate passes. Do not bypass service limits or discard active generation to satisfy a timer.
