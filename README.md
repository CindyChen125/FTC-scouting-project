# FTC Scouting

A match scouting, pit scouting, and alliance selection app for FIRST Tech Challenge. The current forms are for BIOBUZZ. Older DECODE records are still viewable and exportable.

## At a competition

1. **Sign in before you lose signal.** Open **Event Data → Schedule** to load the roster and matches from FTCScout. If they are unavailable, you can enter match and team numbers manually.
2. **Scout a robot.** Enter the match and team numbers, choose the alliance, and record the robot’s performance. The form saves a draft on your device. Select **Submit** to add the observation to Event Data, then **Next Match** to fill in the next qualification match number.
3. **Visit the pits.** Save one pit profile per team per event to record what the robot can do and which role it prefers.
4. **Compare teams.** **Event Data → Rankings** has side-by-side comparisons and a partner finder. Check each team’s scouting coverage before relying on a ranking. Use **Strategy Sandbox** to position robots and try different hive orientations.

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
