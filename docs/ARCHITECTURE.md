# Architecture — initial proposal

## Runtime
A Windows-hosted independent playout service owns the clock, queue, audio graph and playback state. A local API exposes validated management operations and real-time status. A shared React/TypeScript web interface serves local and authenticated remote operators. A thin desktop shell can reuse that interface; final shell selection follows profiling on the target PC.

## Components
- apps/server: service lifecycle, API, authentication, event publication and persistence coordination.
- apps/web: management UI and broadcast layout editor/renderer.
- apps/desktop: desktop shell and local service integration.
- packages/scheduler: timezone-aware schedule resolution and date overrides.
- packages/playlist-engine: track rotation, sequential/shuffle rules and exhaustion handling.
- packages/jingles-engine: intro and station/programme ID selection.
- packages/ads-engine: eligibility, pacing, break composition and durable play accounting.
- packages/audio-engine: continuous PCM playout, lookahead, transitions, microphone mixing and loudness control.
- packages/broadcast-engine: video rendering/encoding and independent RTMP destinations.
- packages/music-providers: local library and authorised YouTube discovery adapter.
- packages/database: SQLite schema, migrations and transactional playback ledger.
- packages/shared: validated contracts and domain models.
- packages/ui: shared components and visual tokens.

## Engineering decisions (provisional)
TypeScript/Node.js for application logic, React for management, SQLite for local persistence, FFmpeg for decoding/encoding. Evaluate a Windows-native continuous audio mixer versus Liquidsoap before committing to an engine; do not restart the broadcast encoder for every track. Use dependency injection for clock and randomisation to make domain logic testable. Store media outside source control; use OS-protected credentials, not plain text in Git. Remote access defaults to local-only until authenticated encrypted access is configured.

## Verification
Deterministic unit tests for scheduling, overrides, overnight slots, ad quotas, restart recovery and shuffle. Integration tests for audio transitions and continuous encoder sessions. Windows installation, resource profiling, long-running soak tests and real platform smoke tests are required before production claims.

No runtime code has been implemented in this initial documentation commit.
