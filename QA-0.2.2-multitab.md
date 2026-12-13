# 0.2.2 multi-tab regression

2026-12-13. Exact delivered XPI SHA-256:
`cd58e3666fb0a4a9378c6bb7c577a274ed2a4cb41c93e063e6e688e019fb0301`.

Executed tests/multitab_recovery_fixture.py against the XPI's unchanged popup and loop scripts using Chromium, Playwright, real keyboard input, and simulated Firefox message/storage APIs. Three synthetic conversations used two contenteditable editors and one textarea. Recovery enabled in tabs 0 and 2, disabled in tab 1. The simulated recovery worker rejected every potential request.

Results:
- Three independent conversations sent their own starter and repeats with all popups closed.
- Reopened tab 0's popup restored its settings and enabled recovery checkbox.
- Stop on tab 0 left tabs 1 and 2 running.
- Simultaneous synthetic usage-limit and conversation-length alerts stopped tabs 1 and 2; no recovery requests or further sends.
- All eleven submissions matched their tab's prompts; counts 3, 4, 4.
- Three separate saved settings records; zero calls to the recovery worker.
- XPI archive integrity and six packaged source hashes unchanged.

Run: python tests/multitab_recovery_fixture.py /path/to/autocontinue-0.2.2-recovery-candidate.xpi

This is offline evidence, not actual Firefox installation, live navigation, real ChatGPT behavior, or browser-wide send serialization evidence. The confirmed 0.2.1 branch is not changed.
