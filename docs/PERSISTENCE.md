# Database and music library — implementation increment 4

## Scope
SQLite local database using Node 22's built-in node:sqlite (experimental in this runtime). No external database service, native npm addon, or music download provider. The packages are independent JavaScript ESM modules; domain logic remains TypeScript.

- RadioDatabase: schema version 4, transactional migration, WAL, full synchronous durability, foreign keys, prepared statements, asset catalogue, optimistic station-configuration revision, durable advertisement ledger, playback journal and pending post-advert jingle.
- MusicLibrary: imports authorised local audio into a managed absolute media directory; probes duration and title/artist with FFprobe; SHA-256 content deduplication within each asset category; bounded size and probe runtime; generated filenames; integrity verification; atomic same-volume hard-link installation. Use a local NTFS filesystem on Windows (hard links are required). In an import interrupted between file install and SQL insertion, a retry can reuse the existing matching file.
- Allowlisted candidate audio extensions: MP3, WAV, FLAC, OGG, OPUS, AAC, M4A. FFprobe must accept the file; probing is not a full decode validation. Tested with generated WAV audio; other formats and Windows need separate smoke tests. Do not import media without broadcast permission.

## Integration contracts
RadioDatabase implements the existing AdLedger count/record port, and saveStation requires a synchronous validator from the caller (use the AutomationEngine constructor as validator). It derives engine asset durations and IDs from the actual library rather than trusting a caller's list. The station timezone is fixed per database to preserve daily accounting; a change requires a future explicit migration.

The playback journal is a storage API, not connected to the live host or automation state machine yet. It allows only one outstanding item; a real adapter must journal the intended post-ad jingle before an ad starts. Completing an ad records both history and its ledger entry in one transaction. On startup after taking exclusive station ownership, recoverInterrupted marks the incomplete play interrupted, without charging it, and returns any mandatory outstanding jingle. The next journal item must be that jingle; failed/interrupted jingles do not clear the obligation. Do not call recovery on an active station. Use the same timestamps if the existing engine records an already-journalled completion, which is idempotent.

## Remaining within this phase
Connect the station host and automation engine to this database; expose the post-ad jingle plan, persist programme/rotation checkpoints and reconcile restart recovery, add operator import/configuration operations and integrate the storage APIs with the application host. The future crossfade adapter must resolve overlapping playout and measured durations rather than treating the single-item journal as the final audio graph. No existing automation code was modified.

## Verification
Seven new tests executed locally on Node 22.16.0 with FFprobe 7.1.5 and SQLite: database reopening and ledger idempotency; deduplication and search; config revisions/rollback; atomic ad completion and persistent jingle debt; interrupted ads; real WAV imports and verification; invalid-media rejection. Existing 25 tests were not rerun in this increment. GitHub Actions and Windows verification remain outstanding.

## Media maintenance and offline backup (increment 2)
Schema v2 migrates v1 catalogues automatically and adds an archived flag. editAsset updates title/artist without changing identity or media content. archiveAsset excludes media from active queries and the derived engine catalogue; it refuses configured assets, open playback assets and outstanding post-ad jingles. Historical rows and files remain intact. restoreAsset reverses archival; duplicate imports cannot silently reactivate archived assets. This is reversible removal, not physical deletion.

backupStation(db, mediaRoot, destination, timezone) takes an SQLite VACUUM INTO snapshot and copies all catalogued audio, including archived assets. Stop playout and all library/config writes first; no live-backup or concurrency guarantee is provided. restoreStation(source, destination) verifies the snapshot hash, asset count and per-file hashes and restores into a new directory, never over an existing one. Only use trusted backups; hashes detect accidental corruption, not authenticated provenance. Application host integration and an operator-facing workflow remain pending. Restore is not an automatic station switch.

Verification: five new tests and seven prior database tests passed on local Node 22.16.0 / FFprobe 7.1.5. The prior 25 core/host/automation tests were not rerun in this increment. Windows/CI remain unverified. Programme/rotation checkpoints and journal integration remain outstanding.

## Durable automation controller (increment 3)
The PersistentAutomation controller (packages/database/src/controller.mjs) connects the compiled automation engine to SQLite. Build first with npm run build. Each selection and completion persists the engine checkpoint, journal ID and relevant advert ledger updates in one synchronous transaction. Rotation bag, programme, effective shuffle cycle, counters, jingle queues, faults and outstanding items are retained. Repeated next calls return the same durable playback ID until completion. Failed writes roll back the entire operation; the controller reconstructs state from the committed checkpoint for every operation.

Starting a second owner is refused unless explicit recovery is requested. Before requesting recovery, the operator must ensure the old audio process is stopped; the database fencing rejects stale controller writes but cannot stop an external encoder. Incomplete items are marked interrupted without billing ads; owed jingles and interrupted introductions are retried. Interrupted music advances to the next track. A clean release preserves the rotation. Configuration updates currently require an explicit safe reset with no outstanding play or owed jingle; live configuration reload is not implemented. Checkpoints must be trusted local application data.

Five new controller tests plus the twelve database/library tests passed on Node 22.16.0; strict TypeScript compilation passed. Windows/CI remain outstanding. The previous 25 regression tests were not rerun in this increment. The actual application host and audio adapter have not been connected to the controller. Remaining in this phase: operator-facing import/configuration operations and service integration, followed by complete regression verification. See this increment for current state where it supersedes the earlier notes.

## Station service and staged configuration (increment 4)
The host now opens the station database on startup and exposes a read-only /api/v1/station/status endpoint. Its startup page reports actual storage and configuration status; it does not claim that audio is playing. The service provides an explicit createAutomation factory for the next audio phase. It does not acquire playback ownership or simulate playback during host startup.

Schema v4 stores one validated pending configuration revision. A station with no automation checkpoint saves immediately; otherwise config-save stages the changes. The active controller applies the revision atomically on the next safe item boundary, never during a song, ad, outstanding mandatory jingle or fault. Cancel pending revisions explicitly before staging another. Both active and pending media references are protected. Unchanged active playlists retain rotation, counters and compatible queued items; edited active playlists restart rotation and play the mandatory introduction. Removing the current playlist requires a fallback. Pending edits persist through restart. Configuration changes are full snapshots, not patch requests.

Local operator commands (see OPERATOR.md) use OS-local access and the same storage service, with no unauthenticated network write endpoints. Backup remains offline and must be run only after all station and library writes have stopped. The audio and authenticated management interface are later phases.

Verification: Node 22.16.0, TypeScript 5.8.3 and FFprobe 7.1.5; strict compilation and all 48 local tests passed (42 previous, six new). Windows, clean npm install, browser rendering and hosted CI remain outstanding. Audio adapter integration, overlapping crossfades, continuous output and physical device testing are not part of this phase.

## Schema v5: live music overlaps
The playback journal supports a primary item plus one outgoing music tail, with a unique open row per slot. Both are tracked durably; no adverts or jingles overlap. The controller validates both projected and actual selection before beginning overlap, and recovery interrupts both unfinished music entries. See AUDIO.md increment 3, which supersedes the earlier single-item journal description. Stop playout before migration or offline backup.

## Schema v6: media quarantine
media_quarantine stores asset IDs, diagnostic reasons and failure timestamps. It is included in database snapshots. Quarantine is distinct from archival and preserves configuration references and history. Operator repair checks the original audio hash and decode results before clearing quarantine. See AUDIO.md increment 5.
