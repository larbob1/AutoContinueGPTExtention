# 0.2.2 recovery candidate validation

2026-12-13. The six packaged files match the exact delivered unsigned XPI.
SHA-256: cd58e3666fb0a4a9378c6bb7c577a274ed2a4cb41c93e063e6e688e019fb0301.
The owner-confirmed 0.2.1 remains on fix/qa-blockers at ebb347d753369da4b106ce96fbcde016fc74798b.

Repeated checks on the unpacked XPI:
- ZIP integrity, source-file hashes and JavaScript syntax checks passed.
- Twelve simulated loop cases passed: successful rollover and continuation, ordinary reload off, option off, usage priority, draft protection, attachment protection, active generation protection, ambiguous limit, scoped route rejection, Stop while handoff pending, late usage limit, and temporary chat preservation.
- Chromium keyboard input in all three popup fields and the recovery checkbox passed, with simulated Firefox messaging.
- Fifteen additional background handoff checks passed: same-tab token and wrong-tab denial, concurrent one-time consumption, expiration, clock reversal, wrong origin, wrong destination, temporary mode, unsupported routes and queries, malformed settings, subframes, stale cancellation, matching cancellation, tab removal, failed persistence, and failed removal.

Run the new test with node tests/recovery-handoff.test.cjs.

Firefox installation and actual navigation on ChatGPT are not verified. The environment has Chromium but no Firefox. Browser navigation in the local fixture was blocked; cross-document behavior was simulated. No new production changes were made during this validation. No cross-tab send coordination or 20-tab live validation is claimed. Recovery is opt-in and only for explicit conversation-length limits. Account usage limits stop automation. Do not merge to main or replace the known-good branch until the owner verifies the candidate.
