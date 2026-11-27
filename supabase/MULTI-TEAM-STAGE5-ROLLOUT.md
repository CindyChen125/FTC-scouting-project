# Multi-team integrated rollout (Stages 1–5)

No production migration or deployment was performed by this work. These SQL files are one-time scripts, not a repeatable `db push` chain. Inspect the target database and skip files already fully applied; stop if any file is partially applied or has local customizations. Never rerun an older broad RLS policy script after Stage 1.

## Backup and preflight

1. Rehearse this entire sequence on a disposable copy of production, including Auth users and private robot photos. Test real verification emails and the existing Imagineers login there.
2. Schedule a short write freeze. Capture a restorable Supabase Database Backup or a Point-in-Time Recovery restore point before changing anything. Make separate logical exports of `public`, `auth` (including users and password hashes), and `storage` metadata. Back up actual private `robot-photos` objects separately; a database backup includes their metadata, not their bytes.
3. Record current client and Edge Function releases and Auth settings. Check that `public.app_owner` has exactly the existing owner's UUID, that their `profiles` row is active with role `admin`, that every `auth.users` row has a profile, and that no unexpected broad Storage policies exist. Verify the existing row counts for `profiles`, `scout_entries`, `pit_entries`, `event_imports`, and any strategy/event tables.

## SQL order

Run each applicable file separately in the Supabase SQL Editor, in this order. The local PostgreSQL integration harness applies and tests this exact order. Do not run test fixture files in production.

1. `schema.sql`
2. `auth-schema.sql`
3. `pit-schema.sql`
4. `scout-observation-key-migration.sql`
5. `owner-admin-migration.sql`
6. `batch-upgrade.sql`
7. `event-management.sql`
8. `strategy-scenarios.sql`
9. `strategy-collaboration.sql`
10. `scout-match-correction-migration.sql`
11. `multi-team-stage1.sql`
12. `multi-team-stage2.sql`
13. `multi-team-stage3.sql`
14. `multi-team-stage4.sql`
15. `multi-team-scout-creation-fix.sql` (required before redeploying `admin-users`)

The first ten files are prerequisites only if they are not already fully present. Stage 1 backfills every existing account and data row into Team 19682; Stages 2–4 depend on the preceding stage. Each stage script uses a transaction. A failed stage should be investigated before proceeding; do not work around it by rerunning older policies.

## Services, client, verification

1. After the SQL succeeds, deploy `admin-users` with JWT verification **on**, and `team-auth` with its configured `verify_jwt = false`. Confirm the function configuration and project secrets. Keep `ENABLE_PUBLIC_TEAM_REGISTRATION` unset or `false`.
2. Keep public Auth signup disabled. Platform Admin creates teams and leaders with usernames and temporary passwords; these accounts have no email verification step. Preserve the app's site and redirect URLs.
3. Publish the Stage 5 client only after SQL, functions, and Auth settings are ready. Resume writes after smoke tests pass.
4. Compare pre/post counts and confirm every pre-existing `profiles`, `scout_entries`, `pit_entries`, `event_imports`, competition event, strategy, and photo owner maps to Team 19682. Test the existing owner's Platform Admin and Imagineers leader access without changing their password. Test two admin-created teams with the same Scout username, duplicate team number, Scout creation/reset/deactivation, leader transfer, team suspension, and cross-team denial for scouting, rankings, exports, events, strategy, photos, and offline queues. Check that the Platform Admin cannot read another team's scouting rows.

## Rollback

If a stage fails before its `COMMIT`, stop: that stage transaction rolls back. If any migration committed and the release must be undone, stop writes, restore the **whole database** (including Auth) to the saved pre-migration recovery point or backup, then restore the previous client, Edge Functions, and Auth settings. Restore private photo objects separately if needed. This replaces database writes made after the recovery point, so preserve/export any such writes first. There is no safe reverse SQL script for these schema and RLS changes. Recheck the owner account and row counts before reopening writes.
