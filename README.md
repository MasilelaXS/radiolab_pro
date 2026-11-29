# RadioLab Pro

Windows-first radio automation and multi-platform live broadcasting software.

## Development status

The initial TypeScript workspace contains tested scheduling and playlist decision modules. This is not yet a playable or broadcast-capable application.

### Run the tests

Install Node.js 22 or later, then:

```sh
npm install
npm run typecheck
npm test
```

Tests compile TypeScript and use the built-in Node test runner. The scheduler defaults to Africa/Johannesburg. Weekly weekday numbers use Sunday=0; equal start/end means a 24-hour slot. A cold start without a scheduled or explicitly configured fallback playlist produces no item. Handover decisions are applied at safe playback boundaries by the future playout integration; no audio is decoded yet.

## Development branches

- main: stable baseline.
- develop: active integration.
- Feature branches: focused changes with tests.

The repository is public. Never commit music, adverts, jingles, database files, API credentials or stream keys. Only use media for which broadcast rights have been obtained.

See [requirements](docs/REQUIREMENTS.md), [architecture](docs/ARCHITECTURE.md) and [roadmap](docs/ROADMAP.md).
