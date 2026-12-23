# Notebook Studio for Pi Roam

A Files panel plugin for Jupyter notebooks. Open `.ipynb` (or `.ipyb`) to browse Markdown, code and saved outputs, edit cells and export a copy. Python execution is optional and restricted to Pi owners. The interface follows the Pi Roam language setting, with English as the fallback.

## Install

Use **Plugins → Add plugin** with the Git source `git:github.com/lutfikeskin/pi-roam-notebook@v0.3.0` or run:

```sh
pi-roam plugin install git:github.com/lutfikeskin/pi-roam-notebook@v0.3.0
```

Requires Pi Roam 1.10 or compatible 1.x with `pi.files`. Plugin ID: `local.notebook`. If you have a development copy, use only one source at a time. Inspect the code before installing: Pi plugins run on your server.

## Python on the Pi server

Install `jupyter_client` and `ipykernel` in a trusted Python environment. Example on macOS/Linux:

```sh
python3 -m venv "$HOME/.venvs/roam-nb"
"$HOME/.venvs/roam-nb/bin/python" -m pip install jupyter_client ipykernel
export PI_NOTEBOOK_PYTHON="$HOME/.venvs/roam-nb/bin/python"
```

Set this variable **in the Pi server's launch environment** and restart it if needed. Otherwise the bridge tries the user's pyenv shim, then `python3` on PATH. It runs Python in isolated mode (`-I`), so user-site-only packages are not enough. For another environment, install ipykernel there and run `python -m ipykernel install --user --name my-env` from that environment.

## Use

- Double-click a cell to edit it. Add, reorder or delete cells; export **Save As** or **Download**. No autosave. Export before closing the pane. The owner-only VS Code button opens the **on-disk** file on the Pi server, not pending edits. It uses Launch Services on macOS and the `code` executable elsewhere.
- As owner, select **Select Kernel**, choose a registered Python kernel, then **Start**. Each mounted editor has its own session. **Shut Down** shuts it down and discards variables. Idle sessions expire after 20 minutes.
- **Run Cell** or **Shift+Enter** in a code editor executes a cell. **Run All** runs nonempty code cells in order until an error. Outputs stream as execution progresses. Interrupt stops execution without shutting down the kernel. Ctrl/Cmd+Enter runs in place; Shift+Enter advances with a connected kernel. Outside edit mode, use the arrow keys to move, A/B to insert code above/below, Enter to edit and Escape to leave edit mode.
- In edit mode: **Ctrl+Space** for kernel completions, **F1** for object help. The buttons **Suggestions** and **Help** work when the OS intercepts keys. This is Jupyter completion, not Pylance or static analysis.
- **Debug** starts Python's `pdb` on the cell. Use Next, Step in, Continue, Stack or Quit. Enter `p x` to inspect a variable, `b 5` to break on line 5. Debugging runs real Python code, changes kernel state and does not replace saved cell outputs. Use plain Python, not magics, top-level await or interactive input. The debugger is not VS Code's graphical DAP debugger.

## Trust and limits

**Not a sandbox.** Opening a notebook does not start a kernel. Starting one and running cells uses the Pi server account with filesystem and network access. Only use trusted local notebooks, folders, Python environments and kernelspecs. Files from remote machines are not supported for execution: the path is interpreted on the Pi server, not on the remote host. The work directory is the notebook's parent directory. Never run unfamiliar notebooks. Completion, inspection and debugger expressions can also execute code. No separate Jupyter web server is needed.

The viewer accepts nbformat 4 up to 128 MiB. Requests are limited to 524,288 characters of serialized JSON. New outputs are truncated around 1.8 MB of JSON or 1000 messages per cell. Text, errors and common raster images render inline. Collapsible Markdown hints and text-only previews of small HTML tables are supported. Active HTML, JavaScript and interactive widgets are not executed by the output renderer. Existing rich output data is retained on export unless the cell is rerun. No interactive stdin in normal execution.

## Languages

English (`en`) and Turkish (`tr`) are included. Changing the Pi Roam language updates the controls and status labels without restarting the kernel. Regional locales such as `tr-TR` use the base language. Unsupported languages fall back to English. Notebook content, Python tracebacks and kernel documentation are not translated.

To add a language, copy the `en` catalog in `messages.ts` under a new locale tag, keeping English first. Translate values, preserving keys, function signatures and placeholders. Run `npm run check` and `npm test`. Pi Roam handles locale selection; no extra switch is needed.

## Development

Use a Node version supported by Pi Roam (26.15.1+ for 1.11). Run `npm install --ignore-scripts`, `npm run check`, `npm test` from the project root. Tests launch real local Python kernels and a temporary Pi Roam server. Use a trusted test machine and interpreter. Tests cover notebook round-trips, execution, completion, inspection, debugger interaction and owner-only RPC. Browser behavior is not covered by the automated tests.
