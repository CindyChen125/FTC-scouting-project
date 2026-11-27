# Multi-team Stage 3: Team Leader dashboard

This stage is **local only**. No production migration or Edge Function was deployed.

Leaders can view and manage Scouts in their own team, including account status, match and pit contribution counts, display names, activation, secure password resets, and deletion. They can create and activate their own competition events. The Platform Admin sees only Team 19682 in this shared team dashboard; the platform-wide dashboard is not part of this stage.

Starter and reset passwords are generated on the server using cryptographic randomness, returned once to the leader, and never stored in the UI after dismissal. `multi-team-stage3.sql` makes new and reset accounts replace that password before RLS grants scouting access. The password change endpoint checks the current password and rate limits attempts. Existing Team 19682 passwords and data are unchanged. Leaders cannot move accounts, promote Scouts, manage another team's members, or activate another team's events; the Stage 1 RLS, triggers, event RPCs, and `admin-users` server checks enforce this.

## Rollout later

Apply and verify Stages 1 and 2 first. In staging, apply `multi-team-stage3.sql`, deploy the updated `admin-users` function, then deploy the updated client. Test a real Scout creation and first login, required password change, reset, deactivation/reactivation, deletion, contribution counts, event management, and cross-team denial. The local gate is `npm run test:multi-team-stage3`; it exercises the Edge Function with mocks and the SQL policies in an in-memory PostgreSQL engine. Hosted Supabase Auth behavior still needs staging verification.
