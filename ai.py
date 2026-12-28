"""Builds the input for the AI and runs the command-line tools that answer it."""
import json
import subprocess
import tempfile
from pathlib import Path

import store

PROMPTS = Path(__file__).resolve().parent / "prompts"  # the AI's instructions, read on every run


# ---- input ----
def transcript(cells, sources=()):
    """Turn sources and cells into LLM input. The last cell is the prompt being run."""
    parts = [f"<source name={json.dumps(s['name'], ensure_ascii=False)}>\n{source_text(s['id'])}\n</source>"
             for s in sources]
    for i, cell in enumerate(cells):
        if cell["text"].strip():
            parts.append(f"<{cell['type']}>\n{cell['text']}\n</{cell['type']}>")
        is_last = i == len(cells) - 1
        if cell["type"] == "prompt" and not is_last and cell.get("reply", "").strip():
            parts.append(f"<reply>\n{cell['reply']}\n</reply>")
    return "\n\n".join(parts)


def source_text(source_id):
    try:
        return store.read_source(source_id)
    except store.NotFound:
        raise ValueError("The text of a source is missing from notebooks/sources. Add the file again.")


def whole_notebook(name, cells, sources):
    """LLM input with all of the named notebook, threads included. The last cell is the request."""
    book = store.read_json(store.existing_path(name))["cells"]
    for thread in (t for cell in book for t in cell.get("threads", ())):  # study questions are not what was learned
        thread["cells"] = [c for c in thread["cells"] if c.get("task") != "questions"]
    book = json.dumps({"cells": book}, ensure_ascii=False)
    return f"{transcript([], sources)}\n\n<notebook>\n{book}\n</notebook>\n\n{transcript(cells[-1:])}"


def build_input(cells, sources=(), summary_of=None, task=None):
    """Return the (instructions, text) to send for a prompt cell."""
    instructions = "questions" if task == "questions" else "summary" if summary_of else "answer"
    text = whole_notebook(summary_of, cells, sources) if summary_of else transcript(cells, sources)
    return (PROMPTS / f"{instructions}.md").read_text("utf-8"), text


# ---- command-line tools ----
# Each one has:
#   models()                     suggestions for the model box; any other name the CLI accepts can be typed
#   command(model, system, text) (argv, stdin) for one stateless call; an empty model means the CLI's default
#   parse(event)                 {"text": ...} or {"error": ...} from one JSON line of output, {} if irrelevant
class Claude:
    def models(self):
        return ["opus", "sonnet", "haiku", "fable"]

    def command(self, model, system, text):
        return ["claude", "-p", "--safe-mode", "--tools", "", "--no-session-persistence",
                "--system-prompt", system, "--output-format", "stream-json",
                "--include-partial-messages", "--verbose", *model_option(model)], text

    def parse(self, event):
        if event.get("type") == "stream_event":
            delta = event["event"].get("delta", {})
            if delta.get("type") == "text_delta":
                return {"text": delta["text"]}
        if event.get("type") == "result" and event.get("is_error"):
            return {"error": event.get("result") or event.get("subtype") or "claude failed"}
        return {}


class Agy:
    MAX_BYTES = 180_000  # agy silently cuts longer prompts, which would drop the question
    # agy has no switch to turn its tools off, so files, commands, MCP and URLs are denied. Web search cannot
    # be. Its plan mode is no alternative: on long tasks it answers with a plan to approve instead of the result.
    NO_TOOLS = json.dumps({"permissions": {"deny": [f"{tool}(*)" for tool in (
        "read_file", "write_file", "edit_file", "command", "mcp", "read_url", "execute_url")]}})
    ONCE = ("This is a single automated request and nobody can answer you. Never make a plan, ask for approval "
            "or write a file: your message must be the complete result itself.")

    def models(self):
        try:
            out = subprocess.run(["agy", "models"], stdin=subprocess.DEVNULL, capture_output=True,
                                 text=True, timeout=20).stdout
        except (OSError, subprocess.TimeoutExpired):
            return []
        return [line.split("\t")[0] for line in out.splitlines() if "\t" in line]

    def command(self, model, system, text):
        prompt = f"{system}\n\n{self.ONCE}\n\n{text}"
        size = len(prompt.encode())
        if size > self.MAX_BYTES:
            raise ValueError(f"Too long for agy: {size // 1000} KB, and it cuts off prompts above "
                             f"{self.MAX_BYTES // 1000} KB. Untick some sources or switch to claude.")
        return ["agy", "--mode", "accept-edits", "--settings", self.NO_TOOLS, "--sandbox",
                "--output-format", "stream-json", *model_option(model), "-p", prompt], ""

    def parse(self, event):
        step = event.get("step_update", {})
        if step.get("step_type") == "agent_response" and step.get("text_delta"):
            return {"text": step["text_delta"]}
        result = event.get("result", {})
        if result and result.get("status") != "SUCCESS":
            return {"error": result.get("error") or result.get("response") or "agy failed"}
        return {}


BACKENDS = {"claude": Claude(), "agy": Agy()}


def model_option(model):
    return [f"--model={model}"] if model else []


def get_backend(name):
    if name not in BACKENDS:
        raise ValueError(f"unknown backend: {name}")
    return BACKENDS[name]


def model_names(backend):
    return get_backend(backend).models()


def run(request):
    """Start on a run request and return its events. A bad request raises ValueError here, not midway."""
    backend = get_backend(request["backend"])
    system, text = build_input(request["cells"], request.get("sources", ()),
                               request.get("summaryOf"), request.get("task"))
    argv, stdin = backend.command(request["model"], system, text)
    return stream(argv, stdin, backend.parse)


def stream(argv, stdin, parse):
    """Yield text/error dicts; also yields {} so the caller can notice a disconnect. Closing it kills the CLI."""
    with tempfile.TemporaryDirectory() as empty_dir:
        try:
            proc = subprocess.Popen(argv, cwd=empty_dir, text=True, encoding="utf-8",
                                    stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                    stderr=subprocess.STDOUT)
        except OSError as e:
            yield {"error": f"Could not start {argv[0]}: {e}"}
            return
        try:
            try:
                proc.stdin.write(stdin)
                proc.stdin.close()
            except BrokenPipeError:
                pass  # the CLI died early; its output says why
            other_output, failed = "", False
            for line in proc.stdout:
                try:
                    event = json.loads(line)
                except ValueError:
                    other_output += line
                    continue
                out = parse(event) if isinstance(event, dict) else {}
                failed = failed or "error" in out
                yield out
            if proc.wait() != 0 and not failed:
                yield {"error": other_output[-2000:].strip() or f"{argv[0]} exited with code {proc.returncode}"}
        finally:
            if proc.poll() is None:
                proc.kill()
            proc.stdout.close()
            proc.wait()
