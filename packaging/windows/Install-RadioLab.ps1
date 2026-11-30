# Per-user installation. Run from a trusted, extracted package.
$ErrorActionPreference = 'Stop'
$source = Join-Path $PSScriptRoot 'payload'
$root = Join-Path $env:LOCALAPPDATA 'RadioLabProApp'
$stage = $root + '.install-' + [Guid]::NewGuid().ToString('N')
$desktop = Join-Path ([Environment]::GetFolderPath('Desktop')) 'RadioLab Pro.lnk'
$menu = Join-Path ([Environment]::GetFolderPath('Programs')) 'RadioLab Pro.lnk'
$mutex = [System.Threading.Mutex]::new($false, 'Local\RadioLabPro.Desktop')
$owned = $false
$published = $false
$made = @()
try {
    try { $owned = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
    if (-not $owned) { throw 'Close the desktop launcher before installing.' }
    foreach ($path in @($root,$desktop,$menu)) {
        if (Test-Path -LiteralPath $path) { throw "Existing installation or shortcut: $path. Uninstall first." }
    }
    foreach ($path in @('installation.json','Launch-RadioLab.ps1','runtime\node\node.exe','runtime\ffmpeg\bin\ffmpeg.exe','runtime\ffmpeg\bin\ffprobe.exe','runtime\ffmpeg\bin\ffplay.exe','apps\server\desktop-host.mjs')) {
        if (-not (Test-Path -LiteralPath (Join-Path $source $path) -PathType Leaf)) { throw "Incomplete package: $path" }
    }
    $marker = Get-Content -LiteralPath (Join-Path $source 'installation.json') -Raw | ConvertFrom-Json
    if ($marker.product -ne 'RadioLab Pro') { throw 'Invalid package marker.' }
    Copy-Item -LiteralPath $source -Destination $stage -Recurse
    Copy-Item -LiteralPath (Join-Path $PSScriptRoot 'Uninstall-RadioLab.ps1') -Destination $stage
    Move-Item -LiteralPath $stage -Destination $root
    $published = $true
    $shell = New-Object -ComObject WScript.Shell
    foreach ($path in @($desktop,$menu)) {
        $link = $shell.CreateShortcut($path)
        $link.TargetPath = Join-Path $PSHOME 'powershell.exe'
        $link.Arguments = '-NoProfile -STA -WindowStyle Hidden -ExecutionPolicy RemoteSigned -File "' + (Join-Path $root 'Launch-RadioLab.ps1') + '"'
        $link.WorkingDirectory = $root
        $link.Description = 'RadioLab Pro station management'
        $link.Save()
        $made += $path
    }
    Write-Host "RadioLab Pro $($marker.version) installed. Open the desktop or Start Menu shortcut."
    Write-Host 'Station data remains separate from the installed application.'
} catch {
    foreach ($path in $made) { Remove-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue }
    if ($published) { Remove-Item -LiteralPath $root -Recurse -Force -ErrorAction SilentlyContinue }
    throw
} finally {
    if (Test-Path -LiteralPath $stage) { Remove-Item -LiteralPath $stage -Recurse -Force }
    if ($owned) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
