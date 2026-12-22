import { useKernel } from "./runtime.tsx";
import {
  defineFacet,
  Translations,
  withAbortSignal,
} from "@earendil-works/pi-roam/v1";
import { useAction } from "@earendil-works/pi-roam/v1/web";
import {
  fileViewer,
  type FileViewerProps,
} from "@earendil-works/pi-roam/v1/web/files";
import { Markdown, CodeBlock } from "@earendil-works/elanor-markdown/react";
import { useEffect, useEffectEvent, useState } from "react";
import { messages, type Notice } from "./messages.ts";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import { notebook } from "./plugin.ts";
import { parse } from "./parse.ts";
import s from "./view.module.css";

export default defineFacet((_host, self) => {
  self.contribute(Translations, messages.translations);
  fileViewer(self, {
    viewer: notebook.id("viewer"),
    title: messages.message("title"),
    extensions: ["ipynb", "ipyb"],
    holds: "text",
    component: Viewer,
  });
});
type Book = ReturnType<typeof parse>;
function Viewer({ file, onStatus }: FileViewerProps) {
  const { t } = useMessages(messages);
  const ask = useEffectEvent(useAction().overlap);
  const status = useEffectEvent(onStatus);
  const [loaded, set] = useState<{ file: typeof file; book: Book }>();
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    status({ kind: "loading" });
    void ask(async (ctx) => {
      if (file.size > 128 * 1024 * 1024) throw Error(t("tooLarge"));
      const url = await file.url("once", withAbortSignal(signal, ctx));
      const res = await fetch(url, { signal });
      if (!res.ok) throw Error(t("readError", res.status));
      return parse(await res.text(), t("invalid"));
    }).then((r) => {
      if (signal.aborted) return;
      if (r.kind === "failed") return status({ kind: "failed", text: r.error });
      set({ file, book: r.value });
      status({ kind: "shown" });
    });
    return () => controller.abort();
  }, [file]);
  if (loaded?.file !== file) return null;
  return (
    <Editor
      key={file.path}
      book={loaded.book}
      path={file.path}
      name={file.name}
    />
  );
}
import { add, move, serialize, type Cell } from "./parse.ts";
import { useRef } from "react";
function Editor({
  book,
  path,
  name,
}: {
  book: Book;
  path: string;
  name: string;
}) {
  const [cells, set] = useState(book.cells);
  const [saved, mark] = useState(book.cells);
  const [selected, select] = useState(0);
  const [editing, edit] = useState(false);
  const [folded, fold] = useState(false);
  const { t } = useMessages(messages);
  const [notice, say] = useState<Notice>();
  const history = useRef<Cell[][]>([]);
  const [busy, busySet] = useState(false);
  const runtime = useKernel(path, cells, set);
  const dirty = cells !== saved;
  useEffect(() => {
    if (!dirty) return;
    function warn(e: BeforeUnloadEvent) {
      e.preventDefault();
      e.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function change(next: Cell[], index: number, writing = false) {
    runtime.clear();
    if (next === cells) return;
    history.current = [...history.current.slice(-39), cells];
    set(next);
    select(Math.max(0, index));
    edit(writing);
    say(undefined);
  }
  function insert(kind: string) {
    const i = Math.min(selected + 1, cells.length);
    const next = cells.slice();
    next.splice(i, 0, add(kind, book.original.nbformat_minor));
    change(next, i, true);
  }
  async function save(download = false) {
    if (busy) return;
    busySet(true);
    try {
      const filename = name.replace(/\.ipyb$/i, ".ipynb");
      const blob = new Blob([serialize(book, cells)], {
        type: "application/x-ipynb+json",
      });
      const picker = (window as any).showSaveFilePicker;
      if (!download && picker) {
        const handle = await picker.call(window, { suggestedName: filename });
        const stream = await handle.createWritable();
        await stream.write(blob);
        await stream.close();
        mark(cells);
        say(messages.message("saved", handle.name));
      } else {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = filename;
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
        say(messages.message("downloaded"));
      }
    } catch (e) {
      if ((e as Error).name !== "AbortError")
        say(messages.message("saveError"));
    } finally {
      busySet(false);
    }
  }
  return (
    <div
      className={s.book}
      tabIndex={0}
      onKeyDown={(e) => {
        if (runtime.busy) return;
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          e.stopPropagation();
          void save();
        }
        if (e.key === "Escape" && editing) {
          e.stopPropagation();
          edit(false);
          e.currentTarget.focus();
        }
      }}
    >
      {runtime.panel}
      <fieldset disabled={runtime.busy} className={s.body}>
        <div className={s.bar}>
          <button onClick={() => insert("code")}>＋ {t("code")}</button>
          <button onClick={() => insert("markdown")}>＋ {t("markdown")}</button>
          <button
            title={t("undo")}
            disabled={!history.current.length}
            onClick={() => {
              const prev = history.current.pop();
              if (prev) {
                set(prev);
                select(Math.min(selected, Math.max(0, prev.length - 1)));
                edit(false);
                say(undefined);
              }
            }}
          >
            ↶
          </button>
          <button onClick={() => fold(!folded)}>
            {folded ? t("expand") : t("collapse")}
          </button>
          <button disabled={busy} onClick={() => save()}>
            {t("saveAs")}
          </button>
          <button disabled={busy} onClick={() => save(true)}>
            {t("download")}
          </button>
          {path.startsWith("/") && (
            <a
              title={t("openDisk")}
              href={
                "vscode://file" +
                path.split("/").map(encodeURIComponent).join("/")
              }
              onClick={(e) => {
                if (dirty && !window.confirm(t("confirmDisk")))
                  e.preventDefault();
              }}
            >
              {t("openVS")} ↗
            </a>
          )}
        </div>
        <div className={s.head}>
          {dirty ? `● ${t("changed")} · ` : ""}
          {book.lang} · {t("count", cells.length)} ·{" "}
          {notice ? t.render(notice) : t("hint")}
        </div>
        {cells.map((c, i) => {
          const active = i === selected,
            writing = active && editing;
          return (
            <section
              key={i}
              className={s.cell}
              data-active={active}
              onClick={() => {
                if (!active) {
                  runtime.clear();
                  select(i);
                  edit(false);
                }
              }}
            >
              <div className={s.tools}>
                {c.kind === "code" && runtime.ready && (
                  <>
                    <button title="Shift+Enter" onClick={() => runtime.run(i)}>
                      ▷ {t("run")}
                    </button>
                    <button onClick={() => runtime.run(i, true)}>
                      {t("debug")}
                    </button>
                  </>
                )}
                <code>
                  {c.kind === "code" ? `[${c.count}] ${book.lang}` : c.kind}
                </code>
                <button
                  title={t("up")}
                  disabled={!i}
                  onClick={(e) => {
                    e.stopPropagation();
                    change(move(cells, i, i - 1), i - 1);
                  }}
                >
                  ↑
                </button>
                <button
                  title={t("down")}
                  disabled={i === cells.length - 1}
                  onClick={(e) => {
                    e.stopPropagation();
                    change(move(cells, i, i + 1), i + 1);
                  }}
                >
                  ↓
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    select(i);
                    runtime.clear();
                    edit(!writing);
                  }}
                >
                  {writing ? t("done") : t("edit")}
                </button>
                <button
                  onClick={(e) => {
                    e.stopPropagation();
                    change(
                      cells.filter((_, j) => j !== i),
                      Math.min(i, cells.length - 2),
                    );
                  }}
                >
                  {t("remove")}
                </button>
              </div>
              {writing ? (
                <>
                  {runtime.ready && c.kind === "code" && (
                    <div className={s.tools}>
                      <button
                        onClick={(e) =>
                          runtime.assist(
                            e.currentTarget.parentElement!
                              .nextElementSibling as HTMLTextAreaElement,
                            i,
                          )
                        }
                      >
                        {t("suggest")} · Ctrl+Space
                      </button>
                      <button
                        onClick={(e) =>
                          runtime.assist(
                            e.currentTarget.parentElement!
                              .nextElementSibling as HTMLTextAreaElement,
                            i,
                            true,
                          )
                        }
                      >
                        {t("help")} · F1
                      </button>
                    </div>
                  )}
                  <textarea
                    autoFocus
                    aria-label={t("cell", i + 1)}
                    rows={Math.min(
                      30,
                      Math.max(3, c.source.split("\n").length + 1),
                    )}
                    spellCheck={false}
                    value={c.source}
                    onKeyDown={(e) => {
                      if (c.kind === "code" && runtime.ready) {
                        if (e.key === "Enter" && e.shiftKey) {
                          e.preventDefault();
                          e.stopPropagation();
                          runtime.run(i);
                          return;
                        }
                        if (
                          (e.ctrlKey && e.code === "Space") ||
                          e.key === "F1"
                        ) {
                          e.preventDefault();
                          e.stopPropagation();
                          runtime.assist(e.currentTarget, i, e.key === "F1");
                          return;
                        }
                      }
                      if (e.key === "Tab" && !e.shiftKey) {
                        e.preventDefault();
                        e.currentTarget.setRangeText(
                          "    ",
                          e.currentTarget.selectionStart,
                          e.currentTarget.selectionEnd,
                          "end",
                        );
                        e.currentTarget.dispatchEvent(
                          new Event("input", { bubbles: true }),
                        );
                      }
                    }}
                    onChange={(e) => {
                      const next = cells.slice();
                      next[i] = { ...c, source: e.target.value };
                      change(next, i, true);
                    }}
                  />
                </>
              ) : (
                <div
                  className={s.source}
                  onDoubleClick={() => {
                    select(i);
                    edit(true);
                  }}
                >
                  {c.kind === "markdown" ? (
                    <Markdown text={c.source} />
                  ) : c.kind === "code" ? (
                    <CodeBlock
                      code={c.source}
                      language={book.lang}
                      open={false}
                    />
                  ) : (
                    <pre>{c.source}</pre>
                  )}
                </div>
              )}
              {!folded && c.outputs.length > 0 && (
                <details open className={s.out}>
                  <summary>{t("output")}</summary>
                  {c.outputs.map((o, j) =>
                    o.mime ? (
                      <img
                        key={j}
                        loading="lazy"
                        alt={t("image")}
                        src={`data:${o.mime};base64,${o.data}`}
                      />
                    ) : (
                      <pre key={j} className={o.error ? s.error : undefined}>
                        {o.text || t("noPreview")}
                      </pre>
                    ),
                  )}
                </details>
              )}
            </section>
          );
        })}
      </fieldset>
    </div>
  );
}
