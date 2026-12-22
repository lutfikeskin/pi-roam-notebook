import { Tool } from "./controls.tsx";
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
import { parse, newId } from "./parse.ts";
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
import { useRef, useMemo } from "react";
// Extract text only. Never mount notebook HTML, styles, attributes or event handlers.
function TableOutput({ html, fallback }: { html: string; fallback: string }) {
  const rows = useMemo(() => {
    const template = document.createElement("template");
    template.innerHTML = html;
    const table = template.content.querySelector("table");
    if (!table || table.rows.length > 500) return [];
    return Array.from(table.rows, (r) =>
      Array.from(r.cells, (c) => ({
        header: c.tagName === "TH",
        text: c.textContent ?? "",
      })),
    );
  }, [html]);
  if (!rows.length) return <pre>{fallback}</pre>;
  return (
    <table>
      <tbody>
        {rows.map((row, i) => (
          <tr key={i}>
            {row.map((c, j) =>
              c.header ? <th key={j}>{c.text}</th> : <td key={j}>{c.text}</td>,
            )}
          </tr>
        ))}
      </tbody>
    </table>
  );
}
const tags = {
  details: ["open"],
  summary: [],
  strong: [],
  b: [],
  i: [],
  em: [],
  code: [],
  kbd: [],
  br: [],
  sup: [],
  sub: [],
  mark: [],
  u: [],
  hr: [],
  p: [],
  a: ["href", "title"],
  table: [],
  thead: [],
  tbody: [],
  tr: [],
  td: [],
  th: [],
} as const;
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
  useEffect(() => {
    if (runtime.busy) say(undefined);
  }, [runtime.busy]);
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
  function insert(kind: string, i = Math.min(selected + 1, cells.length)) {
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
  const [opening, setOpening] = useState(false);
  const area = useRef<HTMLTextAreaElement>(null);
  const root = useRef<HTMLDivElement>(null);
  function open() {
    const launch = () => {
      setOpening(true);
      say(undefined);
      void runtime
        .openVS()
        .then(say, () => say(messages.message("unavailable")))
        .finally(() => setOpening(false));
    };
    if (cells !== book.cells) runtime.confirmAction(t("confirmDisk"), launch);
    else launch();
  }
  function duplicate(i: number) {
    const next = cells.slice();
    const current = next[i]!;
    const copy = { ...current.original, source: current.source };
    if (copy.id || book.original.nbformat_minor >= 5) copy.id = newId();
    next.splice(i + 1, 0, { ...current, original: copy });
    change(next, i + 1);
  }
  function focusCell(i: number) {
    if (i < 0 || i >= cells.length) return;
    select(i);
    edit(false);
    requestAnimationFrame(() =>
      root.current?.querySelector<HTMLElement>(`[data-index="${i}"]`)?.focus(),
    );
  }
  function runCell(i: number, advance: boolean) {
    if (cells[i]?.kind === "code") {
      runtime.run(i);
      if (!runtime.ready) return;
    }
    edit(false);
    focusCell(advance && i + 1 < cells.length ? i + 1 : i);
  }
  function undo() {
    const prev = history.current.pop();
    if (prev) {
      set(prev);
      select(Math.min(selected, Math.max(0, prev.length - 1)));
      edit(false);
      say(undefined);
    }
  }
  function clearOutputs() {
    change(
      cells.map((c) =>
        c.kind === "code"
          ? {
              ...c,
              count: " ",
              outputs: [],
              original: { ...c.original, outputs: [], execution_count: null },
            }
          : c,
      ),
      selected,
    );
  }
  return (
    <div
      ref={root}
      className={s.book}
      tabIndex={0}
      onKeyDown={(e) => {
        if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "s") {
          e.preventDefault();
          e.stopPropagation();
          if (!runtime.busy) void save();
          return;
        }
        if (
          runtime.busy ||
          runtime.confirming ||
          e.target instanceof HTMLButtonElement ||
          e.target instanceof HTMLSelectElement ||
          e.target instanceof HTMLInputElement ||
          e.target instanceof HTMLAnchorElement
        )
          return;
        if (e.key === "Escape" && editing) {
          e.stopPropagation();
          focusCell(selected);
          return;
        }
        if (!cells.length) return;
        if (e.key === "Enter" && (e.shiftKey || e.ctrlKey || e.metaKey)) {
          e.preventDefault();
          e.stopPropagation();
          runCell(selected, e.shiftKey);
          return;
        }
        if (
          editing ||
          e.altKey ||
          e.metaKey ||
          e.ctrlKey ||
          (e.target instanceof HTMLElement && e.target.closest("summary"))
        )
          return;
        if (e.key === "ArrowUp") focusCell(selected - 1);
        else if (e.key === "ArrowDown") focusCell(selected + 1);
        else if (e.key === "Enter") edit(true);
        else if (e.key === "a" || e.key === "b")
          insert("code", selected + Number(e.key === "b"));
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      <div className={s.dock}>
        <fieldset disabled={runtime.confirming} className={s.bar}>
          <Tool
            icon="plus"
            label={t("code")}
            text={t("code")}
            disabled={runtime.busy}
            onClick={() => insert("code")}
          />
          <Tool
            icon="plus"
            label={t("markdown")}
            text={t("markdown")}
            disabled={runtime.busy}
            onClick={() => insert("markdown")}
          />
          <i />
          {runtime.controls}
          <i />
          <Tool
            icon="clear"
            label={t("clear")}
            disabled={runtime.busy || !cells.some((c) => c.outputs.length)}
            onClick={clearOutputs}
          />
          <Tool
            icon={folded ? "expand" : "fold"}
            label={folded ? t("expand") : t("collapse")}
            onClick={() => fold(!folded)}
          />
          <Tool
            icon="undo"
            label={t("undo")}
            disabled={runtime.busy || !history.current.length}
            onClick={undo}
          />
          <Tool
            icon="save"
            label={t("saveAs")}
            disabled={runtime.busy || busy}
            onClick={() => save()}
          />
          <Tool
            icon="download"
            label={t("download")}
            disabled={runtime.busy || busy}
            onClick={() => save(true)}
          />
          {runtime.owner && (
            <Tool
              icon="vs"
              label={t("openVS")}
              text="VS Code"
              disabled={opening || !runtime.available}
              onClick={open}
            />
          )}
          {runtime.picker}
        </fieldset>
        <div className={s.head}>
          <span>
            {dirty ? "● " + t("changed") + " · " : ""}
            {book.lang} · {t("count", cells.length)}
          </span>
          <span role="status">
            {runtime.busy || !notice ? runtime.state : t.render(notice)}
          </span>
        </div>
        {runtime.panel}
      </div>
      <fieldset
        disabled={runtime.busy || runtime.confirming}
        className={s.body}
      >
        {cells.map((c, i) => {
          const active = i === selected,
            writing = active && editing;
          return (
            <section
              key={c.original.id ?? i}
              data-index={i}
              data-kind={c.kind}
              tabIndex={active ? 0 : -1}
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
              {c.kind === "code" && (
                <div className={s.gutter}>
                  {runtime.owner && (
                    <Tool
                      icon="play"
                      label={t("run")}
                      disabled={!runtime.available}
                      data-running={runtime.running === i}
                      onClick={() => runtime.run(i)}
                    />
                  )}
                  <code>[{runtime.running === i ? "*" : c.count}]</code>
                </div>
              )}
              <div className={s.between} onClick={(e) => e.stopPropagation()}>
                <Tool
                  icon="plus"
                  label={t("code")}
                  text={t("code")}
                  onClick={() => insert("code", i + 1)}
                />
                <Tool
                  icon="plus"
                  label={t("markdown")}
                  text={t("markdown")}
                  onClick={() => insert("markdown", i + 1)}
                />
              </div>
              <div className={s.tools} onClick={(e) => e.stopPropagation()}>
                {c.kind === "code" && runtime.owner && (
                  <Tool
                    icon="debug"
                    label={t("debug")}
                    disabled={!runtime.available}
                    onClick={() => {
                      select(i);
                      runtime.run(i, true);
                    }}
                  />
                )}
                <Tool
                  icon="up"
                  label={t("up")}
                  disabled={!i}
                  onClick={() => change(move(cells, i, i - 1), i - 1)}
                />
                <Tool
                  icon="down"
                  label={t("down")}
                  disabled={i === cells.length - 1}
                  onClick={() => change(move(cells, i, i + 1), i + 1)}
                />
                <Tool
                  icon="copy"
                  label={t("duplicate")}
                  onClick={() => duplicate(i)}
                />
                <Tool
                  icon={writing ? "done" : "edit"}
                  label={writing ? t("done") : t("edit")}
                  onClick={() => {
                    select(i);
                    runtime.clear();
                    edit(!writing);
                  }}
                />
                <Tool
                  icon="trash"
                  label={t("remove")}
                  onClick={() =>
                    change(
                      cells.filter((_, j) => j !== i),
                      Math.min(i, cells.length - 2),
                    )
                  }
                />
              </div>
              {writing ? (
                <>
                  {runtime.ready && c.kind === "code" && (
                    <div className={s.assist}>
                      <button
                        onClick={() =>
                          area.current && runtime.assist(area.current, i)
                        }
                      >
                        {t("suggest")} · Ctrl+Space
                      </button>
                      <button
                        onClick={() =>
                          area.current && runtime.assist(area.current, i, true)
                        }
                      >
                        {t("help")} · F1
                      </button>
                    </div>
                  )}
                  <textarea
                    ref={area}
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
                  onDoubleClick={(e) => {
                    if (
                      runtime.busy ||
                      runtime.confirming ||
                      (e.target as HTMLElement).closest("summary,button,a")
                    )
                      return;
                    select(i);
                    edit(true);
                  }}
                >
                  {c.kind === "markdown" ? (
                    <Markdown text={c.source} allowedTags={tags} />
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
                    ) : o.table ? (
                      <TableOutput
                        key={j}
                        html={o.table}
                        fallback={o.text || t("noPreview")}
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
