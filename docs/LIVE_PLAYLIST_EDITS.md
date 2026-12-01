# Authoritative live configuration

Station configuration is committed immediately to SQLite's station_config row. Saving an edit atomically validates the configuration, increments its revision and reconciles the durable automation checkpoint without replacing the current playback journal. Studio, playlist, scheduling and automation read the same revision. The playlist rotation bag and current audio item are derived runtime state, not separate editable playlists.

Adding/removing tracks while playing preserves the current recording and its journal; upcoming candidates are revalidated against the saved configuration. Newly added tracks enter the current rotation; removed tracks are excluded from future selection. Existing playback and ad history remain unchanged. Mandatory post-ad jingles are not cancelled. Removing the entire current programme while a recording or protected obligation is outstanding is rejected rather than silently staged.

The pending_config table is retained solely for compatibility with old installations. On startup, valid legacy pending configuration is promoted atomically; a legacy deletion of an in-flight programme still uses its original safe boundary. New saves do not create pending snapshots.

Verification: run npm run check and test live edits on Windows, including add/remove/reorder, stopped playout, restart, fallback, and protected audio. The studio polls metadata; no restart or operator approval is necessary for a normal playlist edit.
