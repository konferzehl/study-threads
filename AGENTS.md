# Instructions for AI agents

## Live test runs

Calls to `claude`, `agy` and `opencode` count towards the owner's quota, so keep them few and cheap.

- Test without a provider where you can: use a notebook with a fixed reply, or a fake `claude`/`agy`/`opencode` script first in
  `PATH`.
- Make a live call only for what a fake cannot show, such as changed CLI flags or a changed prompt file. Run only the
  tests the change affects, once, on a small made-up notebook.
- Always choose the cheapest model explicitly, because an empty model box means the CLI's expensive default:
  `haiku` for `claude`, `gemini-4-hydrogen-low` for `agy`, `opencode/deepseek-v4.1-flash-free` for `opencode`.
  If one is gone, pick the cheapest from `agy models` or `opencode models`.
- Ask the owner before using a costlier model, a real notebook or many live calls.
