# Deployment and recovery

## Build and review

1. Pin Node and npm versions, commit the lockfile and define scripts for lint, typecheck, unit, integration, browser, evaluation, build and package. These scripts are planned.
2. In CI install with npm ci, run checks, build dist, then test the exact production bundle in Chromium. Reject missing assets, unapproved hosts, remote executable code, secrets and version mismatches.
3. Start with storage and the YouTube content script match. Test route detection before retaining webNavigation. Justify every permission in review. Check bundled model redistribution rights, notices, extension CSP and store requirements before submission.
4. Run `npm run package` to zip the contents of dist with manifest.json at the archive root. Older Afterglance ZIPs in the project root are removed after the new archive is written. Store any rollback copies separately. Save checksum, source commit, model hash, benchmark report and release notes. Keep publishing credentials out of the extension and gate publication on human approval.

## Rollout

Use unpacked builds with synthetic profiles first. For upgrade tests preserve the same extension identity across old and new builds. A separate beta ID has independent storage. Verify migration against a seeded copy and rehearse interruption and recovery before publishing an update under the existing listing. Confirm listing ownership and access before choosing that route.

Prepare screenshots, privacy disclosure, retention and deletion instructions, optional thumbnail network behavior and permission explanations. Run a limited tester release, collect opt-in reports without video titles or queries, then expand distribution after reviewing capture failures, startup cost and data integrity. No server deployment is planned.

## Incident response

Pause distribution for confirmed data loss, unexpected outbound history traffic or repeated startup failure. Reproduce with fixtures. Ship a higher-version corrective build that understands the current schema. Disable semantic indexing in that build if necessary and rebuild derived vectors from retained records. Avoid restoring an old binary against migrated data. Verify the fix on fresh and upgraded profiles before resuming. Deleted local history has no cloud backup.
