<#
.SYNOPSIS
    One-command installer for TimeTag Studio on Windows.
    Downloads the latest GitHub Release (or main branch), checks/installs Python & FFmpeg,
    configures A/B auto-update slots, sets up an isolated venv, and creates shortcuts.
#>
[CmdletBinding()]
param(
    [string]$InstallDir = "$env:LOCALAPPDATA\TimeTagStudio",
    [string]$Repo = "frandj99/TimeTag-Studio",
    [switch]$NoDesktopShortcut
)

$ErrorActionPreference = "Stop"

function Write-Info($msg) { Write-Host "[TimeTag Studio] $msg" -ForegroundColor Cyan }
function Write-Ok($msg)   { Write-Host "[TimeTag Studio] $msg" -ForegroundColor Green }
function Write-Warn($msg) { Write-Host "[TimeTag Studio] $msg" -ForegroundColor Yellow }

function Refresh-Path {
    $machinePath = [System.Environment]::GetEnvironmentVariable("Path", "Machine")
    $userPath = [System.Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machinePath;$userPath"
}

function Find-PythonCmd {
    foreach ($candidate in @("python", "python3")) {
        $cmd = Get-Command $candidate -ErrorAction SilentlyContinue
        if ($cmd) {
            try {
                $verStr = & $cmd.Source -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')" 2>$null
                if ($verStr) {
                    $parts = $verStr.Trim().Split('.')
                    if ([int]$parts[0] -eq 3 -and [int]$parts[1] -ge 10) {
                        return @($cmd.Source)
                    }
                }
            } catch {}
        }
    }
    $pyLauncher = Get-Command "py" -ErrorAction SilentlyContinue
    if ($pyLauncher) {
        try {
            $exePath = & $pyLauncher.Source -3 -c "import sys; print(sys.executable if sys.version_info >= (3,10) else '')" 2>$null
            if ($exePath -and (Test-Path $exePath.Trim())) {
                return @($exePath.Trim())
            }
        } catch {}
    }
    return $null
}

Write-Info "Installing TimeTag Studio into: $InstallDir"

# 1. Ensure Python 3.10+
$pythonCmd = Find-PythonCmd
if (-not $pythonCmd) {
    Write-Warn "Python 3.10+ not found. Attempting installation via winget..."
    $winget = Get-Command "winget" -ErrorAction SilentlyContinue
    if (-not $winget) {
        throw "Python 3.10+ is required and winget is unavailable. Please install Python 3.12 from https://www.python.org/downloads/ and re-run."
    }
    & winget install -e --id Python.Python.3.12 --scope user --accept-package-agreements --accept-source-agreements
    Refresh-Path
    $pythonCmd = Find-PythonCmd
    if (-not $pythonCmd) {
        throw "Python installation finished, but python.exe is not yet on PATH. Open a new terminal and run this installer again."
    }
}
$pythonExe = $pythonCmd[0]
Write-Ok "Using Python: $pythonExe"

# 2. Ensure FFmpeg
$ffmpegCmd = Get-Command "ffmpeg" -ErrorAction SilentlyContinue
if (-not $ffmpegCmd) {
    Write-Warn "FFmpeg not found. Attempting installation via winget..."
    $winget = Get-Command "winget" -ErrorAction SilentlyContinue
    if ($winget) {
        try {
            & winget install -e --id Gyan.FFmpeg --accept-package-agreements --accept-source-agreements
            Refresh-Path
        } catch {
            Write-Warn "Could not auto-install FFmpeg via winget. Audio conversion and some codecs will require FFmpeg on PATH later."
        }
    } else {
        Write-Warn "FFmpeg not found and winget is unavailable. Install FFmpeg manually for audio conversion."
    }
} else {
    Write-Ok "FFmpeg found: $($ffmpegCmd.Source)"
}

# 3. Query GitHub Releases (fallback to main branch archive if no release exists yet)
$downloadUrl = $null
$releaseVersion = "2.4.0"
$apiUrl = "https://api.github.com/repos/$Repo/releases/latest"
$headers = @{ "User-Agent" = "TimeTag-Studio-Installer"; "Accept" = "application/vnd.github+json" }

try {
    Write-Info "Checking latest GitHub release for $Repo..."
    $rel = Invoke-RestMethod -Uri $apiUrl -Headers $headers -UseBasicParsing
    if ($rel.tag_name) {
        $releaseVersion = ($rel.tag_name -replace '^[vV]', '').Trim()
    }
    if ($rel.assets) {
        $zipAsset = $rel.assets | Where-Object { $_.name -match '\.zip$' -and $_.name -notmatch '-slot\.zip$' } | Select-Object -First 1
        if ($zipAsset -and $zipAsset.browser_download_url) {
            $downloadUrl = $zipAsset.browser_download_url
        }
    }
    if (-not $downloadUrl -and $rel.zipball_url) {
        $downloadUrl = $rel.zipball_url
    }
} catch {
    Write-Warn "No published GitHub Release found yet; falling back to main branch archive."
}

if (-not $downloadUrl) {
    $downloadUrl = "https://github.com/$Repo/archive/refs/heads/main.zip"
}

# 4. Download & unpack into A/B slot structure
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
$tmpDir = Join-Path ([System.IO.Path]::GetTempPath()) ("TimeTagInstall_" + [Guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null

try {
    $zipPath = Join-Path $tmpDir "timetag.zip"
    $extractDir = Join-Path $tmpDir "extracted"
    Write-Info "Downloading archive from GitHub..."
    Invoke-WebRequest -Uri $downloadUrl -Headers @{ "User-Agent" = "TimeTag-Studio-Installer" } -OutFile $zipPath -UseBasicParsing
    Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force

    $subDirs = Get-ChildItem -Path $extractDir -Directory
    if ($subDirs.Count -eq 1 -and -not (Test-Path (Join-Path $extractDir "app.py"))) {
        $contentRoot = $subDirs[0].FullName
    } else {
        $contentRoot = $extractDir
    }

    if (-not (Test-Path (Join-Path $contentRoot "app.py"))) {
        throw "Downloaded archive does not contain app.py."
    }

    $slotADir = Join-Path $InstallDir "slot_a"
    $slotBDir = Join-Path $InstallDir "slot_b"
    if (Test-Path $slotADir) { Remove-Item -Recurse -Force $slotADir }
    if (-not (Test-Path $slotBDir)) { New-Item -ItemType Directory -Force -Path $slotBDir | Out-Null }

    Copy-Item -Path $contentRoot -Destination $slotADir -Recurse -Force

    # Stamp version.json cleanly
    $verObj = @{ version = $releaseVersion; repo = $Repo }
    $verObj | ConvertTo-Json -Depth 3 | Set-Content -Path (Join-Path $slotADir "version.json") -Encoding UTF8

    # Copy top-level launcher.py
    $launcherSrc = Join-Path $slotADir "launcher.py"
    if (Test-Path $launcherSrc) {
        Copy-Item -Path $launcherSrc -Destination (Join-Path $InstallDir "launcher.py") -Force
    }

    # Initialize state.json if not present (preserving user history on re-install)
    $statePath = Join-Path $InstallDir "state.json"
    if (-not (Test-Path $statePath)) {
        $stateObj = @{
            active_slot = "slot_a"
            previous_slot = $null
            pending_slot = $null
            pending_version = $null
            pending_changelog = $null
            just_updated = $false
            just_updated_changelog = $null
            boot_pending_verification = $false
            last_checked_at = 0
        }
        $stateObj | ConvertTo-Json -Depth 4 | Set-Content -Path $statePath -Encoding UTF8
    }
} finally {
    if (Test-Path $tmpDir) { Remove-Item -Recurse -Force $tmpDir -ErrorAction SilentlyContinue }
}

# 5. Create isolated Python virtual environment & install requirements
$venvDir = Join-Path $InstallDir "venv"
if (-not (Test-Path (Join-Path $venvDir "Scripts\python.exe"))) {
    Write-Info "Creating Python virtual environment..."
    & $pythonExe -m venv $venvDir
}

$venvPython = Join-Path $venvDir "Scripts\python.exe"
$venvPythonW = Join-Path $venvDir "Scripts\pythonw.exe"
if (-not (Test-Path $venvPythonW)) { $venvPythonW = $venvPython }

Write-Info "Installing Python dependencies..."
& $venvPython -m pip install --upgrade pip --quiet
& $venvPython -m pip install -r (Join-Path $InstallDir "slot_a\requirements.txt")

# 6. Create Start Menu & Desktop shortcuts targeting launcher.py
$launcherTarget = Join-Path $InstallDir "launcher.py"
$iconPath = Join-Path $InstallDir "slot_a\icons\TimeTag_Logo.ico"
if (-not (Test-Path $iconPath)) { $iconPath = Join-Path $InstallDir "slot_a\icons\app_icon.ico" }

$ws = New-Object -ComObject WScript.Shell

$startMenuDir = Join-Path $env:APPDATA "Microsoft\Windows\Start Menu\Programs"
if (Test-Path $startMenuDir) {
    $smLnk = $ws.CreateShortcut((Join-Path $startMenuDir "TimeTag Studio.lnk"))
    $smLnk.TargetPath = $venvPythonW
    $smLnk.Arguments = "`"$launcherTarget`""
    $smLnk.WorkingDirectory = $InstallDir
    if (Test-Path $iconPath) { $smLnk.IconLocation = "$iconPath,0" }
    $smLnk.Description = "TimeTag Studio Audio Metadata & Library Manager"
    $smLnk.Save()
    Write-Ok "Created Start Menu shortcut."
}

if (-not $NoDesktopShortcut) {
    $desktopDir = [Environment]::GetFolderPath("Desktop")
    if ($desktopDir -and (Test-Path $desktopDir)) {
        $dtLnk = $ws.CreateShortcut((Join-Path $desktopDir "TimeTag Studio.lnk"))
        $dtLnk.TargetPath = $venvPythonW
        $dtLnk.Arguments = "`"$launcherTarget`""
        $dtLnk.WorkingDirectory = $InstallDir
        if (Test-Path $iconPath) { $dtLnk.IconLocation = "$iconPath,0" }
        $dtLnk.Description = "TimeTag Studio Audio Metadata & Library Manager"
        $dtLnk.Save()
        Write-Ok "Created Desktop shortcut."
    }
}

Write-Ok "TimeTag Studio v$releaseVersion installed cleanly!"
Write-Info "Launch from the Start Menu, Desktop, or run: `"$venvPythonW`" `"$launcherTarget`""
