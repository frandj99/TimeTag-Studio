<div align="center">
  <img src="web/icons/logo512.png" width="128" alt="TimeTag Studio Logo" />
  <h1>TimeTag Studio</h1>
  <p><strong>High-performance desktop audio metadata editor, library organizer, and acoustic inspector built for DJs and music collectors.</strong></p>
  <p>
    <a href="https://github.com/frandj99/TimeTag-Studio/releases/latest">
      <img src="https://img.shields.io/github/v/release/frandj99/TimeTag-Studio?style=for-the-badge&color=3b82f6" alt="Latest Release" />
    </a>
    <a href="LICENSE">
      <img src="https://img.shields.io/badge/License-GPLv3-blue?style=for-the-badge" alt="License: GPL-3.0" />
    </a>
    <img src="https://img.shields.io/badge/Platform-Windows%20%7C%20macOS%20%7C%20Linux-0ea5e9?style=for-the-badge" alt="Platforms" />
  </p>
</div>

---

## Screenshots

<p align="center">
  <img src="docs/screenshots/main-view.jpg" alt="TimeTag Studio Main Workspace" width="100%" />
</p>

<table>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/context-menu-player.jpg" alt="Quick Actions & Waveform Preview Player" />
      <br />
      <sub><strong>Quick Actions &amp; Waveform Preview Player</strong> — Right-click context menu, Smart Fix, conversion &amp; HTTP-range waveform playback</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/linked-pairs.jpg" alt="Auto-Linked FLAC & MP3 Pairs" />
      <br />
      <sub><strong>Auto-Linked FLAC &amp; MP3 Pairs</strong> — Synchronized multi-format editing &amp; dynamic Material You artwork theming</sub>
    </td>
  </tr>
  <tr>
    <td align="center" width="50%">
      <img src="docs/screenshots/extended-tags.jpg" alt="Extended Tags & Cover Art Inspector" />
      <br />
      <sub><strong>Extended Tags &amp; Cover Art Inspector</strong> — Full raw tag table, multi-value editing &amp; artwork optimization</sub>
    </td>
    <td align="center" width="50%">
      <img src="docs/screenshots/settings-modal.jpg" alt="Settings, Custom Badges & Auto-Updater" />
      <br />
      <sub><strong>Settings, Custom Badges &amp; Auto-Updater</strong> — Output folders, Explorer integration, custom genre badges &amp; GitHub update checks</sub>
    </td>
  </tr>
</table>

---

## Features

- **Full Multi-Format Tag Editing**: Read and write MP3 (ID3v2.3/v1), FLAC, WAV, M4A/ALAC, AAC, OGG, and Opus cleanly via Mutagen while keeping DJ cue/beatgrid binary frames intact.
- **Auto-Linked Track Pairs**: Automatically pairs matching tracks across formats (e.g. `.mp3` + `.flac`) so edits sync together in one step.
- **Smart Fix (01-Fixtag)**: Cleans titles, artists, album tags, publishers, track numbering (Radio `1/2`, Extended `2/2`, Instrumental `3/3`, Bootleg `1/1`), comments, and artwork automatically.
- **Extended Mix Auto-Tagger**: Copies metadata & cover art from a Radio Edit onto Extended / Instrumental / Club Mix versions with one drag & drop.
- **Apple Music Cover Finder**: Search high-resolution album artwork and auto-optimize covers cleanly (`< 1400x1400` JPEG Front Cover).
- **Spek Acoustic Spectrogram**: Built-in spectrogram viewer (miniaudio + SciPy + Matplotlib, with FFmpeg fallback) to verify true audio bitrate & frequency cutoffs.
- **Waveform Preview Player**: Material You dynamically themed audio preview bar with smooth HTTP 206 byte-range seeking.
- **Batch Rename, Extended Tags & Audio Conversion**: Pattern-based renaming, full raw Extended Tags inspector, and FFmpeg MP3/FLAC conversion.
- **Seamless A/B Slot Auto-Updater**: Stages new GitHub Releases silently into the inactive slot (`slot_a` / `slot_b`), activates on next launch with automatic crash rollback, and shows a **What's New** release-notes popup.

---

## Download & Install

### Native Installers (Recommended)

Pre-built standalone packages are published automatically on the [**Latest GitHub Release**](https://github.com/frandj99/TimeTag-Studio/releases/latest):

| Platform | Package | Notes |
| --- | --- | --- |
| **Windows** | `TimeTagStudio-Setup-<version>-Windows.exe` | Per-user Inno Setup installer with A/B slot auto-updates & Start Menu / Desktop shortcuts |
| **macOS** | `TimeTagStudio-<version>-macOS-arm64.dmg` | Drag **TimeTag Studio.app** into **Applications** |
| **Linux (Debian/Ubuntu)** | `TimeTagStudio-<version>-Linux-amd64.deb` | Install with `sudo apt install ./TimeTagStudio-<version>-Linux-amd64.deb` |
| **Linux (Portable)** | `TimeTagStudio-<version>-Linux-x86_64.tar.gz` | Extract and run `./TimeTagStudio/TimeTagStudio` |

> **Unsigned open-source binary note**: Because these community builds are not code-signed with paid commercial certificates:
> - **Windows**: SmartScreen may show *"More info → Run anyway"*.
> - **macOS**: Gatekeeper may require *Right-click → Open* on first launch, or clearing the download quarantine flag in Terminal:
>   ```bash
>   xattr -cr "/Applications/TimeTag Studio.app"
>   ```
> - If an app ever fails to start, a diagnostic `crash.log` is written to `~/Library/Application Support/TimeTagStudio/crash.log` (macOS) or `%LOCALAPPDATA%\TimeTagStudio\crash.log` (Windows).

---

### One-Command Script Installers

Prefer an automated Python source install with built-in A/B updates across all OSes?

#### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/frandj99/TimeTag-Studio/main/install.ps1 | iex
```

Automatically checks/installs Python 3.12+ and FFmpeg (via `winget`), creates an isolated virtual environment, configures A/B update slots, and adds Start Menu & Desktop shortcuts.

#### macOS & Linux

```bash
curl -fsSL https://raw.githubusercontent.com/frandj99/TimeTag-Studio/main/install.sh | bash
```

Installs required system packages (Python 3, venv/pip, FFmpeg, plus GTK3/WebKit2GTK on Linux via `apt`, `dnf`, `pacman`, or `zypper`), sets up A/B slots, and creates a `timetag-studio` launcher command and desktop/app entry.

---

### Running From Source (Dev Mode)

Requirements: **Python 3.10+** and **FFmpeg** on `PATH` (for audio conversion).

```bash
git clone https://github.com/frandj99/TimeTag-Studio.git
cd TimeTag-Studio
pip install -r requirements.txt
python app.py
```

On first launch, a clean `settings.json` is automatically generated with default options.

---

## How the A/B Auto-Updater Works

When installed via the Windows `.exe` installer, `install.ps1`, or `install.sh`, TimeTag Studio uses an A/B slot layout:

- `slot_a/` & `slot_b/` hold interchangeable copies of the application.
- `settings.json` and runtime caches are stored separately so your preferences are never overwritten during updates.
- On launch, the app checks **GitHub Releases** (`frandj99/TimeTag-Studio`) in the background and stages any newer release (matching your install type: frozen Windows slot binary or source archive) into the inactive slot.
- On the next launch, the launcher promotes the new slot, marks it healthy once the UI window appears, and displays a one-time **TimeTag Studio Updated** changelog modal. If a new build fails to start cleanly, it rolls back automatically to the previous healthy slot.

---

## Credits

- **Created by**: [frandj99](https://github.com/frandj99) & Gemini
- **Logo design**: Mirco Magnani

## License

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see the [LICENSE](LICENSE) file for details.
