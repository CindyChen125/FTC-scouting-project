# Multi-team Stage 2: authentication rollout

This stage is **local only**. No production migration, Edge Function deployment, or Auth setting was changed.

## What is built

- The signed-out screen offers **Register Your Team** and team-number/username/password sign-in. Registration collects a real email and asks the leader to verify it. The existing Team 19682 aliases and passwords are unchanged.
- `team-auth` handles registration and login on the server. It rate limits requests in PostgreSQL, resolves usernames within a team, and returns a session only for an active member of an active team with a valid password. Errors never reveal an account's email.
- `multi-team-stage2.sql` requires a short-lived, one-use server ticket for every new-team Auth signup. The Auth trigger matches the ticket to the team number, name, username, and real email, then creates exactly one Team Leader. Direct signup metadata cannot assign a Scout or Platform Admin role. Existing-team Scouts still require the trusted `admin-users` path.

## Required staging and later production sequence

1. Apply and verify Stage 1 first. Keep the existing client deployed until the new auth endpoint works. Back up the database and Auth users.
2. Keep public email signup disabled while applying `multi-team-stage2.sql`, then deploy `team-auth` with `verify_jwt = false` from `config.toml`. This is a public endpoint by design; its database ticket and rate limits enforce the registration boundary. Keep `admin-users` JWT verification on.
3. Enable Supabase Auth email signup **with email confirmations required**. Configure a working SMTP sender, the app's Site URL and allowed confirmation redirect URLs. Supabase's built-in Auth email rate limits and CAPTCHA are recommended in addition to the endpoint limits. If email confirmation is disabled, signup would not meet this stage's verification requirement.
4. In disposable staging, run `supabase/tests/multi-team-stage2.sql`, test a real verification email and unverified login rejection, two teams with the same username, duplicate team numbers, rate limits, and the existing Team 19682 login. Then deploy the updated client.

`npm run test:multi-team-stage2` runs the local Edge Function and SQL checks. Local mocks cannot deliver email or prove Supabase's hosted Auth confirmation settings; the staging checks above remain necessary.

The Team Leader dashboard is added locally in Stage 3; its rollout is documented in `MULTI-TEAM-STAGE3.md`. The platform-wide dashboard and broader team-aware offline cache work remain separate.
