# Release candidate checklist

This is an unsigned development candidate, not a published or approved add-on.

## Build
From main, run `python scripts/package_firefox.py`. The build creates a
deterministic archive and SHA-256 checksum in dist/. Only the unmodified production
manifest and its allowlisted scripts are packaged. CI publishes these as a temporary
development artifact after Node regression and package checks pass. Browser test
results are separate gates; a packaging artifact is not evidence of live compatibility.

## Before public release
Use [LIVE-VALIDATION.md](LIVE-VALIDATION.md) for the supervised acceptance record. The package CI gate now also temporarily installs and uninstalls the exact unsigned production candidate in disposable Firefox, checks its ID and checksum, and verifies no injection on the unrelated loopback origin.
- Freeze a candidate commit; require every reliability job and the strengthened
  endurance test to pass on the chosen candidate.
- Run the two-hour offline test and a supervised live Firefox validation.
  Production JavaScript, manifest, scripts, tests and endurance workflow changes
  trigger the 120-minute offline gate; manual dispatch can select 35 or 120 minutes. Respect
  usage limits and manual Stop, and do not infer a rejected submission from silence.
- Verify actual recovery evidence for failed sends and redirects, or explicitly
  document conservative holds. A completely frozen browser or storage backend
  cannot be guaranteed recoverable by an extension.
- Review [PRIVACY.md](PRIVACY.md), data flows, privacy disclosures and Mozilla data-collection consent
  requirements before signing. The manifest still has a development name, version
  and ID; determine whether to migrate the old extension's identity/settings.
- Owner approval of final extension ID, version, licensing and distribution method.
- Sign through Mozilla for normal persistent Firefox distribution; do not publish
  the unsigned artifact as an installable production release.
- Verify the signed package and install/upgrade path; tag and merge only the
  verified release, preserving the previous implementation in history.

Mozilla documentation:
- https://extensionworkshop.com/documentation/develop/firefox-builtin-data-consent/
- https://extensionworkshop.com/documentation/publish/signing-and-distribution-overview/
