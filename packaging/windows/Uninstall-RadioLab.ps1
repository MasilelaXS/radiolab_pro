# Removes installed program and shortcuts only; retains all station data.
$ErrorActionPreference = 'Stop'
$root = Join-Path $env:LOCALAPPDATA 'RadioLabProApp'
$node = Join-Path $root 'runtime\node\node.exe'
$marker = Join-Path $root 'installation.json'
$mutex = [System.Threading.Mutex]::new($false, 'Local\RadioLabPro.Desktop')
$owned = $false
try {
    try { $owned = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $owned = $true }
    if (-not $owned) { throw 'Stop the host and close the tray launcher before uninstalling.' }
    if (-not (Test-Path -LiteralPath $marker -PathType Leaf)) { throw 'RadioLab Pro installation marker not found.' }
    if ((Get-Content -LiteralPath $marker -Raw | ConvertFrom-Json).product -ne 'RadioLab Pro') { throw 'Invalid installation marker.' }
    foreach ($p in (Get-CimInstance Win32_Process -Filter "Name = 'node.exe'")) {
        if ($p.ExecutablePath -and $p.ExecutablePath -ieq $node) { throw 'Installed RadioLab Pro runtime is still active. Stop it before uninstalling.' }
    }
    if ((Read-Host 'Verify all playout and host processes are stopped. Type REMOVE to uninstall the application (station data is retained)') -cne 'REMOVE') { return }
    Set-Location $env:LOCALAPPDATA
    Remove-Item -LiteralPath $root -Recurse -Force
    foreach ($folder in @([Environment]::GetFolderPath('Desktop'),[Environment]::GetFolderPath('Programs'))) {
        $link = Join-Path $folder 'RadioLab Pro.lnk'
        if (Test-Path -LiteralPath $link) { Remove-Item -LiteralPath $link -Force }
    }
    Write-Host 'Application removed. Station data and saved preferences were retained.'
} finally {
    if ($owned) { $mutex.ReleaseMutex() }
    $mutex.Dispose()
}
