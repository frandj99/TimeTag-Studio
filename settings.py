import os
import sys
import json
import copy


def get_data_dir():
    """Returns persistent user data directory (TIMETAG_APP_HOME, frozen per-user dir, or dev script dir)."""
    app_home = os.environ.get("TIMETAG_APP_HOME", "").strip()
    if app_home:
        abs_home = os.path.abspath(app_home)
        os.makedirs(abs_home, exist_ok=True)
        return abs_home
    if getattr(sys, "frozen", False):
        if sys.platform == "win32":
            base = os.environ.get("LOCALAPPDATA") or os.path.expanduser("~")
            data_dir = os.path.join(base, "TimeTagStudio")
        elif sys.platform == "darwin":
            data_dir = os.path.expanduser("~/Library/Application Support/TimeTagStudio")
        else:
            xdg = os.environ.get("XDG_DATA_HOME") or os.path.expanduser("~/.local/share")
            data_dir = os.path.join(xdg, "timetag-studio")
        os.makedirs(data_dir, exist_ok=True)
        return data_dir
    return os.path.dirname(os.path.abspath(__file__))


CONFIG_FILE = os.path.join(get_data_dir(), "settings.json")

DEFAULT_SETTINGS = {
    "flac_path": "",
    "wav_path": "",
    "move_flac_enabled": True,
    "move_wav_enabled": True,
    "auto_extended_comment": True,
    "optimize_artwork_on_save": True,
    "rename_pattern": "artist_title",
    "title_case_exceptions": [
        "EDMMARO", "YuB", "GIORGIONE",
        "VIP", "RMX", "B2B", "DJ", "MC", "ID", "EP", "LP", "OST",
        "II", "III", "IV", "VI", "VII", "VIII", "IX", "XI", "XII"
    ],
    "custom_genres": [
        {"name": "Hard Techno", "code": "HardTechno", "icon": "fa-radiation", "color": "chip-red"},
        {"name": "Hardstyle", "code": "HardStyle", "icon": "fa-skull-crossbones", "color": "chip-orange"},
        {"name": "Drum & Bass", "code": "DnB", "icon": "fa-drum", "color": "chip-violet"}
    ],
    "window_width": 1380,
    "window_height": 860,
    "window_x": None,
    "window_y": None,
    "table_columns": None,
    "blurred_artwork_bg": True,
    "ambient_intensity": 75,
    "tag_panel_width": 360
}


def ensure_settings_file():
    """Creates settings.json with clean defaults on first run if missing."""
    if not os.path.exists(CONFIG_FILE):
        try:
            parent = os.path.dirname(CONFIG_FILE)
            if parent:
                os.makedirs(parent, exist_ok=True)
            with open(CONFIG_FILE, 'w', encoding='utf-8') as f:
                json.dump(DEFAULT_SETTINGS, f, indent=2)
        except Exception as e:
            print("Notice: Could not create default settings.json:", e)


def load_settings():
    defaults = copy.deepcopy(DEFAULT_SETTINGS)
    if os.path.exists(CONFIG_FILE):
        try:
            with open(CONFIG_FILE, 'r', encoding='utf-8') as f:
                data = json.load(f)
                return {**defaults, **data}
        except Exception:
            pass
    else:
        ensure_settings_file()
    return defaults

def save_settings(settings_dict):
    try:
        current = load_settings()
        current.update(settings_dict)
        with open(CONFIG_FILE, 'w', encoding='utf-8') as f:
            json.dump(current, f, indent=2)
        return True
    except Exception as e:
        print("Error saving settings:", e)
        return False
