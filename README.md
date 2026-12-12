# AutoContinue: Firefox-only rewrite

This branch is a clean development foundation, not an installable release. The previous implementation is retained on main and in Git history.

## Contract
- Desktop Firefox only; no Chromium or mobile compatibility layers.
- Named reusable starting prompts and a customizable repeating prompt.
- Blank chats send the starting prompt; existing chats continue after a verified finished response.
- Persist user configuration, enabled state and a per-tab operation checkpoint. No automatic re-enable after an explicit stop.
- Use a single controller per tab. The browser adapter must persist each operation before acting, verify delivery against the visible conversation, and recheck the current enable lease immediately before side effects.
- Recovery: 20-minute response deadline; context-full rollover; one retry for a definitively failed send; uncertain submissions are never blindly resent. Failed new-chat recovery retries after 20 minutes.
- Usage limits are not conversation limits. Hold until confirmed service availability, then cooldown. Never use new chats to bypass service limits.
- Preserve user drafts unless replacement is explicitly enabled. Never remove attachments automatically.
- Prefer DOM observation over rapid polling; use a low-frequency alarm to check controller health. Report failures and waiting reasons without logging prompts.
- Browser restart, tab restoration, suspended tabs, site changes, and manual stops require integration tests.

## Current implementation
core.js is a pure decision function. Its observations (including accepted, definiteSendFailure, responseComplete and pageId) are adapter contracts, not implemented live DOM detectors. Actions are intentions only. The adapter must supply reliable evidence, atomically checkpoint operations, and handle navigation and failure; it must not infer acceptance merely from an empty composer. New chat confirmation requires a fresh document or verified unique chat identity. Successful new-chat confirmation now takes precedence over the failed-navigation retry timer.

Run: node tests/core.test.cjs

## Release gate
No release until real Firefox tests cover send verification, repeated failures, reload/restart, intentional stop, chat rollover, usage-limit waiting, drafts, and long-running operation. No claims of guaranteed uptime.

## Panel design
The new on-page panel is 460px wide, responsive to narrow desktop windows, with a scrollable settings area and always-visible Enable/Stop controls. The dark palette is retained, with distinct primary, secondary, and destructive buttons. It includes saved prompt management, separate starting and repeating prompt fields, explicit draft replacement, recovery information, and diagnostics. The panel is a standalone component with an injected onAction handler and setState updates; it does not yet connect to browser storage or the core engine. Run node tests/panel.test.cjs for validation and button-state contracts; visual and interaction testing in real Firefox is still required.

### Expanded starting-prompt editor
A small icon opens a responsive editor dialog up to 1000px wide and 780px tall. The original textarea is moved rather than copied, preserving unsaved text and input handlers. Done, Close, and Escape return it to the main panel; saving remains explicit. Editing is disabled while automation is active, and the editor closes if settings become locked. Browser focus behavior and dialog sizing still require real Firefox testing.

## Reliability-first timing policy
The controller now separates prompt insertion from submission. It requires 2 seconds of continuously observed readiness (same page and turn), then verifies the exact owned draft and enabled send control for 1 second. A browser observation gap over 5 seconds invalidates readiness; a delayed timer cannot prove the page is stable. Insertion retry: 5 seconds; preparation deadline: 60 seconds. A definitively failed send with the exact owned unsent draft, no new turn, and the same page/composer identity must remain verified for 5 seconds before one retry. Uncertain submissions are never repeated. The 20-minute operation and failed-recovery deadlines remain, along with a 60-second service-availability cooldown. These timings are conservative defaults, not measured optimums. The browser adapter must observe actual DOM identity and exact prompt contents, checkpoint before side effects, and revalidate immediately before execution. Browser-wide send scheduling, live DOM integration, Firefox storage wiring, watchdog and Firefox stress tests remain unimplemented. No claims of measured improvement.

## Durable settings and run leases
store.js provides a serialized storage service with injected async get/set, clock and unique ID generator. It stores named presets, per-session settings, enable leases, revisions and allowlisted checkpoints. Stale checkpoints and competing writes are rejected; an explicit stop revokes the lease and clears the checkpoint. Storage failures are surfaced instead of falsely reporting success. The browser adapter must use one background store instance, a stable restored-tab identity (never assume raw numeric tab IDs survive restarts), and immediately stop local execution on a stop request even if persisting the stop fails. Authorize is a last check, not an atomic lock across a browser side effect: local stop generation and DOM evidence must also be checked synchronously immediately before acting. Store recovery tests use an in-memory mock; actual Firefox storage, restored-tab identity, UI wiring, and restart tests remain pending. Run node tests/store.test.cjs.

## Guarded runtime
runtime.js connects injected controller, store and synchronous adapter interfaces. It coalesces overlapping ticks, checkpoints intent before acting, checks the lease and rechecks current observations. A changed observation or >5-second gap prevents action. A definitely unapplied operation rolls back; an ambiguous effect retains its durable intent. Stop immediately latches locally, retries failed persistence after 5 seconds, and requires explicit rearm. Tests use mocked dependencies; the actual Firefox adapter, cross-tab coordination, storage wiring, and browser tests are still pending. A persisted stop failure followed by browser termination remains a risk until browser integration supplies a durable stop safeguard. Run node tests/runtime.test.cjs.

## Firefox state bridge
firefox-bridge.js connects the store to Firefox sessions.getTabValue/setTabValue and storage.session. It restricts messages to top-level supported site tabs, serializes requests, isolates duplicate tab identities when claimed by another live tab or when an existing session lease belongs to another tab, and requires a matching browser-session lease before permitting automation. A stop revokes the live token before persisting the durable stop; closed claimed tabs are revoked. Intentional safety tradeoff: after a full browser restart, settings remain saved but automation requires explicit re-enable. Reloads and background event-page restarts retain the current session lease. This prevents a failed durable stop from silently resuming after browser shutdown. Duplicate/restored identity edge cases and event ordering need real Firefox verification, and a storage failure affecting both writes during a background restart remains a risk within the same browser session. The background listener and content-side transport are not yet wired. Run node tests/firefox-bridge.test.cjs.
