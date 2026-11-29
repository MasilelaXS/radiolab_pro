# Audio processing — increment 1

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
