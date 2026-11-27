# Multi-team Stage 1: database rollout

This stage adds the database and server authorization model. **It has not been applied to production.** Registration UI, team switching, and new dashboards are later stages.

## Model

- `teams` has one immutable team number and one designated leader. `profiles.team_id` assigns each account to exactly one team. The existing owner remains `role = 'admin'` (the Platform Admin role) and is the leader of Team **19682 Imagineers**. The other roles are `team_leader` and `scout`.
- `profiles` usernames are unique case-insensitively **within** a team. New non-Imagineers auth aliases are `username@TEAMNUMBER.dzscouting.local`; existing Imagineers aliases and sign-in continue to work. The signup trigger accepts `team_number`, `team_name`, and `username` in user metadata only to create a **new** team. Existing-team membership comes only from server-controlled `app_metadata.team_id`.
- Match observations, pit records, shared event imports, competition events, strategies, room objects, and presence carry `team_id`. Match/pit/import keys include it. A same-team parent foreign key prevents a strategy child or source link from pointing across teams. Existing rows and profiles are backfilled to Imagineers in place.
- RLS confines scouting, event, strategy, photo, and room data to the signed-in account's active team. The Platform Admin can list/manage all teams and profiles, but cannot read another team's scouting data. Team leaders can manage their own scouts; the Platform Admin can manage scouts across teams, suspend/rename teams, and transfer another team's leader. The owner cannot be demoted, suspended, deleted, or replaced as Imagineers' leader.
- Private robot photo paths already stored as `USER_ID/file` remain valid. New paths may use `TEAM_ID/USER_ID/file`. Storage policy derives and verifies the owner's team for both shapes.

## Before applying in Supabase

1. Take a database backup and export `auth.users`, `profiles`, `scout_entries`, `pit_entries`, `event_imports`, optional competition/strategy tables, and the private `robot-photos` bucket metadata.
2. Confirm `app_owner` holds the correct owner UUID and that this account is active with `role = 'admin'`. Check for auth accounts missing profiles and resolve them before migration.
3. Apply the prerequisite SQL files listed at the top of `multi-team-stage1.sql`. Do **not** rerun older broad-policy migrations after Stage 1; they would replace tenant RLS.
4. For the integrated Stage 5 release, follow `MULTI-TEAM-STAGE5-ROLLOUT.md`. The current client requires the Stage 1–4 schema and both Edge Functions, so keep writes paused until that complete release is ready.

Then apply `multi-team-stage1.sql` as one SQL Editor query. It is transactional and intentionally one-time. Continue with the integrated rollout instructions before resuming writes. Verify the owner, migrated row counts, and team IDs, then test current Imagineers sign-in, match/pit submit, import, event management, and scout account management. All existing accounts/data remain in Team 19682; do not move them by hand.

For a **disposable staging database only**, run `supabase/tests/multi-team-stage1.sql`. It seeds synthetic teams/users and rolls back. The local test is `npm run test:multi-team-stage1`; it uses an in-memory PostgreSQL engine and does not contact Supabase.

## Still needed after Stage 1

- Registration and team-aware sign-in UI, plus the authentication project's signup configuration. The new-team signup contract is documented above; no public registration form is shipped here.
- Team Leader and Platform Admin dashboards for managing teams and members, including a safe invitation/credential flow. The server function and RLS provide the underlying authorization but the current Admin screen is still owner-oriented.
- Team-aware local caches and offline outboxes on shared devices, team-specific photo upload paths, and team-filtered Realtime subscriptions. Database RLS is the data boundary; these client changes are necessary for a complete multi-team user experience.
- A staging rollout with real Supabase Auth, Storage and Realtime, followed by a planned production migration. No production migration or Edge Function deployment was performed by this work.
