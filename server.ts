import { openNotebook } from "./desktop.ts";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { admitOwner } from "@earendil-works/pi-roam/v1/server";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { homedir } from "node:os";
import { Kernel } from "./contract.ts";
import { bridge } from "./bridge.ts";
const failure = (error: string) => JSON.stringify({ error });
function session() {
  let child: ReturnType<typeof launch> | undefined;
  let idle: ReturnType<typeof setTimeout> | undefined;
  let respond: ((s: string) => void) | undefined;
  function launch() {
    const shim = join(homedir(), ".pyenv", "shims", "python3");
    const python =
      process.env.PI_NOTEBOOK_PYTHON || (existsSync(shim) ? shim : "python3");
    const env = Object.fromEntries(
      Object.entries(process.env).filter(([key]) =>
        /^(PATH|HOME|USER|SHELL|LANG|LC_.*|TMPDIR|TEMP|TMP|SYSTEMROOT|APPDATA|LOCALAPPDATA|PYENV_ROOT|PYENV_VERSION|VIRTUAL_ENV|JUPYTER_PATH|XDG_.*)$/i.test(
          key,
        ),
      ),
    );
    return spawn(python, ["-I", "-u", "-c", bridge], {
      env,
      cwd: homedir(),
      stdio: "pipe",
    });
  }
  function close(reason = "Kernel stopped") {
    clearTimeout(idle);
    const proc = child;
    child = undefined;
    if (proc) {
      proc.stdin.end();
      const kill = setTimeout(() => proc.kill(), 3000);
      proc.once("close", () => clearTimeout(kill));
    }
    respond?.(failure(reason));
    respond = undefined;
  }
  async function request(body: string) {
    const { op, path } = JSON.parse(body);
    if (op === "openVS")
      return JSON.stringify({ result: await openNotebook(path) });
    if (op === "stop") {
      close();
      return "{}";
    }
    if (respond) return failure("Kernel busy");
    if (!child) {
      if (!["start", "list"].includes(op))
        return failure("Kernel expired. Restart it.");
      const proc = (child = launch());
      let buffer = "";
      const lost = () => {
        if (child === proc)
          close(
            "Python bridge unavailable. Check python3, jupyter_client and PI_NOTEBOOK_PYTHON.",
          );
      };
      proc.on("error", lost);
      proc.on("close", lost);
      proc.stdin.on("error", lost);
      proc.stderr.resume();
      proc.stdout.setEncoding("utf8");
      proc.stdout.on("data", (chunk) => {
        if (child !== proc) return;
        buffer += chunk;
        if (buffer.length > 3000000) return close("Output too large");
        if (buffer.endsWith("\n")) {
          const done = respond;
          respond = undefined;
          done?.(buffer);
          buffer = "";
        }
      });
    }
    clearTimeout(idle);
    idle = setTimeout(() => close(), 20 * 60 * 1000);
    const proc = child;
    return new Promise<string>((resolve) => {
      const timeout = setTimeout(() => close("Kernel timed out"), 40000);
      respond = (s) => {
        clearTimeout(timeout);
        resolve(s);
      };
      proc.stdin.write(JSON.stringify(JSON.parse(body)) + "\n");
    });
  }
  return { request, close };
}
export default defineFacet((host) => {
  host.serve(
    Kernel,
    (_params, _principal, _access, self) => {
      const worker = self.open(
        async () => session(),
        (s) => s.close(),
      );
      return { request: ({ body }) => worker.value.request(body) };
    },
    { admit: admitOwner },
  );
});
