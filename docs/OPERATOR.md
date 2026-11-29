# Local operator commands

Requirements: Node 22 with npm 10, installed dependencies, FFprobe on PATH, local NTFS media storage on Windows. The local database and media root follow RADIOLAB_DATA_DIR (default LocalAppData/RadioLabPro on Windows), and the timezone follows RADIOLAB_TIMEZONE (default Africa/Johannesburg). Use the same environment for the host and CLI.

Run `npm run radio -- --help` to list commands. Examples:

```powershell
npm run radio -- status
npm run radio -- import music "C:\Radio\Song.mp3"
npm run radio -- import jingle "C:\Radio\Intro.wav"
npm run radio -- import advert "C:\Radio\Commercial.wav"
npm run radio -- list music
npm run radio -- list all "Artist"
npm run radio -- edit ASSET_ID "New title" "Artist"
npm run radio -- verify ASSET_ID
npm run radio -- archive ASSET_ID
npm run radio -- restore ASSET_ID
npm run radio -- config-get
npm run radio -- config-save 0 station.json
npm run radio -- config-pending
npm run radio -- config-cancel 1
npm run radio -- history
npm run radio -- ad-report 2026-11-29
npm run radio -- backup "C:\RadioBackup\Station1"
npm run radio -- restore-backup "C:\RadioBackup\Station1" "C:\RadioRestored"
```

Replace placeholders with actual IDs from import/list. A configuration JSON has timezone, playlists (id, tracks, shuffle, introJingleId, jingles: generalEvery, specialEvery, specialIds), slots (id, playlistId, kind, start, end, days for weekly or date for override), generalJingles, campaigns (id, assetId, validFrom, validUntil, dailyTarget, windows), maxAdsPerBreak, optional fallbackId. Use ISO dates, HH:mm local times, Sunday=0. See the following minimal example (replace IDs before saving):

```json
{
  "timezone": "Africa/Johannesburg",
  "playlists": [{
    "id": "morning",
    "tracks": ["MUSIC_ASSET_ID"],
    "shuffle": false,
    "introJingleId": "INTRO_ASSET_ID",
    "jingles": {"generalEvery": 0, "specialEvery": 0, "specialIds": []}
  }],
  "slots": [{"id": "morning-slot", "playlistId": "morning", "kind": "weekly", "days": [0,1,2,3,4,5,6], "start": "08:00", "end": "14:00"}],
  "generalJingles": [],
  "campaigns": [],
  "maxAdsPerBreak": 2,
  "fallbackId": "morning"
}
```

Config save takes the current revision (0 for first setup); use config-get to obtain subsequent revisions. Pending config is applied by the automation controller at a safe boundary. No audio adapter is installed yet, so an existing paused checkpoint's pending revision is applied only when the controller resumes. The host is read-only and does not start playback. Do not expose the host remotely.

Backups are offline. Stop audio and all configuration/library writes; do not back up to an existing directory. Restore to a new directory and deliberately select it as RADIOLAB_DATA_DIR only after checking the restored files. A restored checkpoint may require explicit controller recovery after ensuring no old audio process is active. Import only authorised media.
