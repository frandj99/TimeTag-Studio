import os
import sys
try:
    import winreg
except ImportError:
    winreg = None
import ctypes
import subprocess

APP_TITLE = "Open with TimeTag Studio"
EXTENSIONS = [".mp3", ".flac", ".wav", ".m4a", ".alac", ".aac", ".ogg", ".opus"]

def get_app_py_path():
    app_home = os.environ.get("TIMETAG_APP_HOME", "").strip()
    if app_home:
        abs_home = os.path.abspath(app_home)
        launcher_exe = os.path.join(abs_home, "launcher.exe")
        if os.path.isfile(launcher_exe):
            return launcher_exe
        launcher_py = os.path.join(abs_home, "launcher.py")
        if os.path.isfile(launcher_py):
            return launcher_py
    if getattr(sys, "frozen", False):
        return sys.executable
    base_dir = os.path.dirname(os.path.abspath(__file__))
    return os.path.join(base_dir, "app.py")

def get_launcher_exe():
    python_dir = os.path.dirname(sys.executable)
    pythonw = os.path.join(python_dir, "pythonw.exe")
    return pythonw if os.path.exists(pythonw) else sys.executable

def get_command_string():
    target = get_app_py_path()
    if target.lower().endswith(".exe"):
        return f'"{target}" "%1"'
    launcher = get_launcher_exe()
    return f'"{launcher}" "{target}" "%1"'

def get_sendto_shortcut_path():
    appdata = os.environ.get('APPDATA', '')
    if not appdata:
        return None
    sendto_dir = os.path.join(appdata, r'Microsoft\Windows\SendTo')
    if not os.path.exists(sendto_dir):
        return None
    return os.path.join(sendto_dir, "TimeTag Studio.lnk")

def get_icon_source():
    app_dir = getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(__file__)))
    ico_path = os.path.join(app_dir, "icons", "TimeTag_Logo.ico")
    if os.path.exists(ico_path):
        return ico_path
    fallback_ico = os.path.join(app_dir, "icons", "app_icon.ico")
    if os.path.exists(fallback_ico):
        return fallback_ico
    return sys.executable

def manage_sendto_shortcut(create=True):
    lnk_path = get_sendto_shortcut_path()
    if not lnk_path:
        return
    if not create:
        if os.path.exists(lnk_path):
            try:
                os.remove(lnk_path)
            except Exception:
                pass
        return

    launcher_exe = get_launcher_exe()
    app_py = get_app_py_path()
    work_dir = os.path.dirname(app_py)
    icon_source = get_icon_source()

    ps_script = (
        f"$ws = New-Object -ComObject WScript.Shell; "
        f"$s = $ws.CreateShortcut('{lnk_path}'); "
        f"$s.TargetPath = '{launcher_exe}'; "
        f"$s.Arguments = '`\"{app_py}`\"'; "
        f"$s.WorkingDirectory = '{work_dir}'; "
        f"$s.IconLocation = '{icon_source},0'; "
        f"$s.Save()"
    )
    try:
        subprocess.run(["powershell", "-NoProfile", "-NonInteractive", "-Command", ps_script],
                       check=False, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                       creationflags=0x08000000)
    except Exception as e:
        print("Notice: SendTo shortcut creation error:", e)

def notify_shell_change():
    """Notifies Windows Explorer that file associations have changed so it refreshes menus."""
    try:
        SHCNE_ASSOCCHANGED = 0x08000000
        SHCNF_IDLIST = 0x0000
        ctypes.windll.shell32.SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST, None, None)
    except Exception as e:
        print("Notice: SHChangeNotify failed:", e)

def get_associated_progids(ext):
    """Finds any registered ProgIDs for the file extension (e.g. Winamp.File.M4A, AIMP.AssocFile.M4A)."""
    progids = set()
    for root in (winreg.HKEY_CURRENT_USER, winreg.HKEY_CLASSES_ROOT):
        try:
            with winreg.OpenKey(root, ext, 0, winreg.KEY_READ) as k:
                val, _ = winreg.QueryValueEx(k, '')
                if val:
                    progids.add(val)
        except OSError:
            pass
    uc = f"Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\FileExts\\{ext}\\UserChoice"
    try:
        with winreg.OpenKey(winreg.HKEY_CURRENT_USER, uc, 0, winreg.KEY_READ) as k:
            val, _ = winreg.QueryValueEx(k, 'ProgId')
            if val:
                progids.add(val)
    except OSError:
        pass
    return list(progids)

def get_keys_to_manage():
    """
    Returns all registry key paths where context menu verbs must be managed:
      1. SystemFileAssociations (global extension association)
      2. Direct extension classes (.m4a, .mp3, etc.)
      3. App-specific ProgIDs (Winamp, AIMP, VLC, etc.)
      4. Folder / Directory classes
    """
    keys = []
    for ext in EXTENSIONS:
        keys.append(f"Software\\Classes\\SystemFileAssociations\\{ext}\\shell\\TimeTagStudio")
        keys.append(f"Software\\Classes\\{ext}\\shell\\TimeTagStudio")
        for progid in get_associated_progids(ext):
            keys.append(f"Software\\Classes\\{progid}\\shell\\TimeTagStudio")
    keys.append("Software\\Classes\\Directory\\shell\\TimeTagStudio")
    keys.append("Software\\Classes\\Directory\\Background\\shell\\TimeTagStudio")

    # Preserve order and deduplicate
    seen = set()
    unique = []
    for k in keys:
        if k not in seen:
            seen.add(k)
            unique.append(k)
    return unique

def is_context_menu_registered():
    """Checks if primary extensions are registered."""
    if sys.platform != 'win32' or winreg is None:
        return False
    for ext in EXTENSIONS:
        key_path = f"Software\\Classes\\SystemFileAssociations\\{ext}\\shell\\TimeTagStudio"
        try:
            with winreg.OpenKey(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_READ):
                pass
        except OSError:
            return False
    return True

def register_context_menu():
    if sys.platform != 'win32' or winreg is None:
        return False, "Windows context menu registration is only supported on Windows."
    cmd_str = get_command_string()
    icon_exe = get_icon_source()
    keys = get_keys_to_manage()

    for key_path in keys:
        try:
            # Create shell\TimeTagStudio
            with winreg.CreateKey(winreg.HKEY_CURRENT_USER, key_path) as key:
                winreg.SetValueEx(key, "", 0, winreg.REG_SZ, APP_TITLE)
                winreg.SetValueEx(key, "Icon", 0, winreg.REG_SZ, icon_exe)

            # Create shell\TimeTagStudio\command
            with winreg.CreateKey(winreg.HKEY_CURRENT_USER, f"{key_path}\\command") as cmd_key:
                winreg.SetValueEx(cmd_key, "", 0, winreg.REG_SZ, cmd_str)
        except Exception as e:
            print(f"Error registering key {key_path}: {e}")
            return False, str(e)

    manage_sendto_shortcut(create=True)
    notify_shell_change()
    return True, "Successfully registered Windows context menu and SendTo shortcut for audio files and folders."

def unregister_context_menu():
    if sys.platform != 'win32' or winreg is None:
        return False, "Windows context menu registration is only supported on Windows."
    keys = get_keys_to_manage()
    for key_path in keys:
        try:
            # Delete command subkey first
            try:
                winreg.DeleteKey(winreg.HKEY_CURRENT_USER, f"{key_path}\\command")
            except OSError:
                pass
            # Delete main key
            winreg.DeleteKey(winreg.HKEY_CURRENT_USER, key_path)
        except OSError:
            pass
        except Exception as e:
            print(f"Error unregistering key {key_path}: {e}")

    manage_sendto_shortcut(create=False)
    notify_shell_change()
    return True, "Successfully removed Windows context menu and SendTo shortcut entries."

if __name__ == "__main__":
    if len(sys.argv) > 1 and sys.argv[1] == "--uninstall":
        ok, msg = unregister_context_menu()
        print(msg)
    else:
        ok, msg = register_context_menu()
        print(msg)
