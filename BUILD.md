# Rebuilding the candidate

From the candidate source checkout, run:

    python scripts/package_firefox.py
    node tests/recovery-handoff.test.cjs
    node tests/recovery-loop.test.cjs

The output is dist/autocontinue-dev.xpi and a SHA-256 sidecar. It is an unsigned development build. ZIP entries use fixed timestamps, permissions, ordering, and no compression. This removes build-time timestamp and compressor-version differences.

Local validation on 2026-12-13:
- Two consecutive builds byte-identical.
- All six packaged entries match the delivered 0.2.2 XPI byte for byte.
- Rebuilt archive SHA-256: dca711e8d10c3670c894bf78bc2f2a6409c083d182f44b9423f616dc903b031c.
- 12 simulated loop checks and 15 handoff checks passed again.
- Original compressed XPI has a different archive hash because its ZIP metadata and compression differ, not because the extension code changed.

The candidate-only workflow builds the unsigned package and runs offline checks, including a Chromium synthetic-page fixture using simulated Firefox APIs. It never connects to a real ChatGPT account. For local Chromium fixture runs, install Playwright and its Chromium browser or set CHROMIUM to an installed Chromium executable.

No new runtime functionality or live Firefox validation is claimed. Keep 0.2.1 as the owner-confirmed backup.
