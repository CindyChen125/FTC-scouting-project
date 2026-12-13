# FTC Scouting

A match scouting, pit scouting, and alliance selection app for FIRST Tech Challenge. The current forms are for BIOBUZZ. Older DECODE records are still viewable and exportable.

## At a competition

1. **Sign in before you lose signal.** Open the active event and confirm that the schedule is loaded. If needed, import or refresh it using its FTCScout event code.
2. **Scout a robot.** Pick a qualification match and a station to fill in the team number. The form saves a draft on the device, but only **Submit** adds the observation to Current Data. If a submission is pending, reconnect and check that it synced before clearing local data.
3. **Visit the pits.** Save one pit profile per team per event to record what the robot can do and which role it prefers.
4. **Compare teams.** Current Data has rankings, side-by-side comparisons, and a partner shortlist. Check the match counts before relying on a ranking. The Strategy Sandbox can draw and replay routes using the same event's scouting data.

Record a robot's own scoring actions separately from hive tips, which are counted for the whole alliance.

## Run locally

Use Node.js 20 to match the deployment workflow.

```sh
npm ci
npm run dev:h5
```

Open <http://localhost:10086>. The frontend uses Taro, React, and TypeScript; Supabase handles sign-in and shared data. Use a development Supabase project for writes. Never put a service-role key in the browser build.

| Command | What it does |
| --- | --- |
| `npm run test:multi-team-stage5` | Runs the main regression suite, including local database permission tests |
| `npm run build:h5` | Builds the web app |
| `npm run build:weapp` | Builds the WeChat Mini Program target; test it separately before relying on it |

## Maintainers

- [Database rollout and verification](supabase/MULTI-TEAM-STAGE5-ROLLOUT.md)
- [Strategy field geometry](src/strategy/GEOMETRY.md)
- [Localization messages](src/i18n/messages.json): translate display text, not stored values; keep placeholders in sync.
- [GitHub Pages deployment](.github/workflows/deploy.yml)

See the [development notes](docs/development.md) for the most common implementation gotchas.
