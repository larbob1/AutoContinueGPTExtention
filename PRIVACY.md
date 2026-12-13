# Privacy and data handling (development candidate)

Source-reviewed development candidate as of commit 2cb5af441be5eeada920c736783b4fdc167724f0. This document describes the current implementation, not a signed or published release. Review again if production code, permissions, or distribution requirements change.

## Data used

AutoContinue reads the visible ChatGPT conversation and composer on supported top-level pages to determine whether a response has completed, whether the next prompt can be submitted, and whether manual activity, attachments, or a service limit requires waiting.

- Firefox local extension storage holds user-configured starting and repeating prompts, named saved prompts, draft replacement preference, per-tab run state, operation checkpoints, and progress metadata. Checkpoints can contain conversation paths and message identifiers needed to reconcile an interrupted response. Conversation response text is not intentionally persisted.
- Firefox tab/session storage holds the extension's tab identity, active run leases, scheduling reservations, and watchdog metadata. The extension may retain local per-tab settings after the tab closes. A full browser restart requires explicit re-enabling.
- Browser console diagnostics report status categories, and some background diagnostics include a numeric browser tab ID. They are not intended to include prompt contents, response text, or account credentials.
- The extension inserts and submits user-configured prompts through ChatGPT's normal page controls. Submitted prompts are sent to ChatGPT by the website as part of normal use and are subject to the service's own data handling and account settings. The extension does not control that service's retention.

## Network and permissions

Inspection of the 14 production scripts found no direct network-request client, remote analytics endpoint, cookie-access API, or Firefox sync-storage use. The extension has no separate developer-operated server. This source inspection is not a runtime network capture and is not a blanket guarantee about the host website or browser.

The manifest limits host permissions and top-level content scripts to the two supported ChatGPT origins. It requests:

| Permission | Purpose |
|---|---|
| storage | Local settings, checkpoints, leases, and watchdog state |
| sessions | Stable tab identity across supported tab restoration |
| tabs | Identify supported tabs, dispatch internal health messages, handle tab closure |
| alarms | Schedule independent progress monitoring |

No credentials are requested by the extension. Do not put passwords, API keys, or other secrets into saved prompts.

## User controls and retention

Stop disables the current run and revokes its active lease. It does not erase saved prompts or remove data already submitted to ChatGPT. Saved prompt entries can be deleted through the panel. Local per-tab prompt records do not currently have a dedicated bulk-deletion control or automatic expiry. Removing the extension normally removes its extension storage, subject to Firefox's profile, uninstall, backup and development preferences. ChatGPT conversation deletion is managed separately through the service.

## Before distribution

Confirm the applicable Mozilla data collection and transmission declarations for the final build, including user-initiated prompt submissions through the host page. Do not interpret the absence of developer telemetry as an automatic determination of the correct declaration. Confirm the final privacy disclosure, extension identity, licensing and signing with the owner. This document does not establish compliance or replace Mozilla review.

## Fix-branch interface update (unvalidated)

The browser-owned toolbar Stop action adds no permissions or external transmission. It can ask the background bridge to disable the current supported tab when the content panel is unavailable. At that revision the panel used an open shadow root; see the later encapsulation update below. Rejecting synthetic click events reduces one class of unwanted actions but is not a complete security boundary. Do not store secrets in prompts. Full panel isolation remains a release concern.

## Local cleanup and panel preferences (fix branch, unvalidated)

The panel stores a global collapsed/expanded boolean in Firefox extension local storage, independently of prompt settings. The Clear chat settings control requires a stopped tab and explicit confirmation; it replaces that tab's stored prompt settings and clears its operation metadata while preserving named reusable prompts and other tab records. It does not erase ChatGPT conversations, legacy storage, closed-tab records, or historical profile backups. No automatic expiration or bulk deletion has been added.

## Panel encapsulation follow-up (fix branch, unvalidated)

The panel now uses a closed shadow root to reduce ordinary page-script access to internal controls and saved prompt fields. This is not origin-level isolation, a guarantee of confidentiality, or protection against all hostile host-page behavior. The website can still observe submitted prompts and may observe some user input. Full isolation in an extension-owned document remains a possible future improvement. Do not store credentials or secrets in prompts. No new permissions or external transmission were introduced by this change.
