# Consolidated QA handoff and upgrade gate

## Candidate and identity

- Development branch: `fix/qa-blockers`.
- Main baseline: `02b2a23eefb363e3d47a7b92fb69ff41fd8e3898`.
- Original v9 manifest: `571fd2910df0ea640e3e7072c9191f12559ddc73`, Firefox ID `auto-continue@local.example`, version `9.0.0`.
- Current manifest: separate development ID `auto-continue-rewrite@local.example`, version `0.1.0`.
- Suggested eventual in-place upgrade: original ID and version 10.0.0, subject to owner approval and signing/distribution review. The development manifest is not changed.
- Different extension IDs have different storage namespaces. The migration implementation does not transfer data across them. Do not uninstall the original extension or assume uninstall preserves its library. Back up named presets and tab-only custom prompts before any real upgrade.

## QA execution order

Freeze and record the exact checked-out branch SHA, OS, Firefox, geckodriver and Selenium versions. Keep test profiles disposable and separate from the owner's real profile. Report pass, fail or blocked with reproducible evidence. No test result is implied by this document.

1. Run syntax/package and offline regression checks from the frozen checkout: `node --test tests/*.test.cjs`, `python -m unittest discover -s tests -p 'test_*.py'`, `python scripts/package_firefox.py`. Inspect exact candidate installation using `python tests/firefox_candidate_install.py dist/autocontinue-dev.xpi`.
2. Run offline Firefox smoke, navigation, repeat-reload, fault and restart cases using the documented CLI flags; verify closed-root WebDriver access and real trusted UI clicks. Record fixture failures independently of production failures.
3. Run `python tests/firefox_upgrade_rehearsal.py` in a disposable profile. This seeds source-verified v9 storage and replaces the synthetic extension in place with a loopback-only candidate using the same original ID. Verify preset ID, exact multiline text, reload persistence and no automatic run. This is a storage rehearsal, not an actual legacy production upgrade. Follow with a separate disposable actual v9-to-candidate upgrade test before approving a real release.
4. Highest-value supervised live check: use one supported Firefox chat, harmless non-sensitive prompt, manually enable, observe one confirmed response/continuation, then Stop. Do not bypass usage limits or repeat uncertain sends. Verify auto panel, composer identity, trusted controls, and precise acceptance/settling diagnostics. Only extend testing after the first cycle is confirmed and permitted.
5. Independently reproduce original issues #10 and #11. Candidate evidence is scoped native synchronous rejection / explicit non-delivery respectively. The original generic synthetic alerts alone do not prove definitive failure. Record whether real site evidence supports the new classifier; do not infer rejection from silence.
6. Exercise storage isolation, panel remount, toolbar Stop, prompt clearing and preference persistence. Use synthetic cases for faults and endurance; do not deliberately exhaust live service limits.
7. File each distinct confirmed defect as a GitHub issue (or update an existing one) with SHA, environment, sanitized evidence, reproduction, expected/actual behavior and acceptance criteria. Do not mark a fix verified based on source review alone.

## Remaining gates

- All three existing issues remain open. #9 additionally requires a real same-ID upgrade and an approved distribution plan.
- Full-document starter transition before observed acceptance remains unresolved; no blind resend.
- Permanent browser/storage stalls, unknown rejection signals, closed-root host exposure and retained closed-tab/legacy storage remain limitations. Do not claim 100% reliability.
- No release identity switch, merge to main, signing, or publication before owner approval and independent evidence.
