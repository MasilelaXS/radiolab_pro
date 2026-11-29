# Development roadmap

1. Foundation: workspace, strict TypeScript, test tooling, linting, CI, validated domain contracts.
2. Automation core: schedule resolution, playlist rotation, jingles, ad eligibility/pacing, playback state and deterministic tests.
3. Persistence and library: SQLite migrations, local imports, metadata/duration probing, durable playback ledger.
4. Audio: continuous output, crossfades, speech-safe transitions, loudness, microphone and manual controls. Windows integration and soak tests.
5. Management: dashboard, music library, playlist editor, schedule calendar, jingle library and advertising manager; local and secure remote access.
6. Discovery: official YouTube API search/preview with authorised local file matching.
7. Broadcast: customisable animated layouts and independently managed RTMP/RTMPS destinations; failover and health.
8. Release: Windows installer, automatic startup/recovery, secure configuration, performance validation and deployment documentation.

Each phase requires runnable implementations and tests before being described as complete. Do not add placeholder UI controls that imply unavailable functionality.
