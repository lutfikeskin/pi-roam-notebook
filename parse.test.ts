import test from "node:test";
import assert from "node:assert/strict";
import { add, parse, serialize, move } from "./parse.ts";
test("preserve unknown metadata, attachments and original outputs, including rich content", () => {
  const n = {
    nbformat: 4,
    nbformat_minor: 5,
    metadata: { custom: true },
    cells: [
      { cell_type: "markdown", attachments: { photo: {} }, source: ["hi"] },
      {
        cell_type: "code",
        source: "x",
        metadata: { tag: "test" },
        outputs: [
          {
            output_type: "display_data",
            data: {
              "text/html": "<script>bad()</script>",
              "text/plain": "safe",
            },
          },
        ],
      },
    ],
  };
  const b = parse(JSON.stringify(n));
  assert.deepEqual(JSON.parse(serialize(b, b.cells)), n);
  assert.equal(b.cells[1]!.outputs[0]!.text, "safe");
  const c = move([...b.cells, add("code", 5)], 2, 1);
  assert.ok(c[1]!.original.id);
  c[2] = { ...c[2]!, source: "y" };
  const saved = JSON.parse(serialize(b, c));
  assert.deepEqual(saved.cells[2], { ...n.cells[1], source: "y" });
  assert.deepEqual(saved.cells[0], n.cells[0]);
});
test("invalid notebook is rejected", () => {
  assert.throws(() => parse("null"));
  assert.throws(() => parse('{"cells":[null]}'));
});
