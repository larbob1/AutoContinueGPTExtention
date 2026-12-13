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

- Issues #9–#12 remain open. #9 additionally requires an approved release identity, distribution plan and release-package upgrade validation.
- Full-document starter transition before observed acceptance remains unresolved; no blind resend.
- Permanent browser/storage stalls, unknown rejection signals, closed-root host exposure and retained closed-tab/legacy storage remain limitations. Do not claim 100% reliability.
- No release identity switch, merge to main, signing, or publication before owner approval and independent evidence.


## Independent QA cycle 2 evidence

Candidate `9cd931f23bead7bd8ad6633b5ba6eef55e91cbb2`, CachyOS Linux, Firefox 162.0, geckodriver 0.37.1, Selenium 4.55.0. Results below are reported by the independent local QA agent, not fresh execution by the development agent.

| Issue | Independently reported result | Remaining gate |
|---|---|---|
| [#9](../../issues/9) | Actual v9 source restricted to loopback; saved synthetic multiline preset via UI; in-place same-ID candidate replacement preserved ID, name and text through reload; zero sends in eight seconds | Approved final ID/version, release-package upgrade |
| [#10](../../issues/10) | Injected synchronous SecurityError reached recovery-failure classification; silent return did not; changed document cleared evidence | Actual service failure evidence; no automatic retry of ambiguous navigation |
| [#11](../../issues/11) | Generic alert: one click, zero posts in 12 seconds. Explicit composer-local non-delivery: two clicks, one post, then successful Stop | Actual service rejection semantics |
| [#12](../../issues/12) | Stock seed fixture timed out because session storage was unavailable to its content script; independently patched disposable background seed passed | Rerun exact committed fixture correction |

The committed fixture correction `d7356922ab37ad148c39d2281ad2134d509445ac` routes fixed synthetic seeds through a loopback-scoped background listener, confirms both writes by readback and fails immediately on an explicit error marker. Production code, permissions and manifest are unchanged. No fresh test execution is claimed for the committed correction.

### Next QA cycle (focused)

1. Record exact checkout SHA, rerun `python tests/firefox_upgrade_rehearsal.py` and update #12 with actual result. Do not close on source review alone.
2. Supply the complete cycle-2 regression and installation results, including failures and skipped cases; rerun on the new SHA where needed.
3. Prioritize one supervised live cycle on a permitted normal account, with a harmless prompt and immediate Stop after a confirmed continuation. If login, account availability, or permissions block it, report BLOCKED. Never bypass a usage hold, and do not continue on uncertain acceptance.
4. Record sanitized evidence in LIVE-VALIDATION.md or a GitHub issue comment, clearly separating live from loopback tests.

No live success has yet been established by the reports available in GitHub. A new issue is not required for a duplicate finding. Keep production changes frozen until new evidence identifies a specific defect.
