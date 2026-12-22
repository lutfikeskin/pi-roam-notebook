import { messages, type Notice } from "./messages.ts";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { Kernel } from "./contract.ts";
import { cell, type Cell } from "./parse.ts";
import s from "./view.module.css";
function errorNotice(error: string): Notice | string {
  switch (error) {
    case "Kernel busy":
      return messages.message("busy");
    case "Kernel expired. Restart it.":
      return messages.message("expired");
    case "Kernel timed out":
      return messages.message("timeout");
    case "Python bridge unavailable. Check python3, jupyter_client and PI_NOTEBOOK_PYTHON.":
      return messages.message("bridge");
    case "Output too large":
      return messages.message("large");
    case "Notebook folder not on Pi server":
      return messages.message("folder");
    case "Unknown Python kernel":
      return messages.message("unknown");
    case "Start kernel first":
      return messages.message("startFirst");
    case "No completion reply":
      return messages.message("noReply");
    case "Kernel stopped":
      return messages.message("stopped");
    default:
      return error;
  }
}
const nothing = [] as const;
const clean = (text: string) => text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
export function useKernel(
  path: string,
  cells: Cell[],
  update: import("react").Dispatch<import("react").SetStateAction<Cell[]>>,
) {
  const { t } = useMessages(messages);
  const me = useMe();
  const owner = me?.kind === "person" && me.owner;
  const [id] = useState(() => crypto.randomUUID());
  const hold = useHeld(Kernel, owner ? { id } : undefined, nothing);
  const api = hold.kind === "ready" ? hold.held.plain : undefined;
  const action = useAction(api);
  const [kernels, list] = useState<string[]>([]),
    [kernel, choose] = useState("");
  const [ready, connected] = useState(false),
    [busy, working] = useState(false);
  const [state, status] = useState<Notice | string>(""),
    [log, show] = useState("");
  const [paused, pause] = useState(false),
    [input, write] = useState("");
  const resume = useRef<((cmd: string) => void) | null>(null);
  const [help, hint] = useState<{
    items: string[];
    doc: string;
    insert: (v: string) => void;
  } | null>(null);
  const epoch = useRef(0),
    locked = useRef(false);
  useEffect(
    () => () => {
      epoch.current++;
      resume.current?.("q");
    },
    [],
  );
  async function send(op: string, args = {}) {
    if (!api) throw Error(t("offline"));
    const result = await action.overlap((ctx) =>
      api.request({ body: JSON.stringify({ op, ...args }) }, ctx),
    );
    if (result.kind === "failed") throw Error(result.error);
    const r = JSON.parse(result.value);
    if (r.error) throw Error(r.error);
    return r;
  }
  async function job(task: (ask: typeof send) => Promise<void>) {
    if (locked.current) return;
    locked.current = true;
    const ticket = ++epoch.current;
    working(true);
    hint(null);
    status("…");
    try {
      await task(async (op, args) => {
        if (ticket !== epoch.current) throw Error();
        const r = await send(op, args);
        if (ticket !== epoch.current) throw Error();
        return r;
      });
    } catch (e) {
      if (ticket === epoch.current) {
        status(errorNotice((e as Error).message));
        connected(false);
      }
    } finally {
      if (ticket === epoch.current) {
        locked.current = false;
        working(false);
        pause(false);
      }
    }
  }
  function stop() {
    epoch.current++;
    resume.current?.("q");
    resume.current = null;
    locked.current = true;
    pause(false);
    working(true);
    connected(false);
    status(messages.message("closing"));
    void send("stop")
      .then(
        () => status(messages.message("stopped")),
        (e) => status(e.message),
      )
      .finally(() => {
        working(false);
        locked.current = false;
      });
  }
  function start() {
    if (!kernel || !window.confirm(t("confirmStart", kernel, path))) return;
    void job(async (ask) => {
      connected(false);
      show("");
      await ask("start", { kernel, path });
      connected(true);
      status(messages.message("ready"));
    });
  }
  function run(index?: number, debug = false) {
    if (!ready || busy) return;
    if (index === undefined && !window.confirm(t("confirmRun"))) return;
    void job(async (ask) => {
      let next = cells;
      let trace = "";
      show("");
      for (const [i, c] of cells.entries()) {
        if (
          c.kind !== "code" ||
          !c.source.trim() ||
          (index !== undefined && i !== index)
        )
          continue;
        status(messages.message("running", i + 1));
        let r = await ask(debug ? "debug" : "run", { code: c.source });
        let outputs: any[] = [];
        while (true) {
          for (const o of r.outputs) {
            if (o.clear) outputs = [];
            else outputs.push(o);
            if (debug) trace += o.text || o.traceback?.join("\n") || "";
          }
          if (debug) show(clean(trace.slice(-6000)));
          else if (r.done) {
            next = next.slice();
            next[i] = cell({
              ...c.original,
              source: c.source,
              execution_count: r.count,
              outputs: outputs.slice(),
            });
            update(next);
          }
          if (r.done) break;
          if (r.paused) {
            pause(true);
            status(messages.message("paused"));
            const command = await new Promise<string>((resolve) => {
              resume.current = resolve;
            });
            pause(false);
            status(messages.message("debugging"));
            r = await ask("debugCommand", { command });
          } else r = await ask("poll");
        }
        if (r.failed) {
          status(messages.message("failed", i + 1));
          return;
        }
      }
      status(messages.message("completed"));
    });
  }
  function assist(area: HTMLTextAreaElement, i: number, inspect = false) {
    if (!ready || busy) return;
    const code = area.value,
      pos = Array.from(code.slice(0, area.selectionStart)).length;
    void job(async (ask) => {
      const r = await ask(inspect ? "inspect" : "complete", { code, pos });
      if (!area.isConnected || area.value !== code) return;
      status(messages.message("ready"));
      const points = Array.from(code);
      hint({
        items: r.matches,
        doc: clean(r.doc),
        insert: (v) => {
          if (!area.isConnected || area.value !== code) return;
          const prefix = points.slice(0, r.start).join("") + v;
          const source = prefix + points.slice(r.end).join("");
          update((current) => {
            if (current[i] !== cells[i]) return current;
            const next = current.slice();
            next[i] = { ...current[i]!, source };
            return next;
          });
          hint(null);
          requestAnimationFrame(() => {
            area.focus();
            area.setSelectionRange(prefix.length, prefix.length);
          });
        },
      });
    });
  }
  function command(cmd: string) {
    resume.current?.(cmd);
    resume.current = null;
    write("");
  }
  const panel = owner ? (
    <>
      <div className={s.bar}>
        <button
          disabled={busy || !api}
          onClick={() =>
            job(async (ask) => {
              const r = await ask("list");
              list(r.kernels);
              if (!ready) choose(r.kernels[0] || "");
              status(r.kernels.length ? "" : messages.message("none"));
            })
          }
        >
          {t("select")}
        </button>
        {kernels.length > 0 && (
          <>
            <select
              aria-label={t("python")}
              disabled={busy || ready}
              value={kernel}
              onChange={(e) => choose(e.target.value)}
            >
              {kernels.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <button disabled={busy} onClick={start}>
              {ready ? t("restart") : t("start")}
            </button>
          </>
        )}
        <button disabled={!ready || busy} onClick={() => run()}>
          ▷ {t("runAll")}
        </button>
        <button disabled={!busy && !ready} onClick={stop}>
          ■ {t("shutdown")}
        </button>
        <span role="status">
          {typeof state === "string" ? state : t.render(state)}
        </span>
      </div>
      {(paused || log) && (
        <div className={s.debug}>
          <pre>{log}</pre>
          {paused ? (
            <div className={s.bar}>
              {Object.entries({
                n: t("next"),
                s: t("step"),
                c: t("resume"),
                where: t("stack"),
                q: t("quit"),
              }).map(([k, v]) => (
                <button key={k} onClick={() => command(k)}>
                  {v}
                </button>
              ))}
              <input
                aria-label="Pdb"
                placeholder={t("command")}
                value={input}
                onChange={(e) => write(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && /^[pb] .+/.test(input))
                    command(input);
                }}
              />
            </div>
          ) : (
            <button onClick={() => show("")}>{t("close")}</button>
          )}
        </div>
      )}
      {help && (
        <div className={s.debug}>
          <button aria-label={t("close")} onClick={() => hint(null)}>
            ×
          </button>
          {help.items.map((v, i) => (
            <button key={i} onClick={() => help.insert(v)}>
              {v}
            </button>
          ))}
          <pre>{help.doc || (!help.items.length ? t("empty") : "")}</pre>
        </div>
      )}
    </>
  ) : null;
  return { busy, ready, run, assist, panel, clear: () => hint(null) };
}
