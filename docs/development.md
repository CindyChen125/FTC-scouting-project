# Development notes

- **Drafts are not submissions.** Match and pit scouting save local drafts separately from submitted observations. The outbox retries unacknowledged writes. Treat local, pending, synced, and server-rejected states as distinct.
- **Keep data meanings separate.** A robot observation belongs to an event, match, team, and observer. Pit profiles belong to one team at one event. Hive tips belong to an alliance. Don't use a tip count as an individual robot's score.
- **Keep old seasons readable.** Game-specific presentation and export logic live in `src/games/`. Don't pass DECODE records through the BIOBUZZ editing form.
- **Scope browser data to the account.** Users can share a device. Use the existing key builders and storage helpers for new drafts, queues, and caches.
- **Taro H5 gotchas.** The runtime sets the root font size inline. Use the existing `--font-scale` token for text that follows the setting. Taro H5's modal doesn't support editable prompts; use inline inputs. Prefer the existing auth gate over a route redirect, which can race the hash router. Keep React hooks above early returns.
- **Verify the target you ship.** GitHub Pages ships H5. Browser-only features such as canvas export need separate testing on WeChat; don’t assume a successful build verifies their behavior.
