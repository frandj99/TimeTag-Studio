import os
import sys
import json
import tempfile
import subprocess

if getattr(sys, "frozen", False):
    APP_HOME = os.path.dirname(os.path.abspath(sys.executable))
else:
    APP_HOME = os.path.dirname(os.path.abspath(__file__))
STATE_PATH = os.path.join(APP_HOME, "state.json")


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


def _read_state():
    state = _default_state()
    if os.path.exists(STATE_PATH):
        try:
            with open(STATE_PATH, "r", encoding="utf-8") as f:
                data = json.load(f)
            if isinstance(data, dict):
                state.update(data)
        except Exception:
            pass
    return state


def _write_state(state):
    fd, tmp_path = tempfile.mkstemp(prefix=".state_", suffix=".json", dir=APP_HOME)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            json.dump(state, f, indent=2)
        os.replace(tmp_path, STATE_PATH)
    except Exception:
        try:
            if os.path.exists(tmp_path):
                os.remove(tmp_path)
        except Exception:
            pass


def _resolve_python():
    if sys.platform == "win32":
        candidates = [
            os.path.join(APP_HOME, "venv", "Scripts", "pythonw.exe"),
            os.path.join(APP_HOME, "venv", "Scripts", "python.exe"),
        ]
    else:
        candidates = [
            os.path.join(APP_HOME, "venv", "bin", "python3"),
            os.path.join(APP_HOME, "venv", "bin", "python"),
        ]
    for cand in candidates:
        if os.path.isfile(cand):
            return cand
    return sys.executable


def _slot_entrypoint(slot_dir):
    """Returns (cmd_list, is_frozen_slot) for a given A/B slot directory, or (None, False)."""
    if sys.platform == "win32":
        exe_path = os.path.join(slot_dir, "TimeTagStudio.exe")
    else:
        exe_path = os.path.join(slot_dir, "TimeTagStudio")
    if os.path.isfile(exe_path):
        return [exe_path], True

    app_py = os.path.join(slot_dir, "app.py")
    if os.path.isfile(app_py):
        return [_resolve_python(), app_py], False

    return None, False


def _run_slot(slot_name, args):
    slot_dir = os.path.join(APP_HOME, slot_name)
    cmd_prefix, _ = _slot_entrypoint(slot_dir)
    if not cmd_prefix:
        return 1

    env = os.environ.copy()
    env["TIMETAG_APP_HOME"] = APP_HOME
    env["TIMETAG_ACTIVE_SLOT"] = slot_name

    proc = subprocess.Popen(cmd_prefix + args, cwd=slot_dir, env=env)
    return proc.wait()


def main():
    state = _read_state()
    pending_slot = state.get("pending_slot")

    # Promote staged A/B slot update if ready
    if pending_slot:
        pend_cmd, _ = _slot_entrypoint(os.path.join(APP_HOME, pending_slot))
        if pend_cmd:
            prev_slot = state.get("active_slot") or ("slot_b" if pending_slot == "slot_a" else "slot_a")
            state["previous_slot"] = prev_slot
            state["active_slot"] = pending_slot
            state["just_updated"] = True
            state["just_updated_changelog"] = state.get("pending_changelog")
            state["pending_slot"] = None
            state["pending_version"] = None
            state["pending_changelog"] = None
            state["boot_pending_verification"] = True
            _write_state(state)

    active_slot = state.get("active_slot") or "slot_a"
    active_cmd, _ = _slot_entrypoint(os.path.join(APP_HOME, active_slot))
    if not active_cmd:
        alt_slot = "slot_b" if active_slot == "slot_a" else "slot_a"
        alt_cmd, _ = _slot_entrypoint(os.path.join(APP_HOME, alt_slot))
        if alt_cmd:
            active_slot = alt_slot
            state["active_slot"] = alt_slot
            _write_state(state)

    args = sys.argv[1:]
    exit_code = _run_slot(active_slot, args)

    # Automatic rollback if newly promoted slot crashed before becoming healthy
    post_state = _read_state()
    prev_slot = post_state.get("previous_slot")
    if (
        exit_code != 0
        and post_state.get("boot_pending_verification")
        and prev_slot
        and prev_slot != active_slot
        and _slot_entrypoint(os.path.join(APP_HOME, prev_slot))[0] is not None
    ):
        post_state["active_slot"] = prev_slot
        post_state["boot_pending_verification"] = False
        post_state["just_updated"] = False
        post_state["just_updated_changelog"] = None
        _write_state(post_state)
        exit_code = _run_slot(prev_slot, args)

    sys.exit(exit_code)


if __name__ == "__main__":
    main()
