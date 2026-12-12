ChatGPT Auto Continue 9.0.0

Firefox is the primary supported browser. Chromium is a secondary compatibility package for other users.

A simple per-tab continuation tool. Four controller stages: wait for a
finished assistant response, prepare the prompt, verify submission, and
recover by starting a new chat. Recoverable failures do not disable a run.

INSTALL
Firefox 128+: extract the Firefox release, open
about:debugging#/runtime/this-firefox, click Load Temporary Add-on, and
choose manifest.json. Temporary extensions disappear when Firefox exits.
Chromium browsers: extract the Chromium release, enable Developer mode
on the extensions page, and select Load unpacked. These are development
packages, not signed store releases. Grant access only to the ChatGPT sites.
Refresh existing ChatGPT tabs after loading the extension.

USE
1. Open the panel's New chat settings and enter a starting prompt.
2. Save a reusable preset if desired, then Save to this tab.
3. Enable Auto Continue. In a blank chat, it sends the starter first.
   In an existing chat, it sends "great lets continue" after responses.
4. Stop explicitly with the panel or toolbar popup. Settings are locked
   while enabled. Configure timings in seconds.

RECOVERY
A clearly failed Send with the identical unsent draft and no evidence of
submission receives one retry. A second clear failure triggers recovery.
An uncertain submission is never blindly duplicated: the inactivity
watchdog starts a fresh chat when safe. Failed new-chat attempts repeat
at the configured recovery interval. Defaults: inactivity and recovery
retry 20 minutes, response settling 20 seconds, new-chat settling 15
seconds, before-Send delay 10 seconds. All timing controls remain available.

A new chat receives the saved starter, not previous conversation history.
Unknown drafts and attachments are preserved. Explicit service usage/rate
limits suspend sending and navigation; automation waits for availability
and a cooldown. It does not reset or bypass service limits.

The browser keeps a per-tab enabled record and a minimal controller
checkpoint. Saved preset library keys and tab-specific prompt/timing keys
are unchanged. Closing a tab or browser, disabling the extension, loss of
site access, or browser session storage reset prevents continued operation.
After installing/updating, verify the preset assignment and Enable once.
Important prompts should also be backed up separately.

TESTING
Run node tests/timing.test.cjs, node tests/engine.test.cjs,
node tests/panel.test.cjs, and node tests/lifecycle.test.cjs.
Build with python3 scripts/package.py.
The release workflow additionally loads the actual packaged Chromium
extension with Playwright and the packaged Firefox add-on with Selenium.
Both use a controlled offline ChatGPT-like page. Firefox integration is
mandatory for publication; Chromium coverage is secondary and non-blocking. These tests verify browser integration, not compatibility
with every live ChatGPT UI change. Live ChatGPT testing in Firefox
remains required. No infinite-operation guarantee is possible if the browser
or service is unavailable.
