# Connects this Windows computer with the Emberjar hub at __HUB__
# Puts the program into %LOCALAPPDATA%\Programs, pairs it and starts it. Needs no administrator.
& {
    $Hub = '__HUB__'; $Code = '__CODE__'; $App = '__APP__'; $Sha256 = '__X64__'
    $ErrorActionPreference = 'Stop'
    $ProgressPreference = 'SilentlyContinue'
    [Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
    if (-not [Environment]::Is64BitOperatingSystem) { throw 'This needs 64-bit Windows 10 or 11.' }
    $programs = "$env:LOCALAPPDATA\Programs"
    $run = 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Run'
    if ($App -eq 'node') { $asset = 'emberjar-node-win-x64.exe'; $to = "$programs\EmberjarNode"; $name = 'emberjar-node'; $title = 'Emberjar node' }
    else { $asset = $name = 'LiveStatusTray'; $asset += '.exe'; $to = "$programs\LiveStatusTray"; $title = 'Live Status Tray' }
    $exe = Join-Path $to "$name.exe"
    if (-not $Sha256) { throw "The hub does not have $title yet. Look at its page under Settings, then make a new line." }
    # Never clear out a folder that is something else.
    if ((Test-Path $to) -and (Get-ChildItem $to -Force | Select-Object -First 1) -and -not (Test-Path $exe)) { throw "$to holds other files. Nothing was changed." }

    $work = Join-Path ([IO.Path]::GetTempPath()) ('emberjar-' + [Guid]::NewGuid().ToString('N').Substring(0, 8))
    New-Item -ItemType Directory $work | Out-Null
    try {
        Write-Host "Downloading $title from your hub..."
        Invoke-WebRequest -UseBasicParsing "$Hub/dl/$asset" -OutFile "$work\new.exe"
        if ((Get-FileHash "$work\new.exe" -Algorithm SHA256).Hash -ne $Sha256) { throw 'The file is not the one expected. Nothing was changed.' }

        $old = @(Get-Process $name -ErrorAction SilentlyContinue | Where-Object { $App -ne 'node' -or $_.Path -eq $exe })
        if ($old) { $old | Stop-Process -Force; $old | Wait-Process -Timeout 10 -ErrorAction SilentlyContinue }
        New-Item -ItemType Directory -Force $to | Out-Null
        # Windows may hold on to the file for a moment after the program has ended.
        for ($try = 1; ; $try++) {
            try { Copy-Item "$work\new.exe" $exe -Force; break }
            catch { if ($try -ge 30) { throw "The old version is still in use, so it was not replaced. ($_)" }; Start-Sleep -Milliseconds 500 }
        }

        $pair = Start-Process $exe -ArgumentList '--pair', $Hub, $Code -Wait -PassThru -WindowStyle Hidden
        $isPaired = $pair.ExitCode -eq 0

        if ($App -eq 'node') {
            Set-ItemProperty $run -Name 'EmberjarNode' -Value "`"$exe`""
        } else {
            # The tray app does all the one without a window did.
            $other = "$programs\EmberjarNode"
            if (Test-Path "$other\emberjar-node.exe") {
                Get-Process emberjar-node -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq "$other\emberjar-node.exe" } | Stop-Process -Force
                Remove-ItemProperty $run -Name 'EmberjarNode' -ErrorAction SilentlyContinue
                Start-Sleep -Milliseconds 500
                Remove-Item $other -Recurse -Force -ErrorAction SilentlyContinue
            }
            $link = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath('Programs')) 'Live Status Tray.lnk'))
            $link.TargetPath = $exe; $link.WorkingDirectory = $to; $link.Save()
        }
        # By way of Explorer: started from here it would end with this terminal, where that ends all it started.
        Start-Process explorer.exe "`"$exe`""
        if ($isPaired) { Write-Host "Done. $env:COMPUTERNAME shows on $Hub within a few seconds." }
        else { Write-Warning "$title is installed, but the hub did not take the code. A code works once, for 15 minutes: make a new line on the hub's page." }
    } finally { Remove-Item $work -Recurse -Force -ErrorAction SilentlyContinue }
}
