# Live Firefox validation record

Do not record account identifiers, cookies, authentication tokens, private prompts,
conversation URLs, or response contents in this record. Use non-sensitive test
prompts and record only timing, counts, status categories and candidate identity.

This is a supervised test on a normal, permitted account session. Respect all
service limits, user input, and intentional Stop. No forced retries during
generation or ambiguous submission, and no use of new conversations to evade limits.

## Before enabling

- Record candidate Git commit, XPI SHA-256, desktop Firefox version, OS and date.
- Use an isolated test profile and temporarily install the unsigned development
  candidate using Firefox's standard about:debugging interface. No signing bypass.
- Confirm the extension starts disabled; save non-sensitive starter and repeat
  prompts; confirm they persist after a reload. Confirm the panel is visible.
- Check an unrelated site: no panel and no page modifications.

## Supervised scenarios

| Case | Pass criterion |
|---|---|
| Blank conversation | Starter appears exactly once; verified count increments only after its response completes |
| Existing completed chat | Repeat appears once per completed response, without a duplicate starter |
| Active response | No additional submission while generating or while the generation state is unknown |
| Draft and attachment | Existing unowned draft remains intact unless replacement is explicitly selected; no action with attachments |
| Manual Stop | No subsequent extension-initiated submission; disabled state survives reload |
| Same-tab reload | Previously accepted response is recognized when sufficient identity evidence remains; no duplicate send |
| Context limit | Only genuine context exhaustion permits normal rollover, and only when generation is confirmed idle |
| Service limit | Hold without retries, rollover, or attempts to bypass restrictions; resume only once genuine availability is confirmed and user explicitly re-enables |
| Failed send / redirect | Record only observable, scoped evidence; ambiguous cases must remain conservative and must not duplicate a submission |
| Multiple tabs | Prompts stay isolated; stopping one tab does not stop the others |
| Browser restart | Prompts retained; no silent rearm; explicit enable works |

Do not deliberately trigger service limits or fabricate live failure banners. Mark
cases that cannot be safely observed as NOT RUN, not PASS.

## Endurance and evidence

Start with a short supervised run. If normal permitted service availability and
the owner's preferences allow a longer run, record start/end, verified counts,
largest observed interval between completed responses, any 30-minute gap, and
whether user intervention or service holds occurred. Stop at a service limit or
unexpected behavior. A response count does not establish external project work;
if actual work completion is required, independently verify outputs against a
specific task. Record any gap over 30 minutes as a failed continuity objective
or an external availability interruption, never as uninterrupted success.

## Result

Candidate:
Firefox / OS:
Test date:
Cases passed / failed / not run:
Longest observed gap:
Observed failures and non-sensitive status:
External task verification (if applicable):
Owner approval:
