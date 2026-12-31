"""Builds the input for the AI and runs the command-line tools that answer it."""
import base64
import contextlib
import http.client
import json
import os
import secrets
import subprocess
import tempfile
import time
import urllib.error
import urllib.request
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
#   models()                 suggestions for the model box; any other name the CLI accepts can be typed
#   run(model, system, text) the events of one stateless call, see stream(); an empty model means the CLI's default
class Command:
    """A tool that takes one command per call. It has, instead of run():
    command(model, system, text)  (argv, stdin)
    parse(event)                  {"text": ...} or {"error": ...} from one JSON line of output, {} if irrelevant
    """
    def run(self, model, system, text):
        argv, stdin = self.command(model, system, text)
        return stream(argv, stdin, self.parse)


class Claude(Command):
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


class Agy(Command):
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


class Opencode:
    """Starts a private opencode server for each call, whose events say clearly when a reply is complete."""
    LONGEST_WAIT = 60  # seconds; opencode itself would silently wait hours for a usage limit to end

    def models(self):
        try:  # --standalone: otherwise this leaves a server running in the background
            out = subprocess.run(["opencode", "models", "--standalone"], stdin=subprocess.DEVNULL,
                                 capture_output=True, text=True, timeout=20).stdout
        except (OSError, subprocess.TimeoutExpired):
            return []
        return [line for line in out.splitlines() if "/" in line]

    def run(self, model, system, text):
        provider, _, name = model.partition("/")
        if model and not name:
            raise ValueError("opencode needs the provider in the model name, such as opencode/deepseek-v4.1-flash-free.")
        return self.stream({"providerID": provider, "id": name} if model else None, system, text)

    def stream(self, model, system, text):
        """Like stream() below."""
        # The system prompt and the tool ban can only be set in an agent, here one that exists for this call.
        agent = {"mode": "primary", "system": system,
                 "permissions": [{"action": "*", "resource": "*", "effect": "deny"}]}
        config = {"share": "disabled", "agents": {"notebook": agent},
                  "compaction": {"auto": False}}  # a too long prompt fails instead of being shortened
        password = secrets.token_hex()
        with tempfile.TemporaryDirectory() as empty_dir:
            env = {**os.environ,
                   "PWD": empty_dir,  # opencode goes by this, and would read an AGENTS.md there
                   "OPENCODE_CONFIG_CONTENT": json.dumps(config),
                   "OPENCODE_DISABLE_CLAUDE_CODE": "1",  # leaves out ~/.claude/CLAUDE.md and skills
                   "OPENCODE_PASSWORD": password}
            try:
                server = subprocess.Popen(["opencode", "serve", "--port", "0"], cwd=empty_dir, env=env,
                                          text=True, encoding="utf-8", stdin=subprocess.DEVNULL,
                                          stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
            except OSError as e:
                yield {"error": f"Could not start opencode: {e}"}
                return
            try:
                yield from self.ask(server, password, empty_dir, model, text)
            except urllib.error.HTTPError as e:
                yield {"error": f"opencode failed: {e.read().decode(errors='replace')[:2000] or e}"}
            except (OSError, http.client.HTTPException) as e:
                yield {"error": f"opencode failed: {e}"}
            finally:
                server.kill()
                server.stdout.close()
                server.wait()

    def ask(self, server, password, directory, model, text):
        output = ""
        for line in server.stdout:
            output += line
            if "listening on http" in line:
                url = line.split()[-1]
                break
        else:
            yield {"error": output[-2000:].strip() or "opencode did not start"}
            return
        headers = {"Content-Type": "application/json",
                   "Authorization": "Basic " + base64.b64encode(f"opencode:{password}".encode()).decode()}
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))  # no proxy for localhost

        def call(path, body=None, method=None):
            data = None if body is None else json.dumps(body).encode()
            return opener.open(urllib.request.Request(url + path, data, headers, method=method), timeout=60)

        # Untitled, opencode would ask the AI for a title.
        session = {"title": "notebook", "agent": "notebook", "location": {"directory": directory}}
        if model:
            session["model"] = model
        with call("/api/session", session) as reply:
            path = "/api/session/" + json.load(reply)["data"]["id"]
        try:
            with call("/api/event") as events:  # sends something every few seconds
                call(path + "/prompt", {"text": text}).close()
                for line in events:
                    event = json.loads(line[len(b"data:"):]) if line.startswith(b"data:") else {}
                    kind, data = event.get("type"), event.get("data")
                    if kind == "session.text.delta":
                        yield {"text": data["delta"]}
                    elif kind == "session.execution.succeeded":
                        return
                    elif kind == "session.execution.failed" or (
                            kind == "session.retry.scheduled" and data["at"] / 1000 - time.time() > self.LONGEST_WAIT):
                        yield {"error": data["error"]["message"]}
                        return
                    else:
                        yield {}
            yield {"error": "opencode stopped before the reply was complete"}
        finally:  # the sign-ins are in the same database as the sessions, so a throwaway database is no option
            with contextlib.suppress(OSError, http.client.HTTPException):
                call(path, method="DELETE").close()


BACKENDS = {"claude": Claude(), "agy": Agy(), "opencode": Opencode()}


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
    return backend.run(request["model"], system, text)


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
