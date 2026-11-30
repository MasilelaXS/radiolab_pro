# Windows PowerShell 5.1, STA. Closing the Edge app window leaves the tray and host running.
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[System.Windows.Forms.Application]::EnableVisualStyles()
$mutex = [System.Threading.Mutex]::new($false, 'Local\RadioLabPro.Desktop')
$owned = $false
$script:child = $null
$script:tray = $null
$script:timer = $null
$script:origin = $null
$script:stopping = $false
$script:warned = $false
$script:readyFile = $null
function Show-Notice([string]$Message) {
    [void][System.Windows.Forms.MessageBox]::Show($Message, 'RadioLab Pro')
}
function Open-Workspace {
    if (-not $script:origin) { return }
    try { Start-Process -FilePath $edge -ArgumentList ('--app="' + $script:origin + '"') }
    catch { Show-Notice ('Unable to open the workspace: ' + $_.Exception.Message) }
}
try {
    try { $owned = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
    if (-not $owned) { Show-Notice 'RadioLab Pro is already running. Open it from the system tray.'; return }
    $root = $PSScriptRoot
    $node = Join-Path $root 'runtime\node\node.exe'
    $ffmpeg = Join-Path $root 'runtime\ffmpeg\bin'
    foreach ($file in @($node, (Join-Path $ffmpeg 'ffmpeg.exe'), (Join-Path $ffmpeg 'ffprobe.exe'), (Join-Path $ffmpeg 'ffplay.exe'), (Join-Path $root 'apps\server\desktop-host.mjs'))) {
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) { throw "Missing runtime file: $file" }
    }
    $edge = @(
        foreach ($base in @([Environment]::GetFolderPath('ProgramFilesX86'), [Environment]::GetFolderPath('ProgramFiles'), $env:LOCALAPPDATA)) {
            if ($base) { Join-Path $base 'Microsoft\Edge\Application\msedge.exe' }
        }
    ) | Where-Object { Test-Path -LiteralPath $_ -PathType Leaf } | Select-Object -First 1
    if (-not $edge) { throw 'Microsoft Edge is required for the desktop workspace.' }
    $data = if ($env:RADIOLAB_DATA_DIR) { $env:RADIOLAB_DATA_DIR } else { Join-Path $env:LOCALAPPDATA 'RadioLabPro' }
    if (-not [System.IO.Path]::IsPathRooted($data)) { throw 'Station data directory must be absolute.' }
    [void][System.IO.Directory]::CreateDirectory($data)
    $id = [Guid]::NewGuid().ToString('N')
    $script:readyFile = Join-Path $data ('desktop-' + $id + '.json')
    $info = [System.Diagnostics.ProcessStartInfo]::new()
    $info.FileName = $node
    $info.Arguments = '"' + (Join-Path $root 'apps\server\desktop-host.mjs') + '"'
    $info.WorkingDirectory = $root
    $info.UseShellExecute = $false
    $info.CreateNoWindow = $true
    $info.RedirectStandardInput = $true
    $info.EnvironmentVariables['PATH'] = $ffmpeg + ';' + (Split-Path $node) + ';' + $env:PATH
    $info.EnvironmentVariables['RADIOLAB_DATA_DIR'] = $data
    $info.EnvironmentVariables['RADIOLAB_DESKTOP_SESSION'] = $id
    $script:child = [System.Diagnostics.Process]::Start($info)
    $script:deadline = [DateTime]::UtcNow.AddSeconds(60)
    $script:tray = [System.Windows.Forms.NotifyIcon]::new()
    $script:tray.Icon = [System.Drawing.SystemIcons]::Application
    $script:tray.Text = 'RadioLab Pro - starting'
    $script:tray.Visible = $true
    $menu = [System.Windows.Forms.ContextMenuStrip]::new()
    $open = $menu.Items.Add('Open workspace')
    $open.Enabled = $false
    $open.add_Click({ Open-Workspace })
    $exit = $menu.Items.Add('Stop host and exit')
    $exit.add_Click({
        if ($script:stopping) { return }
        if ([System.Windows.Forms.MessageBox]::Show('Stop the management host and its managed playout process? Independently started playout is not stopped.', 'RadioLab Pro', 'YesNo', 'Warning') -ne 'Yes') { return }
        try {
            $script:child.StandardInput.WriteLine('stop:' + $id)
            $script:child.StandardInput.Flush()
            $script:stopping = $true
            $script:warned = $false
            $script:deadline = [DateTime]::UtcNow.AddSeconds(30)
            $exit.Enabled = $false
            $open.Enabled = $false
            $script:tray.Text = 'RadioLab Pro - stopping'
        } catch { Show-Notice ('Stop request failed: ' + $_.Exception.Message) }
    })
    $script:tray.ContextMenuStrip = $menu
    $script:tray.add_DoubleClick({ if (-not $script:stopping) { Open-Workspace } })
    $script:timer = [System.Windows.Forms.Timer]::new()
    $script:timer.Interval = 500
    $script:timer.add_Tick({
        if ($script:child.HasExited) {
            $script:timer.Stop()
            if (-not $script:stopping -or $script:child.ExitCode -ne 0) {
                Show-Notice ('Management host exited (code ' + $script:child.ExitCode + '). Check desktop-host.log in the station data folder. A detached playout worker may still be active.')
            }
            [System.Windows.Forms.Application]::ExitThread()
            return
        }
        if (-not $script:origin -and -not $script:stopping -and (Test-Path -LiteralPath $script:readyFile -PathType Leaf)) {
            try {
                $ready = Get-Content -LiteralPath $script:readyFile -Raw | ConvertFrom-Json
                $uri = [Uri]$ready.origin
                if ($ready.id -ne $id -or $ready.pid -ne $script:child.Id -or -not $uri.IsAbsoluteUri -or ($uri.Scheme -ne 'https' -and ($uri.Scheme -ne 'http' -or $uri.Host -ne '127.0.0.1'))) { throw 'Invalid host readiness response.' }
                $script:origin = $uri.AbsoluteUri
                $script:tray.Text = 'RadioLab Pro - workspace ready'
                $open.Enabled = $true
                Open-Workspace
            } catch { if (-not $script:warned) { $script:warned = $true; Show-Notice $_.Exception.Message } }
        }
        if ((-not $script:origin -or $script:stopping) -and -not $script:warned -and [DateTime]::UtcNow -gt $script:deadline) {
            $script:warned = $true
            Show-Notice 'The host has not acknowledged startup or shutdown within the expected interval. Check desktop-host.log. No process will be force-terminated.'
        }
    })
    $script:timer.Start()
    [System.Windows.Forms.Application]::Run()
} catch { Show-Notice $_.Exception.Message }
finally {
    if ($script:timer) { $script:timer.Dispose() }
    if ($script:tray) { $script:tray.Visible = $false; $script:tray.Dispose() }
    if ($script:child) {
        if ($script:child.HasExited -and $script:readyFile) { Remove-Item -LiteralPath $script:readyFile -Force -ErrorAction SilentlyContinue }
        $script:child.Dispose()
    }
    if ($owned) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
