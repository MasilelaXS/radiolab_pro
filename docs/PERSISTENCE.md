# Database and music library — implementation increment 1

## Scope
SQLite local database using Node 22's built-in node:sqlite (experimental in this runtime). No external database service, native npm addon, or music download provider. The packages are independent JavaScript ESM modules; domain logic remains TypeScript.

- RadioDatabase: schema version 1, transactional migration, WAL, full synchronous durability, foreign keys, prepared statements, asset catalogue, optimistic station-configuration revision, durable advertisement ledger, playback journal and pending post-advert jingle.
- MusicLibrary: imports authorised local audio into a managed absolute media directory; probes duration and title/artist with FFprobe; SHA-256 content deduplication within each asset category; bounded size and probe runtime; generated filenames; integrity verification; atomic same-volume hard-link installation. Use a local NTFS filesystem on Windows (hard links are required). In an import interrupted between file install and SQL insertion, a retry can reuse the existing matching file.
- Allowlisted candidate audio extensions: MP3, WAV, FLAC, OGG, OPUS, AAC, M4A. FFprobe must accept the file; probing is not a full decode validation. Tested with generated WAV audio; other formats and Windows need separate smoke tests. Do not import media without broadcast permission.

## Integration contracts
RadioDatabase implements the existing AdLedger count/record port, and saveStation requires a synchronous validator from the caller (use the AutomationEngine constructor as validator). It derives engine asset durations and IDs from the actual library rather than trusting a caller's list. The station timezone is fixed per database to preserve daily accounting; a change requires a future explicit migration.

The playback journal is a storage API, not connected to the live host or automation state machine yet. It allows only one outstanding item; a real adapter must journal the intended post-ad jingle before an ad starts. Completing an ad records both history and its ledger entry in one transaction. On startup after taking exclusive station ownership, recoverInterrupted marks the incomplete play interrupted, without charging it, and returns any mandatory outstanding jingle. The next journal item must be that jingle; failed/interrupted jingles do not clear the obligation. Do not call recovery on an active station. Use the same timestamps if the existing engine records an already-journalled completion, which is idempotent.

## Remaining within this phase
Connect the station host and automation engine to this database; expose the post-ad jingle plan, persist programme/rotation checkpoints and reconcile restart recovery, build library metadata editing and reference-safe deletion, add operator import/configuration operations and backup/restore. The future crossfade adapter must resolve overlapping playout and measured durations rather than treating the single-item journal as the final audio graph. No existing automation code was modified.

## Verification
Seven new tests executed locally on Node 22.16.0 with FFprobe 7.1.5 and SQLite: database reopening and ledger idempotency; deduplication and search; config revisions/rollback; atomic ad completion and persistent jingle debt; interrupted ads; real WAV imports and verification; invalid-media rejection. Existing 25 tests were not rerun in this increment. GitHub Actions and Windows verification remain outstanding.
