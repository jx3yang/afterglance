# Deployment and recovery

## Versioning

Always bump the extension version after a significant change. Do this before packaging, updating the Desktop build or reporting completion. Use a patch increment for fixes, a minor increment for new features and a major increment for breaking changes. Documentation-only edits need no bump.

1. Update `package.json`, the top-level and root package versions in `package-lock.json`, `public/manifest.json` and the current version in `README.md` together. Keep historical benchmark labels unchanged.
2. Run `npm run docs`, `npm run docs:check`, `npm test` and `npm run package`. The build checks that the source versions match.
3. Verify the new version in `dist/manifest.json`, the ZIP filename and its embedded manifest. When updating the Desktop copy, verify it against the same ZIP and remind the user to reload the extension.

## Build and review

1. Pin Node and npm versions, commit the lockfile and define scripts for lint, typecheck, unit, integration, browser, evaluation, build and package. These scripts are planned.
2. In CI install with npm ci, run checks, build dist, then test the exact production bundle in Chromium. Reject missing assets, unapproved hosts, remote executable code, secrets and version mismatches.
3. Start with storage and the YouTube content script match. Test route detection before retaining webNavigation. Justify every permission in review. Check bundled model redistribution rights, notices, extension CSP and store requirements before submission.
4. Run `npm run package` to zip the contents of dist with manifest.json at the archive root. Older Afterglance ZIPs in the project root are removed after the new archive is written. Store any rollback copies separately. Save checksum, source commit, model hash, benchmark report and release notes. Keep publishing credentials out of the extension and gate publication on human approval.

## Optional model distribution

After exporting the reviewed checkpoints, run `npm run model:pack` for SmolLM2 and `npm run model:tiny` for TinyBERT. The packer verifies the pinned tokenizer size, total size and SHA-256. Each file in `artifacts/models/` contains tokenizer JSON followed by the exported ONNX graph. New weights require a fresh version and reviewed digest in the extension.

Run `npm run model:test` with the local pack present. This builds the extension and exercises the offline import, ranking, cancellation, preferences and removal in a disposable browser. The ZIP builder rejects model packs and raw ONNX or safetensors files. Runtime JavaScript and WebAssembly ship in the ZIP. The manifest allows local WebAssembly compilation and limits model connections to the pinned GitHub and Hugging Face paths and their download hosts.

For public distribution, review the model license and notices, then attach the verified pack, checksum and notices to a separate GitHub model release. Verify the release asset IDs in `src/search/smollm/storage.ts` and test the public downloads before distributing the extension. No build script publishes the pack or includes it in Git.

## Rollout

Use unpacked builds with synthetic profiles first. For upgrade tests preserve the same extension identity across old and new builds. A separate beta ID has independent storage. Verify migration against a seeded copy and rehearse interruption and recovery before publishing an update under the existing listing. Confirm listing ownership and access before choosing that route.

Prepare screenshots, privacy disclosure, retention and deletion instructions, optional thumbnail network behavior and permission explanations. Run a limited tester release, collect opt-in reports without video titles or queries, then expand distribution after reviewing capture failures, startup cost and data integrity. No server deployment is planned.

## Incident response

Pause distribution for confirmed data loss, unexpected outbound history traffic or repeated startup failure. Reproduce with fixtures. Ship a higher-version corrective build that understands the current schema. Disable semantic indexing in that build if necessary and rebuild derived vectors from retained records. Avoid restoring an old binary against migrated data. Verify the fix on fresh and upgraded profiles before resuming. Deleted local history has no cloud backup.
