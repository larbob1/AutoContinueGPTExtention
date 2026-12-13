# 0.2.1 offline multi-tab validation

2026-12-13. Exact user-confirmed baseline: cf5cd87d1457f53c0fe1ddc7b69138775eb94d6b.
XPI SHA-256: 25e7e6807f8ead251fcbd945986544cabbe1fb22f0ca246c2a614203cc07c7ec.
All five source blob hashes were checked against GitHub. No production changes.

Executed with Chromium 144.0.7559.96 (Debian), Playwright, three synthetic conversation pages and native HTML popup documents, simulated Firefox message/storage/session APIs. No real ChatGPT requests. Two contenteditable editors and one textarea.

- All three popup fields accepted keyboard input.
- Each page submitted its own starter followed by its own repeat prompts after the popup was closed.
- Reopening the first popup restored its saved tab settings.
- Stop on page 0 left pages 1 and 2 running.
- Explicit synthetic usage limit alerts stopped both remaining pages; no further sends during the observation window.
- Final submission counts 3, 4, 4; all eleven prompts correct. Three independent settings records.

The initial test harness had a global variable collision and an unavailable secure-origin UUID API. These were harness defects, corrected with a distinct fixture variable and pre-seeded fake session tokens. The tested XPI was never edited. The committed harness differs from the executed version in its portable XPI path and optional Chromium executable environment variable.

Run with installed Playwright and Chromium: python tests/multitab_fixture.py /path/to/0.2.1.xpi.

This is not Firefox installation, live service, 20-tab stress, or cross-tab serialization evidence. The current build has no browser-wide send scheduler. Automatic context-length recovery remains manual. Preserve this checkpoint rather than reintroduce mandatory runtime dependencies.
