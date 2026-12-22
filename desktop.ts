import { execFile } from "node:child_process";
import { realpath, stat } from "node:fs/promises";
import { isAbsolute } from "node:path";
import { promisify } from "node:util";
const execute = promisify(execFile);
const notebook = /\.(ipynb|ipyb)$/i;
// Owner-only. No shell, URL parsing, custom executable or user-supplied flags.
export async function openNotebook(
  path: string,
  launch = async (file: string) => {
    const [command, ...args] =
      process.platform === "darwin"
        ? ["/usr/bin/open", "-b", "com.microsoft.VSCode", file]
        : ["code", "--reuse-window", file];
    await execute(command!, args, { timeout: 10000, maxBuffer: 65536 });
  },
) {
  try {
    if (typeof path !== "string" || !isAbsolute(path) || !notebook.test(path))
      return "missing";
    const local = await realpath(path);
    if (!notebook.test(local) || !(await stat(local)).isFile())
      return "missing";
    try {
      await launch(local);
      return "opened";
    } catch {
      return "unavailable";
    }
  } catch {
    return "missing";
  }
}
