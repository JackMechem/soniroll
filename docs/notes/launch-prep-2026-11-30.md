# Launch prep (2026-11-30)

Jack went to class and asked for bug fixes and getting everything ready for production so he can
share soniroll; not to merge to `main` until he's back. Everything below is on `preview`, one commit
per fix, version 0.10.19. The prod feedback inbox couldn't be read from here (the read was
refused), so this worked from the code and the running app.

## How it was checked

- `tsc` in web, core, convex, mobile and desktop; `pnpm lint`; mobile eslint; `pnpm build`.
- Headless Chromium crawls (scratchpad scripts, not in the repo): every route at 1440 and 390,
  signed out and signed in (a throwaway `.test` account on dev), recording console errors, page
  errors and horizontal overflow. Then every tool: open each setting chip (popover on screen,
  closes on Escape) and press Start/Play/Stop, at both widths, signed in and out. Then every route
  that reads a `?id=` with junk ids. Only the junk-id crawl found problems (below).
- Backend changes were tested on dev with `npx convex run … --identity '{"subject":"<userId>|x"}'`,
  which runs a public function as that user. Handy for two-account tests (sharing, follows)
  without a browser.
- All test accounts were deleted afterwards (which also exercised the account-deletion fix).

## What was fixed

- **Plain `Error`s show as "Server Error" on production.** Convex redacts every non-`ConvexError`
  message on a production deployment (dev sends the full text, so it never showed in testing). All
  ~280 `throw new Error(` in `packages/convex` became `ConvexError` (not `auth.ts`,
  `lib/resend.ts`, `previewSeed.ts`, `testAccounts.ts`). The client reads them with
  `errorMessage(e, fallback)` in `packages/core/errorMessage.ts` (the `data` string first, then the
  old "Uncaught Error: …" unwrap, then the fallback). The account security/delete pages show only
  `ConvexError` text (a wrong password is Convex Auth's error, not ours). Now a trap in PROJECT.md.
- **Mangled links crashed pages** ("This page couldn't load"): queries fed from a URL took
  `v.id()`, so a bad id failed validation. `chordCharts.getSongBars`, `recordings.get`,
  `communityTunes.get` and `lessons.student/notes/materials/session/sessions` now take strings and
  `normalizeId`. `/lessons/lesson` and `/files/view` with no id no longer spin forever.
- **Account deletion left chord charts and Practice Timer sessions** (the privacy page says
  everything goes). `chordCharts.purgeUser` deletes charts, folders and entries in scheduled
  batches; sessions and the new `sentEmails` rows go in `performDelete`.
- **Security pass** (a read-only agent read every public function; each finding was checked in
  the code before fixing):
  - Shed Notes: anyone could share a note of their own with you "to edit" (no accepting needed),
    write your file's or score's id in it, and open it, because `sharedInNote` let through any item
    whose owner could edit the note. Notes now keep `editorItems` (what an editor added
    themselves, recorded in `writeBody` on save/appendLine/addRecording); only those pass. Items
    editors added before this stop showing for other readers until re-added.
  - Upload limits: profile picture/banner (now an image of up to 10 MB that fits in storage),
    lesson files (`assertFits`), hand-ins (the student's storage), feedback screenshots (an image
    of up to 10 MB).
  - Confirmation codes: five wrong tries delete the code (`attempts` on `pendingConfirmations`;
    the mutation returns false instead of throwing so the count isn't rolled back); codes use
    `crypto.getRandomValues`.
  - Email relay: lesson invites and offered times are capped at 20 an hour / 50 a day per account
    (`emailQuota.ts`, `sentEmails` table).
  - Follow lists showed private accounts' names and pictures; they're now "Private profile".
  - `usage.track` (open to anyone) could make endless rows; 400 keys per kind per day.
  - Secret compares are constant-time (`lib/safeEqual.ts`).
- `robots.txt` and `sitemap.xml` (app/robots.ts, app/sitemap.ts), and security headers in
  `next.config.ts` (X-Frame-Options SAMEORIGIN, nosniff, Referrer-Policy).
- Small: a core `tsc` error (`Array.at` with an ES2021 lib), a SettingsBar lint warning.

## Left open

- **Storage ids aren't tied to the uploader.** `files.create`, `recordings.create`,
  `tuneSongs.set`, `profiles.setAvatar`, `lessons.addItem`, `submitWork` and `feedback.submit`
  accept any `_storage` id, so someone who learned another person's storage id could attach it and
  then delete it through their own row. Raw storage ids only reach clients in one place today
  (`submissionView`'s `fileId`, to the teacher, who can delete those files anyway), so the risk is
  low. A fix would record upload ids per user when the URL is handed out.
- Uploads that are never saved (get URL, POST, never call create) aren't counted or cleaned up; a
  scheduled sweep of unreferenced `_storage` files would close it.
- `syncedSettings.set` has no cap on how many keys an account stores; `communityTunes.create` and
  `upsertProfile.instruments` have no length caps.
- A debounced synced-settings write that fires after signing out throws "Not signed in" in the
  console (the edit can't be saved anyway).
- Nothing was heard (audio), nothing ran on a phone, and nothing was tried on prod.

## Before sharing (Jack)

Merge `preview` into `main` so Vercel's production build runs `convex deploy` (until then prod has
none of this). The schema adds `sentEmails`, `editorItems` on `shedNotes` and `attempts` on
`pendingConfirmations`, all optional/new, so the deploy needs no migration. Then the rest of the
launch checklist in `docs/guides/deploying.md` (Google consent screen, backups).
