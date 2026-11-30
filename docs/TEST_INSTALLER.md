
# Windows test installer

The Windows test-installer workflow builds an unsigned per-user Setup.exe with Inno Setup. It bundles private Windows x64 Node 22.23.5 and FFmpeg; no global Node/npm installation or system PATH change is needed. Downloaded archives are checked against published SHA-256 manifests. FFmpeg uses the current Gyan essentials distribution, not a pinned version. The packaged-host smoke test opens a real temporary SQLite station, checks management endpoints, imports generated WAV audio with FFprobe and saves a playlist. It runs before installer compilation and again after silent installation. The separate full regression CI remains an acceptance gate.

Download the RadioLabPro-Windows-Test-Installer artifact from a successful Windows test installer Actions run, extract it, check SHA256.txt and run RadioLabPro-Setup.exe. The installer is unsigned and intended for internal testing only. Edge and Windows PowerShell 5.1 are prerequisites; optional PortAudio output requires Python/sounddevice. Do not bypass organisational security policies. Installed files are in %LOCALAPPDATA%\RadioLabProApp; data remains separate in %LOCALAPPDATA%\RadioLabPro. Stop every station process before uninstalling. Existing installs must be removed first. GUI, tray, physical audio devices, remote security and 24-hour playout still require acceptance. Review FFmpeg redistribution licence obligations before public distribution.

No executable has been verified until the Windows workflow actually succeeds.
