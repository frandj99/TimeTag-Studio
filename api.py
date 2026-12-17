import os
import sys
import json
import base64
import subprocess
import re
import time
import urllib.request
import urllib.parse
import threading
from collections import OrderedDict
from bottle import Bottle, request, response, static_file, BaseRequest

import audio_engine
import spectrogram
import auto_tagger
import settings
import context_menu
import updater

# Allow up to 100MB body size for high-resolution cover artwork and batch payloads
BaseRequest.MEMFILE_MAX = 100 * 1024 * 1024

def _resource_base():
    return getattr(sys, '_MEIPASS', os.path.dirname(os.path.abspath(__file__)))


app_server = Bottle()
web_dir = os.path.join(_resource_base(), 'web')

pending_cli_files = []
pywebview_window_ref = None
is_ui_ready = False
cli_batch_buffer = []
cli_batch_timer = None
cli_lock = threading.Lock()

def _bring_window_to_front():
    if pywebview_window_ref:
        try:
            if hasattr(pywebview_window_ref, 'restore'):
                pywebview_window_ref.restore()
        except Exception:
            pass
    if sys.platform == 'win32':
        try:
            import ctypes
            hwnd = ctypes.windll.user32.FindWindowW(None, "TimeTag Studio")
            if hwnd:
                ctypes.windll.user32.ShowWindow(hwnd, 9)  # SW_RESTORE
                ctypes.windll.user32.SetForegroundWindow(hwnd)
        except Exception:
            pass

def _flush_cli_batch():
    global cli_batch_buffer, cli_batch_timer
    with cli_lock:
        batch = list(cli_batch_buffer)
        cli_batch_buffer = []
        cli_batch_timer = None

    if not batch:
        return

    _bring_window_to_front()

    if pywebview_window_ref:
        try:
            js_code = (
                f"if (window.handleBatchIncomingFiles) {{ "
                f"    window.handleBatchIncomingFiles({json.dumps(batch)}); "
                f"}} else if (window.handleNativeDroppedFiles) {{ "
                f"    window.handleNativeDroppedFiles({json.dumps(batch)}); "
                f"}}"
            )
            pywebview_window_ref.evaluate_js(js_code)
        except Exception as e:
            print("Error forwarding batch files to webview:", e)

def set_pywebview_window(win):
    global pywebview_window_ref
    pywebview_window_ref = win

def set_initial_cli_files(paths):
    global pending_cli_files
    with cli_lock:
        for p in paths:
            res_p = resolve_filepath(p)
            if res_p and os.path.exists(res_p) and res_p not in pending_cli_files:
                pending_cli_files.append(res_p)

def resolve_filepath(fpath, environ=None):
    """
    Robustly resolves a filesystem path, addressing WSGI latin-1 query string decoding
    and percent-encoding artifacts for unicode characters (e.g. ø, ä, é, ñ, etc.).
    """
    if not fpath and environ:
        raw_qs = environ.get('QUERY_STRING', '')
        parsed = urllib.parse.parse_qs(raw_qs)
        if 'filepath' in parsed and parsed['filepath']:
            fpath = parsed['filepath'][0]

    if not fpath:
        return ''

    # 1. Direct path check
    if os.path.exists(fpath):
        return fpath

    # 2. Fix WSGI Latin-1 misdecoding of UTF-8 strings
    try:
        candidate = fpath.encode('latin1').decode('utf-8')
        if os.path.exists(candidate):
            return candidate
    except Exception:
        pass

    # 3. Percent-decoded UTF-8 string
    try:
        candidate = urllib.parse.unquote(fpath, encoding='utf-8')
        if os.path.exists(candidate):
            return candidate
    except Exception:
        pass

    # 4. Percent-decoded + Latin-1 fix
    try:
        unquoted = urllib.parse.unquote(fpath, encoding='utf-8')
        candidate = unquoted.encode('latin1').decode('utf-8')
        if os.path.exists(candidate):
            return candidate
    except Exception:
        pass

    return fpath

@app_server.hook('after_request')
def enable_cors():
    response.headers['Access-Control-Allow-Origin'] = '*'
    response.headers['Access-Control-Allow-Methods'] = 'GET, HEAD, POST, OPTIONS'
    response.headers['Access-Control-Allow-Headers'] = 'Origin, Accept, Content-Type, X-Requested-With, Range'
    response.headers['Access-Control-Expose-Headers'] = 'Content-Range, Accept-Ranges, Content-Length'

@app_server.route('/')
def index():
    return static_file('index.html', root=web_dir)

_AUDIO_CACHE_MAX_ITEMS = 2
_AUDIO_CACHE_MAX_BYTES = 150 * 1024 * 1024
_AUDIO_RANGE_CHUNK_SIZE = 2 * 1024 * 1024
_audio_cache = OrderedDict()
_audio_cache_lock = threading.Lock()


def _get_audio_source(fpath, session_token):
    """
    Returns (cached_bytes_or_None, total_size_or_None) for an audio file.
    Snapshots files up to 150MB in memory keyed by (path, session_token) so Windows never locks files
    and mid-playback tag edits remain byte-consistent for the active playback session.
    """
    if not fpath or not os.path.isfile(fpath):
        return None, None

    key = (os.path.normcase(os.path.abspath(fpath)), session_token or '')
    with _audio_cache_lock:
        if key in _audio_cache:
            _audio_cache.move_to_end(key)
            data = _audio_cache[key]
            return data, len(data)

    file_size = os.path.getsize(fpath)
    if file_size <= _AUDIO_CACHE_MAX_BYTES:
        with open(fpath, 'rb') as f:
            data = f.read()
        with _audio_cache_lock:
            _audio_cache[key] = data
            _audio_cache.move_to_end(key)
            while len(_audio_cache) > _AUDIO_CACHE_MAX_ITEMS:
                _audio_cache.popitem(last=False)
        return data, len(data)

    return None, file_size


def _parse_byte_range(range_header, total_size):
    """
    Parses an HTTP Range header (e.g. 'bytes=0-1023', 'bytes=2097152-', 'bytes=-1024').
    Returns (start, end) inclusive byte offsets, or None if invalid/unsatisfiable.
    """
    if not range_header or total_size <= 0:
        return None
    header = range_header.strip()
    if not header.lower().startswith('bytes='):
        return None
    spec = header[6:].split(',', 1)[0].strip()
    if '-' not in spec:
        return None

    start_str, end_str = spec.split('-', 1)
    start_str = start_str.strip()
    end_str = end_str.strip()

    try:
        if start_str == '':
            if not end_str:
                return None
            suffix = int(end_str)
            if suffix <= 0:
                return None
            start = max(0, total_size - suffix)
            end = total_size - 1
        elif end_str == '':
            start = int(start_str)
            if start < 0 or start >= total_size:
                return None
            end = min(start + _AUDIO_RANGE_CHUNK_SIZE - 1, total_size - 1)
        else:
            start = int(start_str)
            end = min(int(end_str), total_size - 1)
            if start < 0 or start > end or start >= total_size:
                return None
        return start, end
    except ValueError:
        return None


@app_server.route('/api/audio', method=['GET', 'HEAD'])
def api_audio():
    raw_fpath = request.query.get('filepath', '')
    session_token = request.query.get('v', '')
    fpath = resolve_filepath(raw_fpath, request.environ)

    try:
        cached_bytes, total_size = _get_audio_source(fpath, session_token)
    except Exception as e:
        response.status = 500
        return {'error': str(e)}

    if total_size is None:
        response.status = 404
        return {'error': f'File not found: {raw_fpath}'}

    ext = os.path.splitext(fpath)[1].lower()
    mime_map = {
        '.mp3': 'audio/mpeg',
        '.flac': 'audio/flac',
        '.wav': 'audio/wav',
        '.m4a': 'audio/mp4',
        '.alac': 'audio/mp4',
        '.aac': 'audio/aac',
        '.ogg': 'audio/ogg',
        '.opus': 'audio/opus'
    }
    response.content_type = mime_map.get(ext, 'application/octet-stream')
    response.headers['Accept-Ranges'] = 'bytes'
    response.headers['Cache-Control'] = 'private, max-age=300'

    if request.method == 'HEAD':
        response.status = 200
        response.headers['Content-Length'] = str(total_size)
        return b''

    range_header = request.headers.get('Range')
    if range_header:
        parsed_range = _parse_byte_range(range_header, total_size)
        if parsed_range is None:
            response.status = 416
            response.headers['Content-Range'] = f'bytes */{total_size}'
            response.headers['Content-Length'] = '0'
            return b''

        start, end = parsed_range
        length = end - start + 1
        try:
            if cached_bytes is not None:
                chunk = cached_bytes[start : end + 1]
            else:
                with open(fpath, 'rb') as f:
                    f.seek(start)
                    chunk = f.read(length)
            response.status = 206
            response.headers['Content-Range'] = f'bytes {start}-{start + len(chunk) - 1}/{total_size}'
            response.headers['Content-Length'] = str(len(chunk))
            return chunk
        except Exception as e:
            response.status = 500
            return {'error': str(e)}

    try:
        if cached_bytes is not None:
            data = cached_bytes
        else:
            with open(fpath, 'rb') as f:
                data = f.read()
        response.status = 200
        response.headers['Content-Length'] = str(len(data))
        return data
    except Exception as e:
        response.status = 500
        return {'error': str(e)}

@app_server.route('/api/ping', method=['GET', 'POST', 'OPTIONS'])
def api_ping():
    return {'status': 'ok', 'app': 'TimeTag Studio'}

@app_server.route('/api/initial_files', method=['GET', 'OPTIONS'])
def api_initial_files():
    if request.method == 'OPTIONS':
        return {}
    global pending_cli_files, is_ui_ready
    with cli_lock:
        files = list(pending_cli_files)
        pending_cli_files = []
        is_ui_ready = True
    return {'files': files}

@app_server.route('/api/cli_open', method=['POST', 'OPTIONS'])
def api_cli_open():
    if request.method == 'OPTIONS':
        return {}
    global pending_cli_files, is_ui_ready, cli_batch_buffer, cli_batch_timer
    data = request.json or {}
    files = data.get('files', [])
    if isinstance(files, str):
        files = [files]
    valid_files = [resolve_filepath(f) for f in files if f and os.path.exists(resolve_filepath(f))]

    with cli_lock:
        if not is_ui_ready:
            # During startup before initial_files is fetched, collect all CLI files into pending_cli_files
            for f in valid_files:
                if f not in pending_cli_files:
                    pending_cli_files.append(f)
        else:
            # App is already loaded; accumulate files and debounce flush to prevent table clearing race
            for f in valid_files:
                if f not in cli_batch_buffer:
                    cli_batch_buffer.append(f)

            if cli_batch_timer:
                cli_batch_timer.cancel()
            cli_batch_timer = threading.Timer(0.35, _flush_cli_batch)
            cli_batch_timer.daemon = True
            cli_batch_timer.start()

    if not valid_files:
        _bring_window_to_front()

    return {'received': valid_files, 'status': 'ok'}

@app_server.route('/api/context_menu', method=['GET', 'POST', 'OPTIONS'])
def api_context_menu():
    if request.method == 'OPTIONS':
        return {}
    if request.method == 'POST':
        data = request.json or {}
        action = data.get('action', 'toggle')
        if action == 'register' or (action == 'toggle' and not context_menu.is_context_menu_registered()):
            ok, msg = context_menu.register_context_menu()
        else:
            ok, msg = context_menu.unregister_context_menu()
        return {'registered': context_menu.is_context_menu_registered(), 'message': msg}
    
    return {'registered': context_menu.is_context_menu_registered()}

@app_server.route('/api/settings', method=['GET', 'POST', 'OPTIONS'])
def api_settings():
    if request.method == 'OPTIONS':
        return {}
    if request.method == 'POST':
        data = request.json or {}
        settings.save_settings(data)
        return settings.load_settings()
    return settings.load_settings()

@app_server.route('/api/open_explorer', method=['POST', 'OPTIONS'])
def api_open_explorer():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    fpath = resolve_filepath(data.get('path', ''))
    if fpath:
        dir_to_open = os.path.dirname(fpath) if os.path.isfile(fpath) else fpath
        if os.path.exists(dir_to_open):
            try:
                if sys.platform == 'win32':
                    try:
                        os.startfile(dir_to_open)
                    except Exception:
                        subprocess.Popen(['explorer', dir_to_open])
                elif sys.platform == 'darwin':
                    subprocess.Popen(['open', dir_to_open])
                else:
                    subprocess.Popen(['xdg-open', dir_to_open])
                return {'success': True}
            except Exception as ex:
                return {'error': str(ex)}
        else:
            return {'error': 'Directory does not exist'}
    return {'error': 'Path required'}

@app_server.route('/api/optimize_cover', method=['POST', 'OPTIONS'])
def api_optimize_cover():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    cover_b64 = data.get('cover_b64', '')
    if not cover_b64:
        return {'error': 'No cover data provided'}

    try:
        raw_bytes = None
        if ',' in cover_b64:
            raw_bytes = base64.b64decode(cover_b64.split(',', 1)[1])
        else:
            raw_bytes = base64.b64decode(cover_b64)

        opt_bytes, w, h, mime = audio_engine.optimize_cover_image(raw_bytes)
        opt_b64 = f"data:{mime};base64,{base64.b64encode(opt_bytes).decode('ascii')}"

        return {
            'image_b64': opt_b64,
            'width': w,
            'height': h,
            'size_kb': round(len(opt_bytes) / 1024),
            'original_size_kb': round(len(raw_bytes) / 1024)
        }
    except Exception as e:
        print("Error optimizing cover art:", e)
        return {'error': str(e)}

@app_server.route('/api/fetch_cover_url', method=['POST', 'OPTIONS'])
def api_fetch_cover_url():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    url = (data.get('url') or '').strip()
    if not url:
        return {'error': 'No URL provided'}

    # If it's a base64 data URL:
    if url.startswith('data:image/'):
        try:
            raw_bytes = base64.b64decode(url.split(',', 1)[1])
            opt_bytes, w, h, mime = audio_engine.optimize_cover_image(raw_bytes)
            opt_b64 = f"data:{mime};base64,{base64.b64encode(opt_bytes).decode('ascii')}"
            return {
                'image_b64': opt_b64,
                'width': w,
                'height': h,
                'size_kb': round(len(opt_bytes) / 1024)
            }
        except Exception as e:
            return {'error': f"Failed to decode data URL: {e}"}

    # Fetch from web URL (bypassing browser CORS restrictions)
    try:
        headers = {
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/123.0.0.0 Safari/537.36',
            'Accept': 'image/avif,image/webp,image/apng,image/svg+xml,image/*,*/*;q=0.8',
            'Accept-Language': 'en-US,en;q=0.9',
            'Referer': url
        }
        req = urllib.request.Request(url, headers=headers)
        with urllib.request.urlopen(req, timeout=12) as resp:
            raw_bytes = resp.read()

        if not raw_bytes:
            return {'error': 'Empty response from URL'}

        opt_bytes, w, h, mime = audio_engine.optimize_cover_image(raw_bytes)
        opt_b64 = f"data:{mime};base64,{base64.b64encode(opt_bytes).decode('ascii')}"
        return {
            'image_b64': opt_b64,
            'width': w,
            'height': h,
            'size_kb': round(len(opt_bytes) / 1024)
        }
    except Exception as e:
        print(f"Error fetching image from URL ({url}): {e}")
        return {'error': f"Failed to download image: {str(e)}"}

@app_server.route('/api/apple_music_search', method=['POST', 'OPTIONS'])
def api_apple_music_search():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    query = (data.get('query') or '').strip()
    storefront = (data.get('storefront') or 'nz').strip().lower()

    if not query:
        return {'results': []}

    results = []
    seen_ids = set()

    # 1. Primary engine: Ben Dodson's Apple Music Artwork Finder API
    try:
        bd_url = 'https://api.bendodson.com/v1/artwork/apple-music/search'
        payload = json.dumps({'query': query, 'storefront': storefront}).encode('utf-8')
        headers = {
            'Content-Type': 'application/json',
            'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
            'Referer': 'https://bendodson.com/projects/apple-music-artwork-finder/',
            'Origin': 'https://bendodson.com'
        }
        req = urllib.request.Request(bd_url, data=payload, headers=headers)
        with urllib.request.urlopen(req, timeout=10) as resp:
            resp_data = json.loads(resp.read().decode('utf-8', errors='ignore'))
            albums = resp_data.get('data', {}).get('albums', [])
            for a in albums:
                aid = str(a.get('id') or a.get('resultId') or a.get('title'))
                if aid in seen_ids:
                    continue
                seen_ids.add(aid)
                orig_url = a.get('large') or a.get('artwork1000') or a.get('thumb')
                thumb_url = a.get('thumb') or a.get('artwork600') or orig_url
                results.append({
                    'id': aid,
                    'title': a.get('title') or 'Untitled',
                    'artist': a.get('artist') or 'Unknown Artist',
                    'release_date': a.get('releaseDate') or '',
                    'thumb_url': thumb_url,
                    'original_url': orig_url,
                    'width': a.get('width', 3000),
                    'height': a.get('height', 3000),
                    'url': a.get('url') or ''
                })
    except Exception as e:
        print(f"Ben Dodson Apple Music API search error: {e}, attempting iTunes fallback...")

    # 2. Fallback engine: Official Apple iTunes Search API
    if not results:
        try:
            safe_q = urllib.parse.quote(query)
            itunes_url = f'https://itunes.apple.com/search?term={safe_q}&country={storefront}&entity=album&limit=30'
            req = urllib.request.Request(itunes_url, headers={
                'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
            })
            with urllib.request.urlopen(req, timeout=10) as resp:
                resp_data = json.loads(resp.read().decode('utf-8', errors='ignore'))
                for item in resp_data.get('results', []):
                    cid = str(item.get('collectionId', ''))
                    if cid in seen_ids:
                        continue
                    seen_ids.add(cid)
                    art100 = item.get('artworkUrl100', '')
                    if not art100:
                        continue
                    orig_url = re.sub(r'/[0-9]+x[0-9]+bb\.', '/3000x3000bb-100.', art100)
                    thumb_url = re.sub(r'/[0-9]+x[0-9]+bb\.', '/600x600bb.', art100)
                    rdate = (item.get('releaseDate') or '')[:10]
                    results.append({
                        'id': cid,
                        'title': item.get('collectionName') or 'Untitled',
                        'artist': item.get('artistName') or 'Unknown Artist',
                        'release_date': rdate,
                        'thumb_url': thumb_url,
                        'original_url': orig_url,
                        'width': 3000,
                        'height': 3000,
                        'url': item.get('collectionViewUrl') or ''
                    })
        except Exception as e:
            print(f"iTunes Search API fallback error: {e}")

    return {'results': results}

@app_server.route('/api/image_to_b64', method=['POST', 'OPTIONS'])
def api_image_to_b64():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    fpath = resolve_filepath(data.get('filepath', ''))
    if fpath and os.path.exists(fpath):
        try:
            with open(fpath, 'rb') as f:
                raw_bytes = f.read()

            opt_bytes, w, h, mime = audio_engine.optimize_cover_image(raw_bytes)
            b64_str = base64.b64encode(opt_bytes).decode('ascii')
            return {'image_b64': f"data:{mime};base64,{b64_str}"}
        except Exception as e:
            return {'error': str(e)}
    return {'error': 'File not found'}

@app_server.route('/api/load_tracks', method=['POST', 'OPTIONS'])
def api_load_tracks():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    file_paths = data.get('file_paths', [])
    if isinstance(file_paths, str):
        file_paths = [file_paths]

    results = []
    for raw_fp in file_paths:
        fp = resolve_filepath(raw_fp)
        if os.path.isfile(fp):
            if os.path.splitext(fp)[1].lower() in ['.mp3', '.flac', '.wav', '.m4a', '.alac', '.aac', '.ogg', '.opus']:
                meta = audio_engine.load_track_metadata(fp)
                results.append(meta)
        elif os.path.isdir(fp):
            for root, _, fnames in os.walk(fp):
                for fn in sorted(fnames):
                    if os.path.splitext(fn)[1].lower() in ['.mp3', '.flac', '.wav', '.m4a', '.alac', '.aac', '.ogg', '.opus']:
                        meta = audio_engine.load_track_metadata(os.path.join(root, fn))
                        results.append(meta)
    return {'tracks': results}

@app_server.route('/api/save_tags', method=['POST', 'OPTIONS'])
def api_save_tags():
    if request.method == 'OPTIONS':
        return {}
    try:
        data = request.json or {}
        filepath = resolve_filepath(data.get('filepath', ''))
        tags_dict = data.get('tags', {})
        cover_b64 = data.get('cover_b64', None)

        cover_bytes = None
        if cover_b64 and ',' in cover_b64:
            try:
                raw_b64 = cover_b64.split(',', 1)[1]
                cover_bytes = base64.b64decode(raw_b64)
            except Exception as e:
                print("Error decoding cover b64:", e)

        updated_meta = audio_engine.save_track_metadata(filepath, tags_dict, cover_bytes)
        return {'track': updated_meta}
    except Exception as e:
        print("Error saving tags:", e)
        return {'error': str(e)}

@app_server.route('/api/extended_tags', method=['POST', 'OPTIONS'])
def api_extended_tags():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    filepath = resolve_filepath(data.get('filepath', ''))
    return audio_engine.get_extended_metadata(filepath)

@app_server.route('/api/save_extended_tags', method=['POST', 'OPTIONS'])
def api_save_extended_tags():
    if request.method == 'OPTIONS':
        return {}
    try:
        data = request.json or {}
        filepath = resolve_filepath(data.get('filepath', ''))
        tags_list = data.get('tags', [])
        cover_b64 = data.get('cover_b64', None)
        delete_cover = data.get('delete_cover', False)

        ext_res = audio_engine.save_extended_metadata(filepath, tags_list, cover_b64, delete_cover)
        track_meta = audio_engine.load_track_metadata(filepath)
        return {
            'extended': ext_res,
            'track': track_meta
        }
    except Exception as e:
        print("Error saving extended tags:", e)
        return {'error': str(e)}

@app_server.route('/api/sync_tags', method=['POST', 'OPTIONS'])
def api_sync_tags():
    if request.method == 'OPTIONS':
        return {}
    try:
        data = request.json or {}
        source_filepath = resolve_filepath(data.get('source_filepath', ''))
        target_filepaths = [resolve_filepath(p) for p in data.get('target_filepaths', [])]
        res = audio_engine.sync_tags_between_files(source_filepath, target_filepaths)
        return res
    except Exception as e:
        print("Error syncing tags:", e)
        return {'error': str(e)}

@app_server.route('/api/auto_tag', method=['POST', 'OPTIONS'])
def api_auto_tag():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    radio_file = resolve_filepath(data.get('radio_file', ''))
    extended_files = [resolve_filepath(p) for p in data.get('extended_files', [])]

    cfg = settings.load_settings()
    flac_dest = cfg.get('flac_path', '')
    wav_dest = cfg.get('wav_path', '')

    updated_paths = auto_tagger.process_extended_mix(
        radio_file, extended_files, flac_dest, wav_dest
    )
    results = [audio_engine.load_track_metadata(p) for p in updated_paths if os.path.exists(p)]
    return {'tracks': results}

@app_server.route('/api/spek', method=['POST', 'OPTIONS'])
def api_spek():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    filepath = resolve_filepath(data.get('filepath', ''))
    palette = data.get('palette', 'inferno')

    result = spectrogram.generate_spek_spectrogram_b64(filepath, palette)
    if isinstance(result, tuple):
        b64_img, stream_info = result
    else:
        b64_img, stream_info = result, None

    return {
        'filepath': filepath,
        'filename': os.path.basename(filepath),
        'stream_info': stream_info,
        'image_b64': b64_img
    }

@app_server.route('/api/filename_tags', method=['POST', 'OPTIONS'])
def api_filename_tags():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    filepaths = data.get('filepaths', [])
    save_to_disk = bool(data.get('save', False))

    if filepaths and isinstance(filepaths, list):
        updated_tracks = []
        parsed_map = {}
        for raw_p in filepaths:
            resolved = resolve_filepath(raw_p)
            fname = os.path.basename(resolved) if resolved else os.path.basename(str(raw_p))
            parsed = audio_engine.parse_filename_tags(fname)
            parsed_map[raw_p] = parsed
            if save_to_disk and resolved and os.path.exists(resolved):
                meta = audio_engine.load_track_metadata(resolved)
                raw_cover = audio_engine.extract_cover_bytes(resolved)
                title_val = parsed['title'] if parsed.get('title') and parsed['title'] != '-' else (meta.get('title') if meta.get('title') != '-' else '')
                artist_val = parsed['artist'] if parsed.get('artist') else meta.get('artist', [])
                alb_artist_val = parsed['album_artist'] if parsed.get('album_artist') else (artist_val or meta.get('album_artist', []))
                album_val = parsed['album'] if parsed.get('album') and parsed['album'] != '-' else (meta.get('album') if meta.get('album') != '-' else '')
                year_val = parsed['year'] if parsed.get('year') and parsed['year'] != '-' else (meta.get('year') if meta.get('year') != '-' else '')
                track_val = parsed['track'] if parsed.get('track') and parsed['track'] != '-' else (meta.get('track') if meta.get('track') != '-' else '')
                tags_payload = {
                    'title': [title_val] if title_val else [],
                    'artist': artist_val,
                    'album_artist': alb_artist_val,
                    'album': [album_val] if album_val else [],
                    'year': [year_val] if year_val else [],
                    'track': [track_val] if track_val else [],
                    'genre': meta.get('genre', []),
                    'comment': meta.get('comment', '') if meta.get('comment') != '-' else '',
                    'publisher': [parsed['publisher']] if parsed.get('publisher') else []
                }
                saved_meta = audio_engine.save_track_metadata(resolved, tags_payload, cover_bytes=raw_cover)
                updated_tracks.append(saved_meta)
        first_parsed = parsed_map.get(filepaths[0], {}) if filepaths else {}
        res = dict(first_parsed)
        res['tracks'] = updated_tracks
        res['parsed_by_path'] = parsed_map
        return res

    filepath = resolve_filepath(data.get('filepath', ''))
    fname = os.path.basename(filepath) if filepath else data.get('filename', '')
    parsed = audio_engine.parse_filename_tags(fname)
    return parsed

@app_server.route('/api/convert', method=['POST', 'OPTIONS'])
def api_convert():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    filepath = resolve_filepath(data.get('filepath', ''))
    target_format = data.get('format', 'mp3')

    if not filepath or not os.path.exists(filepath):
        response.status = 400
        return {'error': f'Source file not found: {filepath}'}

    try:
        out_path = audio_engine.convert_audio_file(filepath, target_format)
        track = audio_engine.load_track_metadata(out_path)
        return {'track': track, 'output_filepath': out_path}
    except Exception as e:
        print(f"Conversion error in API for {filepath}: {e}")
        response.status = 500
        return {'error': str(e)}

@app_server.route('/api/rename_tracks', method=['POST', 'OPTIONS'])
def api_rename_tracks():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    file_items = data.get('tracks', [])
    pattern = data.get('pattern', 'artist_title')

    results = []
    errors = []

    for item in file_items:
        if isinstance(item, str):
            fpath = resolve_filepath(item)
            tags_override = None
        else:
            fpath = resolve_filepath(item.get('filepath', ''))
            tags_override = item.get('tags')

        if not fpath or not os.path.exists(fpath):
            continue

        try:
            new_path = audio_engine.rename_track_file(fpath, pattern, tags_override)
            track = audio_engine.load_track_metadata(new_path)
            results.append({
                'old_filepath': fpath,
                'new_filepath': new_path,
                'track': track
            })
        except Exception as e:
            print(f"Rename error for {fpath}: {e}")
            errors.append({'filepath': fpath, 'error': str(e)})

    return {'updated': results, 'results': results, 'errors': errors}

@app_server.route('/api/rename_file_direct', method=['POST', 'OPTIONS'])
def api_rename_file_direct():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    old_filepath = resolve_filepath(data.get('filepath', ''))
    new_name = (data.get('new_filename') or '').strip()

    if not old_filepath or not os.path.exists(old_filepath):
        return {'error': 'Original file not found'}
    if not new_name:
        return {'error': 'Filename cannot be empty'}

    # Sanitize invalid characters: < > : " / \ | ? *
    clean_name = re.sub(r'[<>:"/\\|?*]', '', new_name).strip().rstrip('. ')
    if not clean_name:
        return {'error': 'Invalid filename characters'}

    dir_path = os.path.dirname(os.path.abspath(old_filepath))
    old_ext = os.path.splitext(old_filepath)[1]

    # Preserve audio extension if omitted or changed
    base, ext = os.path.splitext(clean_name)
    if not ext or ext.lower() != old_ext.lower():
        clean_name = f"{clean_name}{old_ext}"

    new_filepath = os.path.join(dir_path, clean_name)

    try:
        # Same exact path
        if os.path.abspath(old_filepath) == os.path.abspath(new_filepath):
            track = audio_engine.load_track_metadata(old_filepath)
            return {'track': track, 'new_filepath': old_filepath, 'new_filename': clean_name}

        # Case-only rename on Windows
        if os.path.abspath(old_filepath).lower() == os.path.abspath(new_filepath).lower():
            temp_path = os.path.join(dir_path, f"__tmp_ren_{time.time()}_{clean_name}")
            os.rename(old_filepath, temp_path)
            os.rename(temp_path, new_filepath)
        else:
            if os.path.exists(new_filepath):
                return {'error': f'A file named "{clean_name}" already exists in the same folder'}
            os.rename(old_filepath, new_filepath)

        track = audio_engine.load_track_metadata(new_filepath)
        return {
            'old_filepath': old_filepath,
            'new_filepath': new_filepath,
            'new_filename': clean_name,
            'track': track
        }
    except Exception as e:
        print(f"Error renaming file {old_filepath} -> {clean_name}: {e}")
        return {'error': str(e)}

@app_server.route('/api/smart_fix', method=['POST', 'OPTIONS'])
def api_smart_fix():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    filepaths = data.get('filepaths', [])
    single_path = data.get('filepath', '')
    if single_path and single_path not in filepaths:
        filepaths.insert(0, single_path)

    mode = data.get('mode', 'all')
    comment_overrides = data.get('comment_overrides') or {}
    updated = []
    errors = []

    # Process MP3 files before companion WAV/FLAC files so companion files can inherit freshly fixed tags
    ordered_filepaths = sorted(filepaths, key=lambda p: 0 if str(p).lower().endswith('.mp3') else 1)

    for p in ordered_filepaths:
        resolved = resolve_filepath(p)
        if not resolved or not os.path.exists(resolved):
            continue
        try:
            c_override = comment_overrides.get(p)
            if c_override is None:
                c_override = comment_overrides.get(resolved)
            res = audio_engine.smart_fix_track(resolved, mode=mode, comment_override=c_override)
            if isinstance(res, dict) and 'error' in res:
                errors.append({'filepath': resolved, 'error': res['error']})
            else:
                updated.append(res)
        except Exception as e:
            errors.append({'filepath': resolved, 'error': str(e)})

    return {'tracks': updated, 'errors': errors}

@app_server.route('/api/fix_case', method=['POST', 'OPTIONS'])
@app_server.route('/api/fix_title_capitalize', method=['POST', 'OPTIONS'])
def api_fix_title_capitalize():
    if request.method == 'OPTIONS':
        return {}
    data = request.json or {}
    filepaths = data.get('filepaths', [])
    single_path = data.get('filepath', '')
    if single_path and single_path not in filepaths:
        filepaths.insert(0, single_path)

    field = data.get('field', 'title')
    custom_exceptions = data.get('exceptions', None)
    if custom_exceptions is None:
        cfg = settings.load_settings()
        custom_exceptions = cfg.get('title_case_exceptions', [])

    updated = []
    errors = []

    # Process MP3 files before companion WAV/FLAC files so companion files can inherit freshly fixed tags
    ordered_filepaths = sorted(filepaths, key=lambda p: 0 if str(p).lower().endswith('.mp3') else 1)

    for p in ordered_filepaths:
        resolved = resolve_filepath(p)
        if not resolved or not os.path.exists(resolved):
            continue
        try:
            res = audio_engine.fix_field_capitalization_track(resolved, field=field, custom_exceptions=custom_exceptions)
            if isinstance(res, dict) and 'error' in res:
                errors.append({'filepath': resolved, 'error': res['error']})
            else:
                updated.append(res)
        except Exception as e:
            errors.append({'filepath': resolved, 'error': str(e)})

    return {'tracks': updated, 'errors': errors}

@app_server.route('/api/update_status', method=['GET', 'OPTIONS'])
def api_update_status():
    if request.method == 'OPTIONS':
        return {}
    return updater.get_update_status()


@app_server.route('/api/update_check', method=['POST', 'OPTIONS'])
def api_update_check():
    if request.method == 'OPTIONS':
        return {}
    updater.start_background_update_check(delay_seconds=0, force=True)
    return updater.get_update_status()


@app_server.route('/api/update_ack_changelog', method=['POST', 'OPTIONS'])
def api_update_ack_changelog():
    if request.method == 'OPTIONS':
        return {}
    updater.acknowledge_changelog()
    return {'success': True}


icons_dir = os.path.join(_resource_base(), 'icons')

@app_server.route('/icons/<filepath:path>')
def server_icons(filepath):
    return static_file(filepath, root=icons_dir)

# Catch-all static route must always be declared last
@app_server.route('/<filepath:path>')
def server_static(filepath):
    return static_file(filepath, root=web_dir)

