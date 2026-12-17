#!/usr/bin/env bash
set -euo pipefail

REPO="${TIMETAG_REPO:-frandj99/TimeTag-Studio}"
OS_NAME="$(uname -s)"

if [ "$OS_NAME" = "Darwin" ]; then
    INSTALL_DIR="${TIMETAG_INSTALL_DIR:-$HOME/Library/Application Support/TimeTagStudio}"
else
    INSTALL_DIR="${TIMETAG_INSTALL_DIR:-$HOME/.local/share/timetag-studio}"
fi

info() { printf '\033[1;36m[TimeTag Studio]\033[0m %s\n' "$1"; }
ok()   { printf '\033[1;32m[TimeTag Studio]\033[0m %s\n' "$1"; }
warn() { printf '\033[1;33m[TimeTag Studio]\033[0m %s\n' "$1"; }
err()  { printf '\033[1;31m[TimeTag Studio]\033[0m %s\n' "$1" >&2; exit 1; }

run_privileged() {
    if [ "$(id -u)" -eq 0 ]; then
        "$@"
    elif command -v sudo >/dev/null 2>&1; then
        sudo "$@"
    else
        err "Root privileges or sudo required to install system packages: $*"
    fi
}

install_system_deps() {
    if [ "$OS_NAME" = "Darwin" ]; then
        if ! command -v brew >/dev/null 2>&1; then
            warn "Homebrew not found; checking if python3 and ffmpeg are already present..."
        else
            command -v python3 >/dev/null 2>&1 || brew install python@3.12
            command -v ffmpeg  >/dev/null 2>&1 || brew install ffmpeg
        fi
        command -v python3 >/dev/null 2>&1 || err "Python 3.10+ is required on macOS. Install via Homebrew (brew install python@3.12) or python.org."
        return
    fi

    if [ "$OS_NAME" = "Linux" ]; then
        if command -v apt-get >/dev/null 2>&1; then
            info "Installing required packages via apt-get (Python 3, venv, FFmpeg, GTK/WebKit2GTK)..."
            run_privileged apt-get update -y
            if ! run_privileged apt-get install -y python3 python3-venv python3-pip python3-gi python3-gi-cairo gir1.2-gtk-3.0 gir1.2-webkit2-4.1 ffmpeg curl unzip; then
                run_privileged apt-get install -y python3 python3-venv python3-pip python3-gi python3-gi-cairo gir1.2-gtk-3.0 gir1.2-webkit2-4.0 ffmpeg curl unzip
            fi
        elif command -v dnf >/dev/null 2>&1; then
            info "Installing required packages via dnf..."
            run_privileged dnf install -y python3 python3-pip python3-gobject gtk3 webkit2gtk4.1 ffmpeg curl unzip || \
            run_privileged dnf install -y python3 python3-pip python3-gobject gtk3 webkit2gtk3 ffmpeg curl unzip
        elif command -v pacman >/dev/null 2>&1; then
            info "Installing required packages via pacman..."
            run_privileged pacman -Sy --noconfirm python python-pip python-gobject gtk3 webkit2gtk-4.1 ffmpeg curl unzip || \
            run_privileged pacman -Sy --noconfirm python python-pip python-gobject gtk3 webkit2gtk ffmpeg curl unzip
        elif command -v zypper >/dev/null 2>&1; then
            info "Installing required packages via zypper..."
            run_privileged zypper install -y python3 python3-pip python3-gobject gtk3 typelib-1_0-WebKit2-4_1 ffmpeg curl unzip || \
            run_privileged zypper install -y python3 python3-pip python3-gobject gtk3 typelib-1_0-WebKit2-4_0 ffmpeg curl unzip
        else
            warn "Unsupported Linux package manager. Please ensure python3, venv, pip, ffmpeg, GTK3, WebKit2GTK, curl, and unzip are installed."
        fi
    else
        err "Unsupported OS: $OS_NAME"
    fi
}

info "Preparing environment for $OS_NAME..."
install_system_deps

PYTHON_BIN="$(command -v python3 || true)"
[ -n "$PYTHON_BIN" ] || err "python3 not found in PATH."
command -v curl >/dev/null 2>&1 || err "curl is required."
command -v unzip >/dev/null 2>&1 || err "unzip is required."

# Check Python version >= 3.10
"$PYTHON_BIN" -c "import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)" \
    || err "Python 3.10+ is required (found $("$PYTHON_BIN" --version 2>&1))."

# Fetch latest GitHub Release info via python3 (avoids fragile grep/jq dependencies)
TMP_DIR="$(mktemp -d)"
cleanup() { rm -rf "$TMP_DIR"; }
trap cleanup EXIT

info "Checking latest GitHub release for $REPO..."
RELEASE_META="$("$PYTHON_BIN" - "$REPO" << 'PYEOF'
import sys, json, urllib.request, urllib.error

repo = sys.argv[1]
api_url = f"https://api.github.com/repos/{repo}/releases/latest"
req = urllib.request.Request(api_url, headers={"User-Agent": "TimeTag-Studio-Installer", "Accept": "application/vnd.github+json"})
version = "2.4.0"
dl_url = f"https://github.com/{repo}/archive/refs/heads/main.zip"
try:
    with urllib.request.urlopen(req, timeout=15) as res:
        data = json.loads(res.read().decode("utf-8"))
    tag = str(data.get("tag_name") or "").strip()
    if tag:
        version = tag.lstrip("vV")
    chosen = None
    for asset in data.get("assets") or []:
        aname = str(asset.get("name") or "").lower()
        if aname.endswith(".zip") and "-slot.zip" not in aname and asset.get("browser_download_url"):
            chosen = asset["browser_download_url"]
            break
    dl_url = chosen or data.get("zipball_url") or dl_url
except Exception:
    pass
print(version)
print(dl_url)
PYEOF
)"

RELEASE_VERSION="$(printf '%s\n' "$RELEASE_META" | sed -n '1p')"
DOWNLOAD_URL="$(printf '%s\n' "$RELEASE_META" | sed -n '2p')"

ZIP_PATH="$TMP_DIR/timetag.zip"
EXTRACT_DIR="$TMP_DIR/extracted"
mkdir -p "$EXTRACT_DIR"

info "Downloading $DOWNLOAD_URL..."
curl -fsSL -A "TimeTag-Studio-Installer" "$DOWNLOAD_URL" -o "$ZIP_PATH"
unzip -q "$ZIP_PATH" -d "$EXTRACT_DIR"

CONTENT_ROOT="$EXTRACT_DIR"
if [ ! -f "$CONTENT_ROOT/app.py" ]; then
    FIRST_DIR="$(find "$EXTRACT_DIR" -mindepth 1 -maxdepth 1 -type d | head -n 1 || true)"
    if [ -n "$FIRST_DIR" ] && [ -f "$FIRST_DIR/app.py" ]; then
        CONTENT_ROOT="$FIRST_DIR"
    fi
fi
[ -f "$CONTENT_ROOT/app.py" ] || err "Downloaded archive does not contain app.py."

info "Installing into A/B slot directory: $INSTALL_DIR"
mkdir -p "$INSTALL_DIR/slot_b"
rm -rf "$INSTALL_DIR/slot_a"
mkdir -p "$INSTALL_DIR/slot_a"
cp -R "$CONTENT_ROOT/." "$INSTALL_DIR/slot_a/"

cat > "$INSTALL_DIR/slot_a/version.json" << EOF
{
  "version": "$RELEASE_VERSION",
  "repo": "$REPO"
}
EOF

if [ -f "$INSTALL_DIR/slot_a/launcher.py" ]; then
    cp "$INSTALL_DIR/slot_a/launcher.py" "$INSTALL_DIR/launcher.py"
fi

if [ ! -f "$INSTALL_DIR/state.json" ]; then
    cat > "$INSTALL_DIR/state.json" << 'EOF'
{
  "active_slot": "slot_a",
  "previous_slot": null,
  "pending_slot": null,
  "pending_version": null,
  "pending_changelog": null,
  "just_updated": false,
  "just_updated_changelog": null,
  "boot_pending_verification": false,
  "last_checked_at": 0
}
EOF
fi

# Create Python virtual environment
VENV_DIR="$INSTALL_DIR/venv"
if [ ! -x "$VENV_DIR/bin/python" ]; then
    info "Creating Python virtual environment..."
    if [ "$OS_NAME" = "Linux" ]; then
        "$PYTHON_BIN" -m venv --system-site-packages "$VENV_DIR"
    else
        "$PYTHON_BIN" -m venv "$VENV_DIR"
    fi
fi

info "Installing Python dependencies..."
"$VENV_DIR/bin/python" -m pip install --upgrade pip --quiet
"$VENV_DIR/bin/python" -m pip install -r "$INSTALL_DIR/slot_a/requirements.txt"

# CLI launcher script in ~/.local/bin/timetag-studio
BIN_DIR="$HOME/.local/bin"
mkdir -p "$BIN_DIR"
cat > "$BIN_DIR/timetag-studio" << EOF
#!/usr/bin/env bash
exec "$VENV_DIR/bin/python" "$INSTALL_DIR/launcher.py" "\$@"
EOF
chmod +x "$BIN_DIR/timetag-studio"

# Desktop / App integration
if [ "$OS_NAME" = "Linux" ]; then
    APP_DIR="$HOME/.local/share/applications"
    mkdir -p "$APP_DIR"
    cat > "$APP_DIR/timetag-studio.desktop" << EOF
[Desktop Entry]
Name=TimeTag Studio
Comment=High-Performance Audio Metadata & Library Manager
Exec=$BIN_DIR/timetag-studio %F
Icon=$INSTALL_DIR/slot_a/icons/Selection.svg
Terminal=false
Type=Application
Categories=AudioVideo;Audio;Music;
MimeType=audio/mpeg;audio/flac;audio/wav;audio/mp4;audio/ogg;audio/aac;
EOF
    command -v update-desktop-database >/dev/null 2>&1 && update-desktop-database "$APP_DIR" >/dev/null 2>&1 || true
    ok "Created desktop entry in $APP_DIR/timetag-studio.desktop"
elif [ "$OS_NAME" = "Darwin" ]; then
    APP_BUNDLE="$HOME/Applications/TimeTag Studio.app"
    mkdir -p "$APP_BUNDLE/Contents/MacOS"
    cat > "$APP_BUNDLE/Contents/Info.plist" << 'EOF'
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>CFBundleName</key>
    <string>TimeTag Studio</string>
    <key>CFBundleDisplayName</key>
    <string>TimeTag Studio</string>
    <key>CFBundleIdentifier</key>
    <string>com.frandj99.timetagstudio</string>
    <key>CFBundleExecutable</key>
    <string>TimeTagStudio</string>
    <key>CFBundlePackageType</key>
    <string>APPL</string>
</dict>
</plist>
EOF
    cat > "$APP_BUNDLE/Contents/MacOS/TimeTagStudio" << EOF
#!/usr/bin/env bash
exec "$VENV_DIR/bin/python" "$INSTALL_DIR/launcher.py" "\$@"
EOF
    chmod +x "$APP_BUNDLE/Contents/MacOS/TimeTagStudio"
    ok "Created macOS app bundle at $APP_BUNDLE"
fi

ok "TimeTag Studio v$RELEASE_VERSION installed cleanly!"
info "Run 'timetag-studio' (make sure $BIN_DIR is in your PATH) or launch from your Applications menu."
