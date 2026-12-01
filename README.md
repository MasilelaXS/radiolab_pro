# RadioLab Pro

Windows-first radio automation and multi-platform live broadcasting software.

## Foundation build

Install Node.js 22 with npm 10 and FFmpeg/FFprobe on PATH (required for the media tests). In a terminal:

```sh
npm ci
npm run check
npm start
```

Open http://127.0.0.1:8765/ on the same PC. The startup screen reports the real local host status, not an active radio station. Stop the process with Ctrl+C.

- `npm run build`: compile the TypeScript domain packages.
- `npm run typecheck`: strict compile checks without emission.
- `npm run lint`: source hygiene, JSON and JavaScript syntax checks.
- `npm test`: compile and run the Node test runner.
- `npm run check`: all local quality checks.

Configuration via environment variables: `RADIOLAB_PORT` (8765), `RADIOLAB_TIMEZONE` (Africa/Johannesburg), `RADIOLAB_DATA_DIR` (absolute path; defaults to LocalAppData/RadioLabPro on Windows, home/RadioLabPro otherwise).

The host is deliberately bound to loopback; do not expose it using a reverse proxy or port forwarding. Authenticated remote access, the full React management UI and Windows desktop packaging belong to later phases.

## Development

- `main`: stable baseline.
- `develop`: active integration.
- Feature branches: focused changes with tests.

The repository is public. Never commit music, adverts, jingles, database files, API credentials or stream keys. Only use media with the necessary broadcast rights.

See [requirements](docs/REQUIREMENTS.md), [architecture](docs/ARCHITECTURE.md), [roadmap](docs/ROADMAP.md), [foundation checklist](docs/FOUNDATION.md) and [design system](docs/DESIGN_SYSTEM.md).

The automation decision engine now coordinates scheduling, playlist rotation, jingles and campaign pacing. See [automation engine](docs/AUTOMATION.md). It is not yet connected to durable storage or an audio adapter; the startup screen remains a local health check. There is no audio decoding, ad playout, or live streaming yet.

The new [database and music library modules](docs/PERSISTENCE.md) provide local SQLite persistence and validated media import. The host opens the station database, reports storage health and exposes a local operator CLI. See [operator commands](docs/OPERATOR.md). Persistent automation supports safe staged configuration revisions; an actual audio adapter is not yet installed.

For a real offline WAV preview of audio transitions, see [audio processing](docs/AUDIO.md). Continuous real-time playout and broadcasting are not yet implemented.

For local real-time sequential playout, configure the station and run `npm run playout -- --listen` with FFplay installed. This is an actual station session, not an offline preview; use a separate data directory for auditioning. See [audio documentation](docs/AUDIO.md) for limitations and raw PCM output.

Playlist edits commit immediately while playout continues. See [authoritative live configuration](docs/LIVE_PLAYLIST_EDITS.md) for rotation reconciliation and legacy pending configuration migration.
