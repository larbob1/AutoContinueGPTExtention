# AutoContinue Firefox

Development candidate 0.2.0. The continuation engine follows the supplied Simple ChatGPT Loop 1.0.2 behavior rather than the previous checkpoint/scheduler architecture.

## Install
Build with `python scripts/package_firefox.py` or use the matching unsigned XPI. In Firefox open `about:debugging#/runtime/this-firefox`, choose Load Temporary Add-on, and select the XPI. Replace the previous same-ID temporary build and refresh the ChatGPT tab; avoid running two auto-continuation extensions together.

## Use
Enter an optional starting prompt and a required repeating prompt. Click Enable directly; saving settings is optional. In a new blank chat the starter is used first, otherwise the repeat prompt is used. The panel remains editable even while storage is unavailable. Changes made during a run apply on the next Enable. Saved prompts and per-tab settings remain supported under the existing extension identity and storage keys.

The tab-local loop waits for generation to finish, writes the prompt using native editing and input events, and clicks the site's Send control. If no recognized Send control exists, it can attempt Enter once; it never bypasses a disabled Send control or blindly repeats an uncertain click. It waits for generation or a new assistant reply, then two seconds of idle state. Stop prevents future submissions. Existing unsent drafts are protected unless explicit replacement is selected; attachments are protected. Actual usage limits stop automation. A generic service error waits for recovery. Only an explicit conversation-length limit in an ordinary chat can initiate one same-tab new-chat rollover, with no draft or active reply. A failed or uncertain send is not blindly retried.

Normal sends do not depend on any storage, history IDs, checkpoint, browser-wide reservation, or background authorization. Background code handles settings, presets, toolbar Stop and a short-lived one-time rollover handoff only. An ordinary reload or browser restart stops automation; saved prompts remain.

## Validation
Run `node --test tests/*.test.cjs` and `python scripts/package_firefox.py`. The offline Firefox smoke test (`python tests/firefox_smoke.py --editor contenteditable` or `--editor textarea`) exercises the exact content scripts with a local synthetic composer and deliberately unavailable settings transport. No live account is used. The supplied reference loop was reported working by the owner; this adaptation is a development candidate, not proof of live ChatGPT compatibility.

The prior architecture and its tests are preserved in Git history at ae3d33e36779811567ce2b0aa6c6ce3598b02665. The active repair branch removes that unused architecture and replaces its obsolete tests.
