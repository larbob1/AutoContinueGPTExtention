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
core.js is a pure decision function. Its observations (including accepted, definiteSendFailure, responseComplete and pageId) are adapter contracts, not implemented live DOM detectors. Actions are intentions only. The adapter must supply reliable evidence, atomically checkpoint operations, and handle navigation and failure; it must not infer acceptance merely from an empty composer. New chat confirmation requires a fresh document or verified unique chat identity. Recovery cooldown currently applies before checking new chat confirmation; the adapter should wake on confirmed navigation and a later cycle should improve that behavior.

Run: node tests/core.test.cjs

## Release gate
No release until real Firefox tests cover send verification, repeated failures, reload/restart, intentional stop, chat rollover, usage-limit waiting, drafts, and long-running operation. No claims of guaranteed uptime.

## Panel design
The new on-page panel is 460px wide, responsive to narrow desktop windows, with a scrollable settings area and always-visible Enable/Stop controls. The dark palette is retained, with distinct primary, secondary, and destructive buttons. It includes saved prompt management, separate starting and repeating prompt fields, explicit draft replacement, recovery information, and diagnostics. The panel is a standalone component with an injected onAction handler and setState updates; it does not yet connect to browser storage or the core engine. Run node tests/panel.test.cjs for validation and button-state contracts; visual and interaction testing in real Firefox is still required.

### Expanded starting-prompt editor
A small icon opens a responsive editor dialog up to 1000px wide and 780px tall. The original textarea is moved rather than copied, preserving unsaved text and input handlers. Done, Close, and Escape return it to the main panel; saving remains explicit. Editing is disabled while automation is active, and the editor closes if settings become locked. Browser focus behavior and dialog sizing still require real Firefox testing.
