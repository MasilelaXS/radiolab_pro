# Audio processing — increments 1–6

## Implemented

The audio-engine package is an independent ESM module with real FFmpeg decoding to 48 kHz, stereo signed 16-bit little-endian PCM. Disk spooling avoids retaining full tracks in RAM. Decoder defaults: -16 LUFS single-pass dynamic loudnorm target, -2 dBTP FFmpeg target, 30-minute maximum clip, three-minute preparation timeout, cancellation, local-file-only protocol/demuxer allowlist. The output mixer enforces a -1 dBFS sample ceiling using a hard safety clamp, not a production lookahead limiter or a guaranteed true-peak limit. Actual loudness will depend on the material; listening and measured loudness QA remain outstanding.

The PCM renderer accepts synchronous or asynchronous sequences of prepared files and yields one continuous sequence of PCM buffers, with bounded overlap buffers (maximum five seconds). It is a pull-driven renderer, not a real-time clock or device output. Music-to-music uses a configurable equal-power overlap (default two seconds), capped at half of either track. Music adjacent to speech is faded for 0.3 seconds by default; jingles, introductions and adverts do not overlap or fade into one another. All speech frames are retained, but audio may be normalised and peak-clamped. Silence analysis reports leading/trailing frames at a configurable threshold (default -50 dBFS); it does not trim media.

## Listen to a local preview

Install FFmpeg and FFprobe on PATH. Create a manifest JSON outside source control using your authorised audio files:

```json
{
  "clips": [
    {"kind": "music", "path": "song1.mp3"},
    {"kind": "music", "path": "song2.mp3"},
    {"kind": "advert", "path": "advert.wav"},
    {"kind": "jingle", "path": "station-id.wav"},
    {"kind": "music", "path": "song3.mp3"}
  ],
  "transitions": {"musicFade": 2, "speechEdge": 0.3}
}
```

Paths are relative to the manifest directory or absolute. Run:

```powershell
npm run audio-preview -- "C:\Radio\preview.json" "C:\Radio\preview.wav"
```

Open the resulting WAV in a player. Preview accepts 1–10 clips and at most 30 minutes of input, never overwrites a file, and does not create any station playback records or ad counts. Normalised temporary PCM is removed on normal completion and handled errors; a process killed abruptly may leave spools. Disk throughput/space need profiling for the target PC.

## Verification and next steps

Seven new tests passed on Linux, Node 22.16.0 and FFmpeg 7.1.5: real WAV decoding, bad input/duration/cancellation, exact overlap and peak ceiling, speech frame preservation, silence analysis, async ordered PCM and truncated input, and offline WAV preview including overwrite protection. The previous 48 regression tests were not rerun in this increment. Windows and hosted CI remain outstanding.

The persistent controller currently permits a single outstanding item. Before connecting true overlapping playout, implement reservation/lookahead and transactional tracking of outgoing/incoming items, actual start/finish timing and schedule/ad boundary constraints. Real-time PCM pacing, audio sink/device output, microphone capture and ducking, manual skip, continuous encoder integration, fallback and automatic recovery, lookahead limiter, full format/loudness checks and long-running tests are still pending. No broadcast engine is running; the host and persistent journal were not modified. Do not mark the audio phase complete.

## Real-time sequential playout (increment 2)

The local playout process now connects the persistent controller, library, FFmpeg decoder and a single paced PCM sink. The controller previews the next item in a rolled-back transaction, prepares the media, then re-evaluates the selection at the actual start time using a repeatable random seed. If the scheduled programme, eligibility or selected item has changed, the preview is discarded without accounting for playback. The journal records a durable ID only on claim. Completion follows delivery of the entire PCM sequence to the local sink, not merely successful decoding. This is local playout accounting, not proof of delivery to a remote audience or physical speaker.

The monotonic PCM clock emits 20 ms blocks, honours sink backpressure and stops on sink failure or timeout. Silence is emitted while decoding, when no programme is available, or while waiting after a media failure/fault. These pauses can be audible: live gapless lookahead and overlapping crossfades are NOT implemented. Music has a short 0.3-second edge fade; spoken items remain sequential and retain their frames. Fully silent sources and decoded/catalogue duration discrepancies above 50 ms are rejected. Failed media is reported and retried according to the existing planner and a five-second delay; permanent quarantine and emergency fallback audio remain pending. Mandatory jingle failures block normal programme output. On controlled stop or sink error an active item is interrupted, not counted as completed, and outstanding ad obligations persist.

### Listen locally

Install FFmpeg, FFprobe and FFplay on PATH. Configure a station with authorised imported audio first (see OPERATOR.md). In a terminal:

```powershell
npm run playout -- --listen
```

This uses a single FFplay child for the duration of the process. It uses actual station playback accounting, including advertisement counts, so use a separate RADIOLAB_DATA_DIR and test campaigns for auditioning. Type s and Enter to skip music (not ads or jingles); Ctrl+C stops. After a crash, explicitly pass --recover only once the previous player/encoder process is stopped. A clean stop releases ownership. The local web host may be run separately for its existing read-only status endpoint.

For machine-readable raw PCM (48 kHz, stereo, s16le) build first, then run `node apps/server/playout-main.mjs --pcm` directly under a binary-safe process supervisor. Do not use npm script output as a raw PCM pipe. Logs go to stderr. No remote streaming destination is implemented.

### Verification

All 62 local tests passed (55 existing and seven new), with strict TypeScript compile/typecheck on Node 22.16.0 and FFmpeg 7.1.5. New tests cover preview rollback, schedule/advert changes during preparation, paced sequences, music skip, sink failure, write timeout and a real imported WAV played on a wall clock into a test sink. The offline renderer tests still pass. Speaker output, physical Windows devices, long-running operation and hosted CI are unverified. The actual host remains read-only; no new remote endpoints were added.

### Remaining audio work

Live dual-item reservation and journal accounting, gapless prefetch, true on-air crossfades, better handling of FFprobe/decoder duration differences, professional limiter, microphone capture and ducking, persistent bad-media quarantine, emergency audio, device selection, automatic output recovery, encoder integration and long-running resource tests. Do not treat this increment as complete 24/7 radio software.

## Concurrent prefetch and live crossfade (increment 3)

The live process prepares one speculative next item while the current item plays. previewFollowing simulates completion and selection in a rolled-back transaction, including ad counts, so preparation creates no completed history or advertising charges. The item is claimed again at the actual start. Slow preparation, media errors or stale predictions can still require sequential playback or silence. A skip discards its speculative successor.

Schema v5 allows a primary and an outgoing music-only journal entry. The default live musicFade setting is two seconds (0–5), capped at half of either track. Different songs within the same programme can overlap only if the projected end and actual overlap start both select the same music item. A final song, pending configuration, due speech item or programme boundary suppresses overlap. Speech remains sequential; a ready prefetched item needs no inserted decoder silence. The equal-power mix is emitted in paced blocks with the existing sample ceiling. The outgoing journal entry is completed only after its remaining samples are submitted. The projected song-completion counter is reconciled if an overlap is interrupted. Recovery fences the old owner and marks both incomplete music entries interrupted. A skip requested during the overlap targets the incoming track after the transition.

Verification: all 67 local tests passed with source hygiene, TypeScript compilation and typecheck. Five new tests cover speculative ad accounting, sample-count and mixed-amplitude checks, separate durable entries, premature completion rejection, crash recovery, final-song/pending-config exclusions and sink failure during a mix. The new overlap tests use a deterministic clock and prepared PCM; real-time FFmpeg decoding is covered by the existing wall-clock test. Physical devices, Windows, prolonged operation, and hosted CI remain unverified. A production lookahead limiter, microphone capture/ducking, persistent quarantine, emergency audio, device selection and automatic sink recovery remain pending. No streaming destination is installed.

## Presenter audio and final-stage limiter (increment 4)

The live CLI installs PresenterMixer even with no microphone. Music envelopes and crossfade sums stay in floating-point sample units until the final mixer; this avoids clipping the crossfade before applying gain reduction. A stereo-linked, sample-peak limiter anticipates peaks up to 5 ms within the current block (up to 20 ms), has a -1 dBFS ceiling and 100 ms release by default. It preserves the exact number of samples and adds no delayed frames. It does not look ahead across block boundaries or guarantee an oversampled true-peak ceiling. The offline preview retains its previous renderer.

Microphone capture is optional: FFmpeg DirectShow on Windows, PulseAudio on Linux. Windows device names can be listed with:

```powershell
npm run playout -- --devices
npm run playout -- --listen --mic "Microphone (USB Audio Device)" --mic-gain=0 --duck-db=-15
```

Replace the device name with a discovered name. Specifying a microphone opens the device but keeps its contribution muted unless --mic-on is explicitly supplied or the operator types m and Enter. Use headphones to avoid speaker feedback. In speaker mode, m toggles microphone mute, + or - followed by Enter adjusts microphone gain by 1 dB, and s skips a song. In raw PCM mode, use --mic-on explicitly if microphone audio is desired; there are no keyboard controls. Linux accepts --mic default or an explicit PulseAudio source. FFmpeg builds must include the appropriate capture backend.

The microphone is mixed over music only, never over adverts, introductions, jingles or idle output. The voice detector uses block RMS, threshold -38 dBFS; music is ducked by up to 15 dB with 40 ms attack and 350 ms release. The gain range is -24 to +18 dB; ducking is configurable from -36 to 0 dB. The microphone buffer defaults to 250 ms, discards old frames on overflow and supplies silence on underrun. Capture failure mutes and clears the buffer without stopping the radio; automatic microphone reconnection is not implemented. Speaker output continues to use the operating system default device through FFplay. Explicit output-device enumeration/selection and physical-device latency/feedback testing remain pending.

Verification: 74 local tests passed (67 previous, seven new), along with source hygiene, TypeScript typecheck and compile, using Node 22.16.0, TypeScript 5.8.3 and FFmpeg 7.1.5. New tests cover bounded microphone buffers, sample-peak anticipation and stereo linkage, voice ducking/release and gain, speech protection, DirectShow log parsing, simulated capture failure and presenter mixing through the persistent live playout sequence. No physical microphone or audio output hardware was available. Windows capture and hosted CI remain unverified. Persistent quarantine, emergency fallback, automatic output recovery, output-device selection and prolonged stability tests remain outstanding.

## Unattended reliability (increment 5)

Schema v6 persists quarantine reasons and failure timestamps without removing media or invalidating playlist checkpoints. A failed preparation that is still the current eligible selection is journalled as failed and quarantined atomically. Quarantined music, ads and optional jingle candidates are excluded from selection. Ads also require an available post-ad jingle. Missing FFmpeg/FFplay is checked at CLI startup; other preparation failures (including transient disk or decoder errors) can also trigger precautionary quarantine, so inspect the recorded reason before repair. Failed mandatory introductions or jingles preserve the existing fault and retry obligation; they do not get replaced by unrelated audio.

```powershell
npm run radio -- quarantine-list
npm run radio -- quarantine-repair ASSET_ID
npm run playout -- --listen --emergency "C:\Radio\Emergency.wav" --output-retries=3
```

Restore the original managed file bytes before repair. The repair command verifies the content hash, decodes the file, checks for silence and validates duration before clearing quarantine; it also clears a matching mandatory-jingle/intro fault when no playback is active. The original asset identity and broadcast history remain. For different audio bytes, import a new asset and update the station configuration as appropriate.

Emergency audio is an explicitly selected, authorised local file, predecoded into a bounded disk spool and looped when the planner returns no item and has no known mandatory jingle/introduction obligation. It is not substituted for adverts or mandatory announcements, and does not generate normal journal records or advertising counts. It is not guaranteed to be click-free at loop boundaries. Initial decoding gaps, failure retry waits and blocked mandatory announcements can still produce silence.

Speaker mode restarts FFplay and reacquires a fresh controller after an identified output failure, default three retries with exponential waits of 1, 2 and 4 seconds. The retry budget is per process invocation. Retries do not replay the failed PCM block or force ownership takeover; interrupted ads remain unpaid and their jingles remain owed. Microphone is muted on retry. Database errors or exhausted retries stop the process. Raw PCM output has no restart policy because a broken pipe needs its external supervisor.

Verification: 81 tests passed locally (74 prior and seven new) with strict compilation and source hygiene checks. Tests include persistent quarantine, playlist continuation, failed ad and jingle recovery, emergency PCM and real WAV looping, bounded output retry and persistent recovery after an interrupted advert. Hardware disconnection and Windows output-device selection, continuous long-duration resource profiling, and hosted CI remain unverified. No external broadcast destination is implemented. Emergency audio is outside the managed catalogue and needs separate backup.

## Explicit output selection and endurance harness (increment 6)

Default speaker playback still uses FFplay. For explicit stereo device selection, install Python 3 and the optional sounddevice dependency in the interpreter used by the playout process (PortAudio system libraries may be necessary on Linux). This is an optional backend, not a new requirement for raw PCM or default FFplay output. The Python worker enumerates devices, checks stereo signed 16-bit 48 kHz support, opens the selected stream and acknowledges readiness before a journal item starts. Device IDs are enumeration indices, not stable hardware IDs; re-enumerate after connecting or disconnecting devices. The CLI checks the selected name and host API again on retry and stops if the identity changed. This check is not a guarantee of stable hardware identity. Hardware underruns are logged, not automatically treated as a failed advertisement. Local submission is not evidence of audible delivery.

```powershell
python -m pip install sounddevice
npm run playout -- --output-devices
npm run playout -- --listen --output-device 3
```

Replace 3 with a discovered ID. Use --python to select a different Python interpreter. Microphone capture remains FFmpeg-based. Explicit output selection cannot be combined with --pcm.

The isolated endurance runner generates test WAVs, creates a temporary SQLite station, plays through the real station engine into a counting sink (no speakers or stream), samples process CPU and memory, and checks final disk use, PCM time, nonzero output, completed items, media errors, open journals, ownership and temporary spool cleanup. It removes the temporary test station on handled exit. Run a short smoke test first, then a longer run:

```powershell
npm run audio-endurance -- --seconds=60 --report-every=10
npm run audio-endurance -- --seconds=86400 --report-every=300
```

CPU and memory measurements describe the Node process only, not FFmpeg children or the entire PC; diskBytes is final directory size rather than peak disk use. The harness permits a 10% wall-clock/PCM-duration difference and does not prove uninterrupted audio or stable memory. Capture the emitted JSON samples for manual trend review. Five new tests passed locally: ID validation, real Python worker enumeration and exact PCM delivery using simulated PortAudio, unavailable-device rejection, endurance argument validation, and simulated-station harness reporting/cleanup and failure handling. No full repository regression, real station endurance run, physical device test or Windows validation was performed in this increment. Previous 81 tests passed in the preceding increment. The integration patch is not yet execution-tested. Audio acceptance remains open until these checks are performed; do not treat the 24-hour test command as a completed test.
