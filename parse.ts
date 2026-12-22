// getRandomValues is available even when the embedded viewer lacks randomUUID.
export function newId() {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}
export function str(v: unknown): string {
  return typeof v === "string"
    ? v
    : Array.isArray(v)
      ? v.filter((x) => typeof x === "string").join("")
      : "";
}
function output(o: any) {
  const d = o?.data ?? {};
  for (const mime of ["image/png", "image/jpeg", "image/webp", "image/gif"]) {
    const data = str(d[mime]).replace(/\s/g, "");
    if (data && /^[A-Za-z0-9+/]+=*$/.test(data)) return { mime, data };
  }
  const error = o?.output_type === "error";
  const text = error
    ? (Array.isArray(o.traceback) ? o.traceback.map(str).join("\n") : "") ||
      `${str(o.ename)}: ${str(o.evalue)}`
    : str(o?.text) ||
      str(d["text/plain"]) ||
      str(d["text/markdown"]) ||
      (d["application/json"] != null
        ? JSON.stringify(d["application/json"], null, 2)
        : "");
  const html = str(d["text/html"]);
  return {
    table:
      html.length <= 1_000_000 && /<table[\s>]/i.test(html) ? html : undefined,
    error: error || o?.name === "stderr",
    text: text.replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, ""),
  };
}
export function cell(c: any) {
  if (!c || typeof c.cell_type !== "string") throw Error();
  return {
    original: c,
    kind: String(c.cell_type),
    source: str(c.source),
    count: Number.isInteger(c.execution_count)
      ? Number(c.execution_count)
      : " ",
    outputs: Array.isArray(c.outputs)
      ? (c.outputs as unknown[]).map(output)
      : [],
  };
}
export function parse(
  raw: string,
  invalid = "Invalid Jupyter notebook (expected nbformat 4).",
) {
  try {
    const n = JSON.parse(raw.replace(/^\uFEFF/, ""));
    if (!Array.isArray(n.cells)) throw Error();
    const lang =
      str(n.metadata?.language_info?.name) ||
      str(n.metadata?.kernelspec?.language) ||
      "python";
    return { original: n, lang, cells: (n.cells as unknown[]).map(cell) };
  } catch {
    throw Error(invalid);
  }
}
export type Cell = ReturnType<typeof cell>;
export type Book = ReturnType<typeof parse>;
export function add(kind: string, minor: number) {
  return cell({
    cell_type: kind,
    source: "",
    metadata: {},
    ...(minor >= 5 ? { id: newId() } : {}),
    ...(kind === "code" ? { execution_count: null, outputs: [] } : {}),
  });
}
export function serialize(book: Book, cells: Cell[]) {
  return (
    JSON.stringify(
      {
        ...book.original,
        cells: cells.map((c) =>
          c.source === str(c.original.source)
            ? c.original
            : { ...c.original, source: c.source },
        ),
      },
      null,
      1,
    ) + "\n"
  );
}
export function move(cells: Cell[], i: number, j: number) {
  if (j < 0 || j >= cells.length) return cells;
  const next = cells.slice();
  next.splice(j, 0, ...next.splice(i, 1));
  return next;
}
