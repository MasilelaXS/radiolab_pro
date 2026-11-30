
# Windows desktop packaging (initial implementation)

RadioLab Pro's Windows x64 desktop shell is a Windows PowerShell 5.1 / WinForms notification-area launcher with the existing workspace displayed in a Microsoft Edge app-mode window. This avoids bundling another Chromium runtime. It is not a custom native embedded WebView, a signed MSI/EXE installer or a Windows service. Windows 10/11 x64, Edge and Windows PowerShell are prerequisites. Explicit PortAudio output additionally needs Python and sounddevice on PATH; default FFplay output does not. Use a supported Windows build and supported Edge version.

## Build a portable package

On a Windows x64 development machine with Node 22 and npm 10, obtain trusted Windows x64 Node 22 distribution and an FFmpeg distribution containing bin/ffmpeg.exe, bin/ffprobe.exe, bin/ffplay.exe and LICENSE. Keep all required FFmpeg DLLs and notices in that distribution. Verify authenticity and licences independently. The packager copies node.exe and LICENSE from Node and the supplied FFmpeg distribution in full. Redistribution may require accompanying corresponding source, notices or other compliance work; review before distributing publicly. Do not use untrusted binaries.

```powershell
npm ci
npm run check
npm run package:windows -- --node-dir "C:\BuildInputs\node" --ffmpeg-dir "C:\BuildInputs\ffmpeg" --out "C:\RadioLabBuild\RadioLabPro-0.1.0"
```

The output must be a new directory outside the repository and runtime input directories. The packager builds TypeScript, validates the input files and runs the supplied Windows runtime version checks. It stages the runtime and existing code without node_modules, then publishes the package directory. Runtime npm is not required. The output contains payload, Install-RadioLab.ps1 and Uninstall-RadioLab.ps1. Zip the entire output directory if needed. No binary package has been generated or signed by this implementation.

## Install and operate

After verifying the package, extract it and run Install-RadioLab.ps1 using Windows PowerShell with a policy that permits trusted local scripts (RemoteSigned). If needed, unblock the verified downloaded archive before extraction. Do not weaken machine-wide execution policy. The unsigned scripts may be blocked by organisational policy; signing is a later release requirement.

Installation is per-user, without admin elevation: %LOCALAPPDATA%\RadioLabProApp. Desktop and Start Menu shortcuts launch the tray. An existing installation or shortcut is not overwritten; uninstall first after stopping all processes. Station data defaults to %LOCALAPPDATA%\RadioLabPro, separate from application code. The existing RADIOLAB_DATA_DIR and remote configuration environment settings are supported; they must be present in the launcher process environment.

The launcher checks runtime files and Edge, starts the bundled Node host with bundled FFmpeg on PATH, waits for a private session-specific readiness file and opens the reported workspace in an Edge app window. It does not trust a generic service responding on the configured port. It uses a session-local named mutex to prevent duplicate tray instances; existing station ownership and host port checks remain authoritative across Windows sessions. Closing the Edge window does not stop the host or playout; reopen it from the tray. Start/stop playout inside Station controls. Tray Stop host and exit sends a cooperative request over the parent-child stdin pipe, using the existing host shutdown and playout cleanup. Independently started playout is not stopped by host exit. If the tray itself crashes or the pipe closes, the host is not deliberately stopped. An orphaned host cannot be automatically adopted by the tray; access the existing workspace directly and arrange controlled shutdown before relaunch. An unresponsive host is not force-killed. Windows logoff, reboot, background process survival and power-loss recovery are not guaranteed by this launcher. The host appends application logs to desktop-host.log; log rotation remains outstanding.

## Uninstall

Stop managed and independent playout and use Stop host and exit. Run Uninstall-RadioLab.ps1 from the extracted package, or the copy in the installed application directory. It checks the installation marker, tray mutex and visible installed Node runtime processes, and requires explicit confirmation. It removes the application and shortcuts, not the station data directory. Verify every process is stopped (process visibility may be restricted); do not uninstall a running station. There is no automatic upgrade or rollback of installed versions. Back up station data, audio settings and remote credential files separately before upgrades.

## Acceptance gates

The packaging and handshake modules have four local tests against real temporary files and fixture runtime files; the actual Windows runtime check, PowerShell launcher, Edge window, installer/uninstaller, shortcuts, tray and full station integration are not executed in this environment. Build and test on a clean Windows 10 and Windows 11 x64 machine before deployment. Verify startup, missing prerequisites, port conflicts, duplicate launch, closing/reopening the window during playout, remote authentication, graceful stop, process cleanup, uninstall data preservation, and 24-hour operation. The scripts are unsigned and the previous full regression suite and hosted CI remain outstanding. The actual signed release installer, service/boot startup and recovery are still part of the final release phase.
