import { useAction, useHeld, useMe } from "@earendil-works/pi-roam/v1/web";
import { useEffect, useRef, useState } from "react";
import { Kernel } from "./contract.ts";
import { cell, type Cell } from "./parse.ts";
import s from "./view.module.css";
const nothing = [] as const;
const clean = (text: string) => text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "");
export function useKernel(
  path: string,
  cells: Cell[],
  update: import("react").Dispatch<import("react").SetStateAction<Cell[]>>,
) {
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
  const [state, status] = useState(""),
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
    if (!api) throw Error("Kernel bağlantısı yok");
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
        status((e as Error).message);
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
    status("Kapanıyor…");
    void send("stop")
      .then(
        () => status("Durduruldu"),
        (e) => status(e.message),
      )
      .finally(() => {
        working(false);
        locked.current = false;
      });
  }
  function start() {
    if (
      !kernel ||
      !window.confirm(
        `Pi sunucusunda ${kernel} başlatılsın mı?\n${path}\nYalnızca güvendiğiniz yerel dosyaları çalıştırın. Kod ve klasördeki modüller hesabınızın dosyalarına ve ağına erişebilir. Uzaktaki dosyalar desteklenmez. Önceki kernel kapanır.`,
      )
    )
      return;
    void job(async (ask) => {
      connected(false);
      show("");
      await ask("start", { kernel, path });
      connected(true);
      status("Hazır");
    });
  }
  function run(index?: number, debug = false) {
    if (!ready || busy) return;
    if (
      index === undefined &&
      !window.confirm(
        "Tüm kod hücreleri Pi sunucusunda sırayla çalışacak. Devam edilsin mi?",
      )
    )
      return;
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
        status(`Hücre ${i + 1} çalışıyor…`);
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
            status("Debug · Duraklatıldı");
            const command = await new Promise<string>((resolve) => {
              resume.current = resolve;
            });
            pause(false);
            status("Debug…");
            r = await ask("debugCommand", { command });
          } else r = await ask("poll");
        }
        if (r.failed) {
          status(`Hücre ${i + 1} hata verdi`);
          return;
        }
      }
      status("Tamamlandı");
    });
  }
  function assist(area: HTMLTextAreaElement, i: number, inspect = false) {
    if (!ready || busy) return;
    const code = area.value,
      pos = Array.from(code.slice(0, area.selectionStart)).length;
    void job(async (ask) => {
      const r = await ask(inspect ? "inspect" : "complete", { code, pos });
      if (!area.isConnected || area.value !== code) return;
      status("Hazır");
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
              status(r.kernels.length ? "" : "Python kernel bulunamadı");
            })
          }
        >
          Kernel seç
        </button>
        {kernels.length > 0 && (
          <>
            <select
              aria-label="Python kernel"
              disabled={busy || ready}
              value={kernel}
              onChange={(e) => choose(e.target.value)}
            >
              {kernels.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <button disabled={busy} onClick={start}>
              {ready ? "Yeniden başlat" : "Başlat"}
            </button>
          </>
        )}
        <button disabled={!ready || busy} onClick={() => run()}>
          ▷ Run All
        </button>
        <button disabled={!busy && !ready} onClick={stop}>
          ■ Kapat
        </button>
        <span role="status">{state}</span>
      </div>
      {(paused || log) && (
        <div className={s.debug}>
          <pre>{log}</pre>
          {paused ? (
            <div className={s.bar}>
              {Object.entries({
                n: "Next",
                s: "Step in",
                c: "Continue",
                where: "Stack",
                q: "Quit",
              }).map(([k, v]) => (
                <button key={k} onClick={() => command(k)}>
                  {v}
                </button>
              ))}
              <input
                aria-label="Pdb"
                placeholder="p x veya b 5"
                value={input}
                onChange={(e) => write(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && /^[pb] .+/.test(input))
                    command(input);
                }}
              />
            </div>
          ) : (
            <button onClick={() => show("")}>Kapat</button>
          )}
        </div>
      )}
      {help && (
        <div className={s.debug}>
          <button onClick={() => hint(null)}>×</button>
          {help.items.map((v, i) => (
            <button key={i} onClick={() => help.insert(v)}>
              {v}
            </button>
          ))}
          <pre>{help.doc || (!help.items.length ? "Sonuç yok" : "")}</pre>
        </div>
      )}
    </>
  ) : null;
  return { busy, ready, run, assist, panel, clear: () => hint(null) };
}
