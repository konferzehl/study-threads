# Notebook

A local, single-user alternative to append-only AI chat. Every note, prompt and AI reply is a
cell you can edit, delete, re-run, or insert another cell before.

## Run it

You need Python 3.9 or newer, a recent browser, and at least one of these command-line AI tools,
installed and signed in:

- `claude`: [Claude Code](https://code.claude.com/docs)
- `agy`: the Google Antigravity CLI
- `opencode`: [opencode](https://opencode.ai/docs), version 2, which gives access to many providers

There are no Python packages to install and nothing to build. In this folder, run:

```
python3 server.py
```

Then open http://localhost:8765.

## How it works

- A prompt sees only the cells **above** it, exactly as they read now, including edited AI replies.
- Equations are LaTeX: `$...$` or `\(...\)` inline, `$$...$$` or `\[...\]` for display. Diagrams are
  ```` ```mermaid ```` code blocks. Both work in notes, prompts and replies, and the AI uses them by default.
- **Threads** are side discussions. Select text and click **Discuss in thread**, or click **Thread** for a
  whole cell. A thread sees the notebook down to its cell plus itself. The main notebook never sees threads.
  **Add to main** on a thread reply copies it into a note below that cell.
- **Contents** (left) lists questions and headings, with a count where there are threads,
  and marks where your cursor is. **Threads** (right)
  lists all threads. The header buttons open and close both, and
  dragging a divider changes a column's width (double-click to reset). Opening a thread, or clicking the quote at its
  top, scrolls the notebook to the passage it is about; those passages are highlighted.
- Editing a cell does not change later replies. Re-run them when you want them updated.
- Re-running replaces the reply, including your edits to it.
- **Add source** (or drop files on the page) gives the AI PDFs and any plain-text file: txt, md, json,
  csv, code. Ticked sources go in full with every prompt in that notebook, so large ones use up quota.
  Click a name to see the exact text sent. Images, figures and scanned pages in PDFs are not read.
- `agy` cannot take more than about 180 KB per prompt. Use `claude` or `opencode` for long sources.
- Model names for `opencode` include the provider, such as `opencode/deepseek-v4.1-flash-free`.
- Pick `claude`, `agy` or `opencode`, then type any model name that CLI accepts. Leave it empty for the CLI's default.
- Every notebook is saved as a JSON file in `notebooks/`. Reopen one from the dropdown and carry on.
- **Rename** and **Delete** act on the open notebook and its history. Deleting moves both to `notebooks/deleted/`.
  To get a notebook back, move its `.json` file from there to `notebooks/`.
- Before a cell is edited, re-run or deleted, the notebook as it was is kept in `notebooks/history/`.
  Picking a version under **History** opens it as a new notebook; the current one is untouched.
- **Summarize** writes a short learning summary, built around what you asked in threads, into a new notebook
  named after this one: `causal ML` gives `causal ML - summary`. It sends the whole notebook, all threads and
  the ticked sources. To steer it, edit the prompt in the new notebook (for example the length, or "focus on CUPED") and run it again;
  this also picks up later changes to the original.
- **Questions** writes study questions with answers you click to open. The header button covers the whole notebook, mostly
  its threads, in a new notebook (`causal ML - questions`). The button in an open thread adds questions about just that
  thread to it; summaries leave those out. Edit the prompt to change the number or focus, and run it again.
- The AI's instructions are in `prompts/`: `answer.md` for normal prompts, `summary.md` and `questions.md`.

## Keyboard

| Key | Action |
|---|---|
| Cmd/Ctrl+Enter | Run the prompt |
| Shift+Enter | Run and go to the next cell |
| Esc / Enter | Stop / start editing (double-click also edits) |
| Up / Down | Move between cells |
| A / B | Insert a prompt above / below (with Shift: a note) |

## Code

| Where | What |
|---|---|
| `server.py` | Start, HTTP routes |
| `store.py` | Notebooks, history and sources on disk |
| `ai.py` | Input for the AI, and one class per command-line tool |
| `prompts/` | The AI's instructions |
| `web/` | The page: `index.html`, `style.css` and the modules in `js/`, starting at `main.js` |
| `vendor/` | Third-party libraries |

## Privacy

- The server listens on `127.0.0.1` only and has no login. Do not expose it to a network.
- Notebooks, history and source texts stay in `notebooks/`, unencrypted. Git ignores that folder.
  History and `notebooks/deleted/` are never cleaned up, so deleted text stays there until you remove the files yourself.
- Running a prompt sends the cells above it and all ticked sources to the AI provider behind the CLI
  you picked, and counts towards your usage there.

## License

[MIT + NO CLAUDE (MITNC-1.0)](LICENSE). It gives MIT-style rights, including commercial use, to everyone
except Anthropic and its affiliates. You may still use the code with Claude tools for your own purposes. It is a
source-available license, not an OSI-approved open source one. The libraries and fonts in `vendor/` have
[their own licenses](vendor/README.md).
