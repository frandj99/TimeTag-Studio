import os
import sys
import json
import re
import time
import shutil
import hashlib
import zipfile
import tempfile
import threading
import subprocess
import urllib.request
import urllib.error

DEFAULT_REPO = "frandj99/TimeTag-Studio"

_update_lock = threading.Lock()
_runtime_status = {
    "state": "idle",  # idle, checking, downloading, installing_deps, staged, update_available, up_to_date, error
    "latest_version": None,
    "error": None,
    "preview_changelog": None,
}


def get_app_home():
    """Returns TIMETAG_APP_HOME path when running under managed launcher, else None."""
    env_home = os.environ.get("TIMETAG_APP_HOME", "").strip()
    if env_home:
        abs_home = os.path.abspath(env_home)
        if os.path.isdir(abs_home):
            return abs_home
    return None


def is_managed_install():
    """True when running inside an A/B slot managed installation."""
    app_home = get_app_home()
    if not app_home:
        return False
    return (
        os.path.isdir(os.path.join(app_home, "slot_a"))
        or os.path.isdir(os.path.join(app_home, "slot_b"))
    )


def get_local_version_info(slot_dir=None):
    """Reads version.json from the given slot directory (checks _MEIPASS and exe dir when frozen)."""
    candidates = []
    if slot_dir:
        candidates.append(slot_dir)
    else:
        meipass = getattr(sys, "_MEIPASS", None)
        if meipass:
            candidates.append(meipass)
        if getattr(sys, "frozen", False):
            candidates.append(os.path.dirname(os.path.abspath(sys.executable)))
        candidates.append(os.path.dirname(os.path.abspath(__file__)))

    info = {"version": "2.4.1", "repo": DEFAULT_REPO}
    for base_dir in candidates:
        vpath = os.path.join(base_dir, "version.json")
        if os.path.exists(vpath):
            try:
                with open(vpath, "r", encoding="utf-8") as f:
                    loaded = json.load(f)
                if isinstance(loaded, dict):
                    if loaded.get("version"):
                        info["version"] = str(loaded["version"]).lstrip("vV").strip()
                    if loaded.get("repo"):
                        info["repo"] = str(loaded["repo"]).strip()
                    break
            except Exception:
                pass
    return info


def parse_version(v_str):
    """Parses semantic version strings (e.g. 'v2.10.1') into integer tuples."""
    if not v_str:
        return (0,)
    clean = str(v_str).strip().lstrip("vV")
    nums = [int(x) for x in re.findall(r"\d+", clean)]
    return tuple(nums) if nums else (0,)


def _compare_versions(a_str, b_str):
    """Returns -1 if a < b, 0 if equal, 1 if a > b."""
    a = parse_version(a_str)
    b = parse_version(b_str)
    max_len = max(len(a), len(b))
    a_pad = a + (0,) * (max_len - len(a))
    b_pad = b + (0,) * (max_len - len(b))
    if a_pad < b_pad:
        return -1
    if a_pad > b_pad:
        return 1
    return 0


def _default_state():
    return {
        "active_slot": "slot_a",
        "previous_slot": None,
        "pending_slot": None,
        "pending_version": None,
        "pending_changelog": None,
        "just_updated": False,
        "just_updated_changelog": None,
        "boot_pending_verification": False,
        "last_checked_at": 0,
    }


def _state_path(app_home):
    return os.path.join(app_home, "state.json")


def read_state(app_home):
    """Reads A/B state.json cleanly, returning defaults if missing or unreadable."""
    state = _default_state()
    if not app_home:
        return state
    spath = _state_path(app_home)
    if os.path.exists(spath):
        try:
            with open(spath, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                state.update(data)
        except Exception:
            pass
    return state


def write_state(app_home, state):
    """Atomically writes state.json using a temp file and os.replace."""
    if not app_home:
        return False
    os.makedirs(app_home, exist_ok=True)
    spath = _state_path(app_home)
    fd, tmp_path = tempfile.mkstemp(prefix=".state_", suffix=".json", dir=app_home)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(state, f, indent=2)
        os.replace(tmp_path, spath)
        return True
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except Exception:
            pass
        return False


def mark_boot_healthy():
    """Clears boot_pending_verification once the UI window is successfully shown."""
    app_home = get_app_home()
    if not is_managed_install() or not app_home:
        return
    with _update_lock:
        state = read_state(app_home)
        if state.get("boot_pending_verification"):
            state["boot_pending_verification"] = False
            write_state(app_home, state)


def acknowledge_changelog():
    """Marks the post-update What's New changelog popup as seen."""
    app_home = get_app_home()
    if not is_managed_install() or not app_home:
        return True
    with _update_lock:
        state = read_state(app_home)
        if state.get("just_updated") or state.get("just_updated_changelog") is not None:
            state["just_updated"] = False
            state["just_updated_changelog"] = None
            write_state(app_home, state)
    return True


def get_update_status():
    """Returns a JSON-serializable snapshot of local version, slot, and update state."""
    vinfo = get_local_version_info()
    current_version = vinfo["version"]
    repo = vinfo["repo"]
    managed = is_managed_install()
    app_home = get_app_home()

    state_data = read_state(app_home) if managed else _default_state()
    active_slot = (
        state_data.get("active_slot")
        or os.environ.get("TIMETAG_ACTIVE_SLOT")
        or ("slot_a" if managed else "dev")
    )

    effective_state = _runtime_status.get("state", "idle")
    pending_ver = state_data.get("pending_version")
    if managed and pending_ver and effective_state in ("idle", "up_to_date"):
        pending_dir = os.path.join(app_home, state_data.get("pending_slot") or "")
        if _slot_has_app(pending_dir):
            effective_state = "staged"

    latest_ver = _runtime_status.get("latest_version") or pending_ver or current_version
    changelog = (
        state_data.get("just_updated_changelog")
        if state_data.get("just_updated")
        else (_runtime_status.get("preview_changelog") or state_data.get("pending_changelog"))
    )

    return {
        "current_version": current_version,
        "repo": repo,
        "repo_url": f"https://github.com/{repo}",
        "is_managed_install": managed,
        "active_slot": active_slot,
        "state": effective_state,
        "pending_version": pending_ver,
        "latest_version": latest_ver,
        "just_updated": bool(state_data.get("just_updated")),
        "changelog": changelog,
        "error": _runtime_status.get("error"),
    }


def _slot_has_app(slot_dir):
    if not slot_dir or not os.path.isdir(slot_dir):
        return False
    exe_name = "TimeTagStudio.exe" if sys.platform == "win32" else "TimeTagStudio"
    return (
        os.path.isfile(os.path.join(slot_dir, exe_name))
        or os.path.isfile(os.path.join(slot_dir, "app.py"))
    )


def _frozen_slot_asset_name():
    if sys.platform == "win32":
        return "windows-slot.zip"
    if sys.platform == "darwin":
        return "macos-slot.zip"
    return "linux-slot.zip"


def _file_sha256(filepath):
    if not os.path.isfile(filepath):
        return None
    h = hashlib.sha256()
    with open(filepath, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def _safe_extract_zip(zip_path, dest_dir):
    """Extracts zip archive safely, blocking Zip-Slip path traversal."""
    abs_dest = os.path.abspath(dest_dir)
    with zipfile.ZipFile(zip_path, "r") as zf:
        for member in zf.infolist():
            member_path = os.path.abspath(os.path.join(abs_dest, member.filename))
            if not (member_path == abs_dest or member_path.startswith(abs_dest + os.sep)):
                raise RuntimeError(f"Unsafe path in archive: {member.filename}")
        zf.extractall(abs_dest)


def _find_extracted_root(extract_dir):
    """Unwraps single top-level directory (standard in GitHub zipballs)."""
    entries = [e for e in os.listdir(extract_dir) if e != "__MACOSX"]
    if len(entries) == 1:
        single = os.path.join(extract_dir, entries[0])
        if os.path.isdir(single):
            return single
    return extract_dir


def check_and_stage_update(force=False, api_url_override=None):
    """
    Checks GitHub Releases for a newer version.
    In managed A/B installs, downloads and stages the release into the inactive slot
    without interrupting the currently running app.
    """
    if not _update_lock.acquire(blocking=False):
        return get_update_status()

    tmp_root = None
    try:
        vinfo = get_local_version_info()
        current_version = vinfo["version"]
        repo = vinfo["repo"]
        managed = is_managed_install()
        app_home = get_app_home()

        _runtime_status["state"] = "checking"
        _runtime_status["error"] = None

        api_url = api_url_override or f"https://api.github.com/repos/{repo}/releases/latest"
        req = urllib.request.Request(
            api_url,
            headers={
                "User-Agent": "TimeTag-Studio-Updater",
                "Accept": "application/vnd.github+json",
            },
        )
        try:
            with urllib.request.urlopen(req, timeout=12) as res:
                release_data = json.loads(res.read().decode("utf-8"))
        except urllib.error.HTTPError as e:
            if e.code == 404:
                _runtime_status["state"] = "up_to_date"
                _runtime_status["latest_version"] = current_version
                if managed and app_home:
                    st = read_state(app_home)
                    st["last_checked_at"] = int(time.time())
                    write_state(app_home, st)
                return get_update_status()
            raise

        tag_name = str(release_data.get("tag_name") or "").strip()
        if not tag_name:
            _runtime_status["state"] = "up_to_date"
            return get_update_status()

        remote_version = tag_name.lstrip("vV").strip()
        _runtime_status["latest_version"] = remote_version

        changelog_obj = {
            "version": remote_version,
            "previous_version": current_version,
            "title": str(release_data.get("name") or f"TimeTag Studio v{remote_version}").strip(),
            "body": str(release_data.get("body") or "Bug fixes and improvements.").strip(),
            "published_at": str(release_data.get("published_at") or "").strip(),
            "html_url": str(release_data.get("html_url") or f"https://github.com/{repo}/releases").strip(),
        }

        if _compare_versions(remote_version, current_version) <= 0:
            _runtime_status["state"] = "up_to_date"
            _runtime_status["preview_changelog"] = None
            if managed and app_home:
                st = read_state(app_home)
                st["last_checked_at"] = int(time.time())
                write_state(app_home, st)
            return get_update_status()

        if not managed or not app_home:
            _runtime_status["preview_changelog"] = changelog_obj
            _runtime_status["state"] = "update_available"
            return get_update_status()

        state = read_state(app_home)
        existing_pending = state.get("pending_slot")
        if (
            not force
            and state.get("pending_version") == remote_version
            and existing_pending
            and _slot_has_app(os.path.join(app_home, existing_pending))
        ):
            _runtime_status["state"] = "staged"
            return get_update_status()

        active_slot = (
            state.get("active_slot")
            or os.environ.get("TIMETAG_ACTIVE_SLOT")
            or "slot_a"
        )
        inactive_slot = "slot_b" if active_slot == "slot_a" else "slot_a"

        is_frozen = bool(getattr(sys, "frozen", False))
        download_url = None
        if is_frozen:
            expected_suffix = _frozen_slot_asset_name()
            for asset in release_data.get("assets") or []:
                aname = str(asset.get("name") or "").lower()
                if aname.endswith(expected_suffix) and asset.get("browser_download_url"):
                    download_url = asset["browser_download_url"]
                    break
            if not download_url:
                # No frozen slot zip published for this OS in this release; inform user without breaking binary slot
                _runtime_status["preview_changelog"] = changelog_obj
                _runtime_status["state"] = "update_available"
                return get_update_status()
        else:
            for asset in release_data.get("assets") or []:
                aname = str(asset.get("name") or "").lower()
                if aname.endswith(".zip") and "-slot.zip" not in aname and asset.get("browser_download_url"):
                    download_url = asset["browser_download_url"]
                    break
            if not download_url:
                download_url = release_data.get("zipball_url")
            if not download_url:
                raise RuntimeError("No downloadable zip archive found in release metadata.")

        _runtime_status["state"] = "downloading"
        update_tmp_base = os.path.join(app_home, ".update_tmp")
        os.makedirs(update_tmp_base, exist_ok=True)
        tmp_root = tempfile.mkdtemp(prefix="stage_", dir=update_tmp_base)
        zip_path = os.path.join(tmp_root, "release.zip")
        extract_dir = os.path.join(tmp_root, "extracted")
        os.makedirs(extract_dir, exist_ok=True)

        dl_req = urllib.request.Request(
            download_url,
            headers={"User-Agent": "TimeTag-Studio-Updater"},
        )
        with urllib.request.urlopen(dl_req, timeout=60) as resp, open(zip_path, "wb") as out_f:
            shutil.copyfileobj(resp, out_f)

        _safe_extract_zip(zip_path, extract_dir)
        content_root = _find_extracted_root(extract_dir)

        if is_frozen:
            exe_name = "TimeTagStudio.exe" if sys.platform == "win32" else "TimeTagStudio"
            if not os.path.isfile(os.path.join(content_root, exe_name)):
                raise RuntimeError(f"Frozen slot archive missing executable: {exe_name}")
        else:
            required_files = [
                os.path.join(content_root, "app.py"),
                os.path.join(content_root, "api.py"),
                os.path.join(content_root, "web", "index.html"),
            ]
            for req_f in required_files:
                if not os.path.isfile(req_f):
                    raise RuntimeError(f"Release archive missing required file: {os.path.relpath(req_f, content_root)}")

        # Stamp release version metadata inside staged slot (and _internal when frozen)
        ver_payload = {"version": remote_version, "repo": repo}
        with open(os.path.join(content_root, "version.json"), "w", encoding="utf-8") as vf:
            json.dump(ver_payload, vf, indent=2)
        internal_dir = os.path.join(content_root, "_internal")
        if os.path.isdir(internal_dir):
            with open(os.path.join(internal_dir, "version.json"), "w", encoding="utf-8") as vf:
                json.dump(ver_payload, vf, indent=2)

        # Install/upgrade Python dependencies if running from script mode and requirements.txt changed
        if not is_frozen:
            active_reqs = os.path.join(app_home, active_slot, "requirements.txt")
            new_reqs = os.path.join(content_root, "requirements.txt")
            if os.path.isfile(new_reqs) and _file_sha256(new_reqs) != _file_sha256(active_reqs):
                _runtime_status["state"] = "installing_deps"
                pip_res = subprocess.run(
                    [
                        sys.executable,
                        "-m",
                        "pip",
                        "install",
                        "--quiet",
                        "--disable-pip-version-check",
                        "-r",
                        new_reqs,
                    ],
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                    timeout=300,
                )
                if pip_res.returncode != 0:
                    err_tail = (pip_res.stderr or pip_res.stdout or "pip failed").strip()[-300:]
                    raise RuntimeError(f"Dependency update failed: {err_tail}")

        # Atomically replace inactive slot
        target_slot_dir = os.path.join(app_home, inactive_slot)
        backup_slot_dir = os.path.join(app_home, f".{inactive_slot}_old")
        if os.path.exists(backup_slot_dir):
            shutil.rmtree(backup_slot_dir, ignore_errors=True)
        if os.path.exists(target_slot_dir):
            os.replace(target_slot_dir, backup_slot_dir)
        try:
            shutil.move(content_root, target_slot_dir)
        except Exception:
            if os.path.exists(backup_slot_dir) and not os.path.exists(target_slot_dir):
                os.replace(backup_slot_dir, target_slot_dir)
            raise
        finally:
            if os.path.exists(backup_slot_dir):
                shutil.rmtree(backup_slot_dir, ignore_errors=True)

        # Update top-level launcher if included
        if is_frozen:
            launcher_name = "launcher.exe" if sys.platform == "win32" else "launcher"
        else:
            launcher_name = "launcher.py"
        new_launcher = os.path.join(target_slot_dir, launcher_name)
        if os.path.isfile(new_launcher):
            fd, tmp_launcher = tempfile.mkstemp(prefix=".launcher_", dir=app_home)
            os.close(fd)
            shutil.copyfile(new_launcher, tmp_launcher)
            if sys.platform != "win32":
                os.chmod(tmp_launcher, 0o755)
            os.replace(tmp_launcher, os.path.join(app_home, launcher_name))

        state["pending_slot"] = inactive_slot
        state["pending_version"] = remote_version
        state["pending_changelog"] = changelog_obj
        state["last_checked_at"] = int(time.time())
        write_state(app_home, state)

        _runtime_status["state"] = "staged"
        _runtime_status["preview_changelog"] = changelog_obj
        return get_update_status()

    except Exception as e:
        _runtime_status["state"] = "error"
        _runtime_status["error"] = str(e)
        return get_update_status()
    finally:
        if tmp_root and os.path.exists(tmp_root):
            shutil.rmtree(tmp_root, ignore_errors=True)
        _update_lock.release()


def start_background_update_check(delay_seconds=4.0, force=False):
    """Launches a daemon thread to check/stage updates without blocking startup."""
    def _worker():
        if delay_seconds and delay_seconds > 0:
            time.sleep(delay_seconds)
        check_and_stage_update(force=force)

    t = threading.Thread(target=_worker, daemon=True)
    t.start()
    return t
