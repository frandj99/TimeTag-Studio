import os
import sys
import ctypes
if sys.platform == 'win32':
    from ctypes import wintypes

# Set explicit Windows AppUserModelID so the Windows Taskbar associates the window
# with TimeTag Studio instead of the default Python interpreter icon.
if sys.platform == 'win32':
    try:
        myappid = 'TimeTagStudio.TagEditor.1.0'
        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(myappid)
    except Exception:
        pass
import site
import threading
import time
import json
import logging
import urllib.request
from wsgiref.simple_server import WSGIServer, WSGIRequestHandler, make_server
from socketserver import ThreadingMixIn

# Ensure stdout and stderr are not None when running with pythonw.exe
if sys.stdout is None:
    sys.stdout = open(os.devnull, 'w')
if sys.stderr is None:
    sys.stderr = open(os.devnull, 'w')

# Suppress pywebview debug logs
logging.getLogger('pywebview').setLevel(logging.CRITICAL)

# Include user site-packages when running outside a venv/frozen bundle
if not getattr(sys, 'frozen', False):
    try:
        user_site = site.getusersitepackages()
        if user_site and os.path.exists(user_site):
            site.addsitedir(user_site)
    except Exception:
        pass

from bottle import run, ServerAdapter
from api import app_server
import settings
import updater
import webview
from webview.dom import _dnd_state

# Enable pywebview native drop capture
_dnd_state['num_listeners'] = 99999

# Hook EdgeChromium on Windows to capture dropped files reliably and block external browser popups
if sys.platform == 'win32':
    try:
        import webbrowser
        import webview.platforms.edgechromium as ec

        ec._dnd_state['num_listeners'] = 99999

        # Direct extraction of dropped files from WebView2 message
        orig_on_script_notify = ec.EdgeChrome.on_script_notify
        def safe_on_script_notify(self, sender, args):
            try:
                msg_json = args.get_WebMessageAsJson()
                if msg_json in ['"FilesDropped"', 'FilesDropped']:
                    additionalObjects = args.get_AdditionalObjects()
                    if additionalObjects is not None:
                        for item in list(additionalObjects):
                            try:
                                p = str(item.Path) if hasattr(item, 'Path') else str(item)
                                if p and os.path.exists(p):
                                    _dnd_state['paths'].append((os.path.basename(p), p))
                            except Exception as ex:
                                print("Error reading dropped object:", ex)
                    return
            except Exception as e:
                print("Error in script notify hook:", e)
            if orig_on_script_notify:
                orig_on_script_notify(self, sender, args)

        ec.EdgeChrome.on_script_notify = safe_on_script_notify

        # Prevent Edge browser from launching when files or web links are dropped
        orig_on_new_window = ec.EdgeChrome.on_new_window_request
        def safe_on_new_window_request(self, sender, args):
            args.set_Handled(True)
            try:
                uri = str(args.get_Uri())
            except Exception:
                uri = ''
            if not uri or uri.startswith('file:') or uri.startswith('http://127.0.0.1') or uri.startswith('http://localhost') or any(uri.lower().endswith(ext) for ext in ['.mp3', '.flac', '.wav', '.m4a', '.alac', '.aac', '.ogg', '.opus', '.jpg', '.png', '.jpeg', '.webp']):
                return
            # If it looks like an image or search link dropped onto the window, do not pop up external browser
            if any(term in uri.lower() for term in ['image', 'cover', 'thumb', 'artwork', 'photo', 'imgres', 'discogs', 'spotify', 'google']):
                return
            try:
                webbrowser.open(uri)
            except Exception:
                pass

        ec.EdgeChrome.on_new_window_request = safe_on_new_window_request

        # Prevent WebView2 from navigating away from the local application
        orig_on_nav_start = ec.EdgeChrome.on_navigation_start
        def safe_on_navigation_start(self, sender, args):
            try:
                uri = str(args.Uri) if hasattr(args, 'Uri') else ''
                # Block any external or file navigation away from the local app
                if uri and not (uri.startswith('http://127.0.0.1') or uri.startswith('http://localhost')):
                    if hasattr(args, 'Cancel'):
                        args.Cancel = True
                    return
                if uri and (uri.startswith('file:') or any(uri.lower().endswith(ext) for ext in ['.mp3', '.flac', '.wav', '.m4a', '.alac', '.aac', '.ogg', '.opus', '.jpg', '.png', '.jpeg', '.webp'])):
                    if hasattr(args, 'Cancel'):
                        args.Cancel = True
                    return
            except Exception:
                pass
            if orig_on_nav_start:
                orig_on_nav_start(self, sender, args)

        ec.EdgeChrome.on_navigation_start = safe_on_navigation_start
    except Exception as e:
        print("EdgeChromium safety patch notice:", e)

SERVER_PORT = 18492
SERVER_URL = f"http://127.0.0.1:{SERVER_PORT}"

class AppApi:
    def __init__(self):
        self._window = None

    def set_window(self, window):
        self._window = window

    def open_files(self):
        if not self._window:
            return []
        try:
            file_types = ('Audio Files (*.mp3;*.flac;*.wav;*.m4a;*.alac;*.aac;*.ogg;*.opus)', 'All files (*.*)')
            res = self._window.create_file_dialog(
                dialog_type=webview.FileDialog.OPEN,
                allow_multiple=True,
                file_types=file_types
            )
            return list(res) if res else []
        except Exception as e:
            print("Error in open_files:", e)
            return []

    def open_folder(self):
        if not self._window:
            return []
        try:
            res = self._window.create_file_dialog(
                dialog_type=webview.FileDialog.FOLDER,
                allow_multiple=False
            )
            return list(res) if res else []
        except Exception as e:
            print("Error in open_folder:", e)
            return []

    def open_image(self):
        if not self._window:
            return []
        try:
            file_types = ('Image Files (*.jpg;*.jpeg;*.png;*.webp)', 'All files (*.*)')
            res = self._window.create_file_dialog(
                dialog_type=webview.FileDialog.OPEN,
                allow_multiple=False,
                file_types=file_types
            )
            return list(res) if res else []
        except Exception as e:
            print("Error in open_image:", e)
            return []

    def get_dropped_paths(self):
        raw_paths = _dnd_state.get('paths', [])
        _dnd_state['paths'] = []
        paths = []
        for p in raw_paths:
            if isinstance(p, (list, tuple)):
                if len(p) > 1 and p[1]:
                    paths.append(str(p[1]))
                elif len(p) > 0 and p[0]:
                    paths.append(str(p[0]))
            elif isinstance(p, str):
                paths.append(p)
            elif isinstance(p, dict):
                paths.append(p.get('path') or p.get('Path') or p.get('full_path') or '')
        clean = [p for p in paths if p and os.path.exists(p)]
        return clean if clean else [p for p in paths if p]

class ThreadedWSGIServerAdapter(ServerAdapter):
    def run(self, handler):
        class ThreadedWSGIServer(ThreadingMixIn, WSGIServer):
            daemon_threads = True

            def handle_error(self, request, client_address):
                exc = sys.exc_info()[1]
                # WebView2 cancels in-flight range requests on seek; ignore benign socket aborts
                if isinstance(exc, (ConnectionAbortedError, ConnectionResetError, BrokenPipeError)):
                    return
                super().handle_error(request, client_address)

        class QuietHandler(WSGIRequestHandler):
            def log_message(self, format, *args):
                pass

        server = make_server(self.host, self.port, handler,
                             server_class=ThreadedWSGIServer,
                             handler_class=QuietHandler)
        server.serve_forever()

def forward_files_to_running_instance(paths, max_wait=6.0):
    start_t = time.time()
    req_data = json.dumps({'files': paths}).encode('utf-8')
    while time.time() - start_t < max_wait:
        try:
            req = urllib.request.Request(
                f"{SERVER_URL}/api/cli_open",
                data=req_data,
                headers={'Content-Type': 'application/json'}
            )
            with urllib.request.urlopen(req, timeout=1.5) as res:
                if res.status == 200:
                    return True
        except Exception:
            pass
        time.sleep(0.1)
    return False

def start_server():
    run(app_server, host='127.0.0.1', port=SERVER_PORT, server=ThreadedWSGIServerAdapter, quiet=True)

MUTEX_NAME = "Local\\TimeTagStudio_SingleInstance_Mutex_v1"
_single_instance_mutex = None
_posix_lock_file = None

def _resource_base():
    return getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(__file__)))


def _write_crash_log(exc_text):
    try:
        log_path = os.path.join(settings.get_data_dir(), 'crash.log')
        with open(log_path, 'a', encoding='utf-8') as f:
            f.write(f"\n=== {time.strftime('%Y-%m-%d %H:%M:%S')} ({sys.platform}) ===\n{exc_text}\n")
    except Exception:
        pass


def _run_smoke_test():
    """Verifies bundled resources and platform GUI imports (used by CI builds)."""
    base = _resource_base()
    for rel in (os.path.join('web', 'index.html'), os.path.join('icons', 'Selection.svg'), 'version.json'):
        full = os.path.join(base, rel)
        if not os.path.isfile(full):
            raise FileNotFoundError(f"Missing bundled resource: {full}")

    import api  # noqa: F401
    import audio_engine  # noqa: F401
    import spectrogram  # noqa: F401

    if sys.platform == 'darwin':
        import objc  # noqa: F401
        import AppKit  # noqa: F401
        import Foundation  # noqa: F401
        import WebKit  # noqa: F401
        import UniformTypeIdentifiers  # noqa: F401
        from PyObjCTools import AppHelper  # noqa: F401
        import webview.platforms.cocoa  # noqa: F401
    elif sys.platform == 'win32':
        import webview.platforms.edgechromium  # noqa: F401
    else:
        import gi  # noqa: F401

    print("SMOKE_TEST_OK", flush=True)


def main():
    global _single_instance_mutex, _posix_lock_file
    if '--smoke-test' in sys.argv:
        _run_smoke_test()
        sys.exit(0)

    cli_paths = [os.path.abspath(p) for p in sys.argv[1:] if os.path.exists(p)]

    if sys.platform == 'win32':
        # Single-instance check via Windows Named Mutex
        kernel32 = ctypes.windll.kernel32
        CreateMutexW = kernel32.CreateMutexW
        CreateMutexW.argtypes = [ctypes.c_void_p, wintypes.BOOL, wintypes.LPCWSTR]
        CreateMutexW.restype = wintypes.HANDLE

        GetLastError = kernel32.GetLastError
        GetLastError.restype = wintypes.DWORD

        mutex_handle = CreateMutexW(None, True, MUTEX_NAME)
        already_running = (GetLastError() == 183)  # ERROR_ALREADY_EXISTS

        if already_running:
            # A primary instance is running or in the process of starting up.
            # Forward CLI paths to the primary instance (retry for up to 6 seconds if primary is booting)
            if forward_files_to_running_instance(cli_paths, max_wait=6.0):
                sys.exit(0)
            else:
                print("Notice: Primary instance did not respond, proceeding to launch as primary.")

        _single_instance_mutex = mutex_handle
    else:
        # Single-instance check via POSIX file lock on macOS / Linux
        try:
            import fcntl
            lock_path = os.path.join(settings.get_data_dir(), '.timetag.lock')
            _posix_lock_file = open(lock_path, 'w')
            try:
                fcntl.flock(_posix_lock_file.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except (IOError, OSError):
                if forward_files_to_running_instance(cli_paths, max_wait=6.0):
                    sys.exit(0)
                else:
                    print("Notice: Primary instance did not respond, proceeding to launch as primary.")
        except Exception:
            pass

    # Ensure clean settings.json exists for first-time users
    settings.ensure_settings_file()

    from api import set_initial_cli_files, set_pywebview_window
    if cli_paths:
        set_initial_cli_files(cli_paths)

    api = AppApi()

    # 1. Start background Bottle REST API Server (Threaded WSGI Server)
    server_thread = threading.Thread(target=start_server, daemon=True)
    server_thread.start()
    time.sleep(0.3)

    # Start background GitHub Releases A/B auto-updater check
    updater.start_background_update_check(delay_seconds=4.0)

    # 2. Load saved window geometry
    cfg = settings.load_settings()
    win_w = cfg.get('window_width', 1380)
    win_h = cfg.get('window_height', 860)
    win_x = cfg.get('window_x', None)
    win_y = cfg.get('window_y', None)

    # 3. Launch Native Window
    window = webview.create_window(
        title="TimeTag Studio",
        url=SERVER_URL,
        width=win_w,
        height=win_h,
        x=win_x,
        y=win_y,
        min_size=(960, 540),
        background_color='#0D0E12',
        resizable=True,
        js_api=api
    )
    api.set_window(window)
    set_pywebview_window(window)

    def on_closed():
        try:
            if window:
                settings.save_settings({
                    'window_width': window.width,
                    'window_height': window.height,
                    'window_x': window.x,
                    'window_y': window.y
                })
        except Exception:
            pass
        os._exit(0)

    window.events.closed += on_closed

    cache_dir = os.path.join(settings.get_data_dir(), '.webview_cache')
    app_icon = None
    if sys.platform != 'darwin':
        cand_icon = os.path.join(_resource_base(), 'icons', 'TimeTag_Logo.ico')
        if not os.path.exists(cand_icon):
            cand_icon = os.path.join(_resource_base(), 'icons', 'app_icon.ico')
        if os.path.exists(cand_icon):
            app_icon = os.path.abspath(cand_icon)
            webview._state['icon'] = app_icon

    def on_shown():
        updater.mark_boot_healthy()
        try:
            if sys.platform == 'win32' and app_icon and os.path.exists(app_icon):
                hwnd = None
                if hasattr(window, 'native') and window.native:
                    hwnd = int(window.native.Handle)
                elif hasattr(window, 'gui') and hasattr(window.gui, 'browser') and window.gui.browser:
                    hwnd = int(window.gui.browser.Handle)
                
                if hwnd:
                    IMAGE_ICON = 1
                    LR_LOADFROMFILE = 0x00000010
                    LR_DEFAULTSIZE = 0x00000040
                    hicon_big = ctypes.windll.user32.LoadImageW(None, app_icon, IMAGE_ICON, 0, 0, LR_LOADFROMFILE | LR_DEFAULTSIZE)
                    hicon_small = ctypes.windll.user32.LoadImageW(None, app_icon, IMAGE_ICON, 16, 16, LR_LOADFROMFILE)
                    WM_SETICON = 0x0080
                    if hicon_small:
                        ctypes.windll.user32.SendMessageW(hwnd, WM_SETICON, 0, hicon_small)
                    if hicon_big:
                        ctypes.windll.user32.SendMessageW(hwnd, WM_SETICON, 1, hicon_big)
        except Exception:
            pass

    window.events.shown += on_shown
    webview.start(debug=False, storage_path=cache_dir, icon=app_icon)

if __name__ == "__main__":
    try:
        main()
    except SystemExit:
        raise
    except BaseException:
        import traceback
        tb = traceback.format_exc()
        _write_crash_log(tb)
        sys.stderr.write(tb)
        raise
