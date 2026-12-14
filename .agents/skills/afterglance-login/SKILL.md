---
name: afterglance-login
description: Guide a user through one-time local YouTube sign-in for Afterglance, reuse the dedicated browser session for a counts-only Home check, or help them reauthenticate or sign out. Use only for explicitly requested personalized testing or setup. Ordinary fixture and public tests stay signed out.
---

# Afterglance local sign-in

Run from the Afterglance project root on a trusted Linux desktop or WSL with GUI support, using the same non-root OS account each time. Prefer a dedicated test Google account. The user must be able to see and control the sign-in window.

## With an AI assistant

Ask the assistant to “Use $afterglance-login to set up my local YouTube session and check Afterglance Home.”

The assistant runs the commands below. If the profile exists and the user requested verification, try the counts-only check first. For initial setup or reauthentication, launch the visible browser, hand control to the user and wait for them to close it. Don't automate sign-in, inspect the login page, or capture its screen, logs or DOM. Never request or handle passwords, codes, passkeys, recovery data or session exports. If no local GUI is available, have the user run the sign-in step on the test machine. Do not transfer a profile between machines.

## Manual steps

1. Use a trusted checkout and Node.js 22.16+ with npm. Review changes to the build, extension and browser scripts before granting access to a signed-in session. Prepare a fresh checkout once.

   ```sh
   npm ci
   npx playwright install --with-deps chromium --no-shell
   npm run build
   ```

2. Open the dedicated browser with extensions disabled.

   ```sh
   npm run login:personal
   ```

3. In YouTube, select **Sign in**. Check that Google asks for credentials on `https://accounts.google.com`. Complete authentication and any second factor yourself. Decline password saving and browser sync. Confirm that YouTube shows your avatar, then close **all windows of this dedicated browser**. The launcher waits for the browser to exit. Closing the window keeps the session available. Signing out ends it.

4. Reopen that profile headlessly and check Home.

   ```sh
   npm run verify:personal
   ```

   Expect an avatar confirmation and a matched count such as 6 of 6. Report only counts and status. The check compares visible watch links with recent saved items. Existing history can contribute matches. A missing feed is inconclusive. For a visible check use `npm run verify:personal -- --headed`.

Repeat step 4 on future runs. Rebuild after code changes. Google can expire the session or require another challenge at any time.

## Protect and retire the session

Chrome manages sign-in state in `~/.local/share/recsaver-browser` outside the project. Afterglance also stores local recommendation history in that profile. Treat the directory as sensitive. Mode 0700 limits other local users, but processes running as you may still access it. Never commit, upload, back up to shared storage or export its contents. Keep personalized runs out of CI and disable debug logging, tracing and screenshots. Use `npm run verify` for synthetic evidence and `npm run verify:live` for public tests.

- **Profile busy** — Close the test browser normally, then retry. Leave lock files intact.
- **Missing avatar or expired session** — Reopen with `npm run login:personal` and check the account manually. If Google refuses sign-in, stop and use signed-out tests. Keep browser security protections enabled.
- **Private profile check failed** — Check ownership and permissions on the dedicated directory. Avoid changes to a regular browser profile. Use a private local account with a real directory owned by that user and mode 0700.
- **Sign out** — Run `npm run login:personal`, choose the YouTube avatar, sign out and close the browser. Signing out leaves local recommendation history in the profile. If the device was lost, use Google Account security controls from another trusted device to revoke the session.
