# RadioLab Pro — confirmed requirements

## Product
Windows 10/11-first, unattended 24/7 radio playout with desktop and authenticated remote management. Closing the UI must not stop playout. Local audio is the broadcast source; YouTube discovery uses official search/preview mechanisms only, and discovered items must be matched to authorised local audio before airing.

## Playlists and schedules
- Create, edit, reorder and shuffle playlists. Each requires one programme introduction jingle; optional programme-specific jingles and general station jingles have configurable cadence per playlist.
- Weekly schedule and special-date overrides. Use station timezone (initial proposal: Africa/Johannesburg). Support overnight slots, validate overlaps, and let date overrides supersede weekly slots.
- At a schedule boundary, let the current song finish naturally. E.g. a track starting at 13:55 lasting eight minutes is the last track of the 08:00–14:00 programme; the next programme starts at about 14:03 with its intro. Do not start another old-programme song after the boundary.
- If a playlist runs out before its slot ends, continue random rotation within that playlist, even when saved shuffle is off. Avoid immediate repeats where possible; do not change saved shuffle. Do not replay intro simply for rotation.
- When no programme is scheduled, continue the previous playlist, retaining effective rotation. Cold-start with no previous playlist requires a configurable fallback or explicit setup.
- If multiple boundaries pass during a long song, resolve the currently applicable programme at the next safe transition. This is a proposed edge-case rule.

## Advertising
Each campaign has audio, advertiser/name, inclusive start and end dates, daily playback target and configurable daily time windows. Play multiple ads in commercial breaks at song boundaries only. Randomise distribution across eligible windows, prioritise underserved campaigns, enforce daily caps, and persist completed plays and missed targets. Each individual advert must be immediately followed by an eligible station or programme jingle, including within a multi-ad break. Never play expired ads; ensure required jingles exist before enabling ad playout. Preserve speech and do not interrupt songs. Proposed: defer new ad breaks when a programme handover is pending; report infeasible targets rather than guaranteeing them.

## Audio
Subtle configurable transitions for songs, jingles and ads. Preserve spoken content, loudness-normalise and limit peaks; avoid gaps and clipping. Continuous audio clock and encoding across tracks. Manual microphone with music ducking, song skip, manual jingle trigger.

## Broadcast
Customisable animated layouts, current track and programme metadata, audio-reactive visuals. Multiple independently configurable streaming destinations (initial protocol RTMP/RTMPS). Secure local storage of stream keys. Recover from transient failures; show per-destination health. Live platform eligibility, music rights and policy compliance remain prerequisites. Do not claim platform session recovery is guaranteed.

## Management
Dashboard, music library, playlists, weekly/date schedule, jingles, ads manager, broadcast layouts and settings. Persistent playback history and ad counts. Local operation without internet for music playout. Remote management authenticated and encrypted; do not expose unsecured administration.

## Acceptance examples
- 13:55 + 8-minute song crosses 14:00; next programme intro follows natural ending.
- Sequential playlist exhausted at 12:00 in an 08:00–14:00 slot: random rotation continues without intro or saved-setting mutation.
- A special-date slot overrides the overlapping weekly slot; overnight schedule resolves correctly.
- Unscheduled gap continues previous programme.
- Ad campaign daily target survives restart; expired/out-of-window ads excluded; each ad followed by jingle.
- UI closes while engine continues; one disconnected destination does not stop local playout or healthy destinations.

All requirements are planned, not yet implemented.
