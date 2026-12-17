# TimeTag Studio

High-performance desktop audio metadata editor, library organizer, and acoustic inspector built for DJs and music collectors.

## Features

- **Full Multi-Format Tag Editing**: MP3, FLAC, WAV, M4A/ALAC, AAC, OGG, and Opus via Mutagen.
- **Smart Fix (01-Fixtag)**: Cleans titles, artists, album tags, publishers, track numbering (Radio/Extended/Instrumental/Bootleg), comments, and artwork in one click.
- **Auto-Tagger (Radio -> Extended)**: Copies and adapts tags from a Radio Mix to its Extended version automatically.
- **Apple Music Cover Finder**: Search high-resolution album artwork and optimize covers cleanly (max 1400x1400 JPEG).
- **Spek Acoustic Spectrogram**: Built-in spectrogram viewer (miniaudio + SciPy + Matplotlib, with FFmpeg fallback) to verify true audio quality.
- **Waveform Preview Player**: Integrated Material You styled audio preview bar with HTTP 206 byte-range seeking and dynamic artwork theming.
- **Batch Rename, Extended Tags & Audio Conversion**: Full raw tag inspector, pattern-based file renaming, and FFmpeg format conversion.
- **Seamless A/B Slot Auto-Updater**: Checks GitHub Releases in the background, downloads updates into the inactive slot (`slot_a` / `slot_b`), switches atomically on next launch with automatic rollback on crash, and shows a **What's New** changelog modal.

---

## Quick Install

### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/frandj99/TimeTag-Studio/main/install.ps1 | iex
```

Automatically checks/installs Python 3.12+ and FFmpeg (via `winget`), creates an isolated virtual environment, configures A/B update slots, and adds Start Menu & Desktop shortcuts.

### macOS & Linux

```bash
curl -fsSL https://raw.githubusercontent.com/frandj99/TimeTag-Studio/main/install.sh | bash
```

Installs required system packages (Python 3, venv/pip, FFmpeg, plus GTK3/WebKit2GTK on Linux via `apt`, `dnf`, `pacman`, or `zypper`), sets up A/B slots, and creates a `timetag-studio` launcher command and desktop/app entry.

---

## Running From Source (Dev Mode)

Requirements: **Python 3.10+** and **FFmpeg** on `PATH`.

```bash
git clone https://github.com/frandj99/TimeTag-Studio.git
cd TimeTag-Studio
pip install -r requirements.txt
python app.py
```

On first launch, a clean `settings.json` is automatically generated with default options.

---

## How the A/B Auto-Updater Works

When installed via `install.ps1` or `install.sh`, TimeTag Studio runs inside an A/B slot layout:

- `slot_a/` & `slot_b/` hold interchangeable copies of the application code.
- `settings.json` and runtime caches live in the parent app directory so personal settings are preserved across updates.
- On launch, the app checks **GitHub Releases** (`frandj99/TimeTag-Studio`) in the background. When a newer release is published, it stages the release into the inactive slot and updates dependencies if `requirements.txt` changed.
- On the next launch, `launcher.py` switches to the new slot, marks it healthy once the UI opens, and displays a one-time **What's New** popup with the release notes. If the new version fails to start cleanly, `launcher.py` automatically rolls back to the previous slot.

---

## Credits

- **Created by**: [frandj99](https://github.com/frandj99) & Gemini
- **Logo design**: Mirco Magnani

## License

This project is licensed under the **GNU General Public License v3.0 (GPL-3.0)** — see the [LICENSE](LICENSE) file for details.
