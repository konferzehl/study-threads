"""Notebooks, their history and source texts, as files in notebooks/."""
import hashlib
import json
import os
import re
from datetime import datetime
from pathlib import Path

NOTEBOOKS = Path(__file__).resolve().parent / "notebooks"
SOURCES = NOTEBOOKS / "sources"  # extracted text, named by its hash and shared by all notebooks
HISTORY = NOTEBOOKS / "history"  # history/<notebook>/<time>.json, never deleted
DELETED = NOTEBOOKS / "deleted"  # deleted/<time> <notebook>/, to be put back or removed by hand


class NotFound(Exception):
    pass


def notebook_path(name):
    if not re.fullmatch(r"\w[\w \-]{0,99}", name):
        raise ValueError("Use letters, numbers, spaces, - and _ in notebook names")
    return NOTEBOOKS / f"{name}.json"


def existing_path(name):
    file = notebook_path(name)
    if not file.exists():
        raise ValueError(f"The notebook “{name}” is no longer there")
    return file


def source_path(source_id):
    if not re.fullmatch(r"[0-9a-f]{64}", source_id):
        raise ValueError("bad source id")
    return SOURCES / f"{source_id}.txt"


def read_json(file):
    return json.loads(file.read_text("utf-8"))


def write_json(file, data):
    tmp = file.with_suffix(".tmp")
    tmp.write_text(json.dumps(data, indent=1, ensure_ascii=False), "utf-8")
    os.replace(tmp, file)


def timestamp():
    return f"{datetime.now():%Y-%m-%d %H-%M-%S-%f}"


# ---- notebooks ----
def notebook_names():
    """All notebooks, the last changed first."""
    return [f.stem for f in sorted(NOTEBOOKS.glob("*.json"), key=lambda f: -f.stat().st_mtime)]


def read_notebook(name):
    file = notebook_path(name)
    if not file.exists():
        raise NotFound("no such notebook")
    return read_json(file)


def write_notebook(name, data):
    write_json(notebook_path(name), data)


def rename_notebook(old, new):
    """Rename a notebook with its history, and keep its summaries pointing to it."""
    moves = [(existing_path(old), notebook_path(new)), (HISTORY / old, HISTORY / new)]
    # The same file can turn up under both names when only upper and lower case differ.
    if any(b.exists() and not (a.exists() and a.samefile(b)) for a, b in moves):
        raise ValueError(f"The name “{new}” is already in use")
    for a, b in moves:
        if a.exists():
            a.rename(b)
    for file in NOTEBOOKS.glob("*.json"):
        data = read_json(file)
        summaries = [c for c in data["cells"] if c.get("summaryOf") == old]
        for cell in summaries:
            cell["summaryOf"] = new
        if summaries:
            write_json(file, data)


def delete_notebook(name):
    """Move a notebook and its history out of the way."""
    file, history = existing_path(name), HISTORY / name
    folder = DELETED / f"{timestamp()} {name}"
    folder.mkdir(parents=True)
    file.rename(folder / file.name)
    if history.exists():
        history.rename(folder / "history")


# ---- history ----
def version_files(name):
    return sorted((HISTORY / notebook_path(name).stem).glob("*.json"), reverse=True)


def version_names(name):
    """Saved earlier versions of a notebook, newest first."""
    return [f.stem for f in version_files(name)]


def read_version(name, version):
    for file in version_files(name):
        if file.stem == version:
            return read_json(file)
    raise NotFound("no such version")


def keep_version(name, data):
    """Store a version unless it equals the newest one."""
    old = version_files(name)
    if old and read_json(old[0]) == data:
        return
    folder = HISTORY / name
    folder.mkdir(parents=True, exist_ok=True)
    write_json(folder / f"{timestamp()}.json", data)


# ---- sources ----
def add_source(text):
    """Store the text of a source and return its id."""
    data = text.encode()
    source_id = hashlib.sha256(data).hexdigest()
    SOURCES.mkdir(parents=True, exist_ok=True)
    source_path(source_id).write_bytes(data)
    return source_id


def read_source(source_id):
    file = source_path(source_id)
    if not file.exists():
        raise NotFound("no such source")
    return file.read_text("utf-8")
