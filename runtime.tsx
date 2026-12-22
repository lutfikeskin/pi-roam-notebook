import { Tool } from "./controls.tsx";
import { messages, type Notice } from "./messages.ts";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { Kernel } from "./contract.ts";
import { newId, cell, type Cell } from "./parse.ts";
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
  const interrupted = useRef(false);
  const stopSequence = useRef(false);
  const [running, markRunning] = useState<number>();
  const [prompt, askUser] = useState<{ text: string; accept: () => void }>();
  function confirmAction(text: string, accept: () => void) {
    askUser({ text, accept });
  }
  async function openVS() {
    const r = await send("openVS", { path });
    return messages.message(
      r.result === "opened"
        ? "opened"
        : r.result === "missing"
          ? "missing"
          : "unavailable",
    );
  }
  const me = useMe();
  const owner = me?.kind === "person" && me.owner;
  const [id] = useState(() => newId());
  const hold = useHeld(Kernel, owner ? { id } : undefined, nothing);
  const api = hold.kind === "ready" ? hold.held.plain : undefined;
  const action = useAction(api);
  const [candidate, pick] = useState<string>();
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
        markRunning(undefined);
        working(false);
        pause(false);
      }
    }
  }
  function stop() {
    pick(undefined);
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
        markRunning(undefined);
        working(false);
        locked.current = false;
      });
  }
  type Intent = { index?: number; debug: boolean };
  function discover(intent?: Intent) {
    void job(async (ask) => {
      const r = await ask("list");
      list(r.kernels);
      const first = r.kernels[0];
      choose(first || "");
      status(first ? "" : messages.message("none"));
      if (first && intent) start(first, intent);
    });
  }
  function start(name: string, intent?: Intent) {
    if (!name) return;
    const operation = intent
      ? intent.index === undefined
        ? t("confirmRun")
        : `${t(intent.debug ? "debug" : "run")} · ${t("cell", intent.index + 1)}`
      : "";
    confirmAction(
      [t("confirmStart", name, path), operation].filter(Boolean).join("\n"),
      () => execute(intent, name),
    );
  }
  function run(index?: number, debug = false) {
    if (busy || prompt) return;
    if (candidate !== undefined) {
      start(candidate, { index, debug });
      return;
    }
    const intent = { index, debug };
    if (!ready) {
      if (kernel) start(kernel, intent);
      else discover(intent);
      return;
    }
    if (index === undefined) {
      confirmAction(t("confirmRun"), () => execute(intent));
      return;
    }
    execute(intent);
  }
  function execute(intent?: Intent, launch?: string) {
    interrupted.current = false;
    stopSequence.current = false;
    void job(async (ask) => {
      if (launch) {
        connected(false);
        show("");
        await ask("start", { kernel: launch, path });
        pick(undefined);
        choose(launch);
        connected(true);
        status(messages.message("ready"));
      }
      if (!intent) return;
      const { index, debug } = intent;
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
        markRunning(i);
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
          else if (r.done || r.outputs.length) {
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
          } else if (interrupted.current) {
            interrupted.current = false;
            r = await ask("interrupt");
          } else r = await ask("poll");
        }
        if (stopSequence.current) {
          status(messages.message("stopped"));
          return;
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
  const controls = owner ? (
    <>
      <Tool
        icon="all"
        label={t("runAll")}
        text={t("runAll")}
        disabled={busy || !api}
        onClick={() => run()}
      />
      {running !== undefined && !paused && (
        <Tool
          icon="stop"
          label={t("interrupt")}
          text={t("interrupt")}
          onClick={() => {
            stopSequence.current = true;
            interrupted.current = true;
          }}
        />
      )}
      {(busy || ready) && (
        <Tool icon="shutdown" label={t("shutdown")} onClick={stop} />
      )}
      {ready && (
        <Tool
          icon="restart"
          label={t("restart")}
          disabled={busy}
          onClick={() => start(kernel)}
        />
      )}
    </>
  ) : null;
  const picker = owner ? (
    <div className={s.picker}>
      {!kernels.length || (ready && candidate === undefined) ? (
        <Tool
          icon="kernel"
          label={t("select")}
          text={ready ? kernel : t("select")}
          disabled={busy || !api}
          data-ready={ready}
          onClick={() => (ready ? pick(kernel) : discover())}
        />
      ) : (
        <>
          <select
            aria-label={t("python")}
            disabled={busy}
            value={candidate ?? kernel}
            onChange={(e) =>
              ready ? pick(e.target.value) : choose(e.target.value)
            }
          >
            {kernels.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <Tool
            icon="play"
            label={t("start")}
            text={t("start")}
            disabled={busy}
            onClick={() => start(candidate ?? kernel)}
          />
          {ready && (
            <button onClick={() => pick(undefined)}>{t("cancel")}</button>
          )}
        </>
      )}
    </div>
  ) : null;
  const panel = owner ? (
    <>
      {prompt && (
        <div role="alertdialog" className={s.prompt}>
          {prompt.text}
          <div className={s.bar}>
            <button onClick={() => askUser(undefined)}>{t("cancel")}</button>
            <button
              disabled={busy}
              onClick={() => {
                askUser(undefined);
                prompt.accept();
              }}
            >
              {t("accept")}
            </button>
          </div>
        </div>
      )}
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
  return {
    confirming: !!prompt,
    owner,
    available: !!api,
    openVS,
    confirmAction,
    controls,
    picker,
    running,
    state: typeof state === "string" ? state : t.render(state),
    busy,
    ready,
    run,
    assist,
    panel,
    clear: () => hint(null),
  };
}
