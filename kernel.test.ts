import { bridge } from "./bridge.ts";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import assert from "node:assert/strict";
import test from "node:test";
test(
  "real Python kernel: persistence, completion, introspection, errors and pdb",
  { timeout: 60000 },
  async () => {
    const p = spawn(
      process.env.PI_NOTEBOOK_PYTHON || "python3",
      ["-I", "-u", "-c", bridge],
      { stdio: ["pipe", "pipe", "inherit"] },
    );
    const lines = createInterface({ input: p.stdout })[Symbol.asyncIterator]();
    async function ask(op: string, args = {}) {
      p.stdin.write(JSON.stringify({ op, ...args }) + "\n");
      const r = JSON.parse((await lines.next()).value!);
      assert.ok(!r.error, r.error);
      return r;
    }
    async function run(op: string, args = {}) {
      let r = await ask(op, args);
      let out = [...r.outputs];
      while (!r.done && !r.paused) {
        r = await ask("poll");
        out.push(...r.outputs);
      }
      return {
        ...r,
        text: out.map((o) => o.text || o.data?.["text/plain"]).join(""),
      };
    }
    try {
      const kernel = (await ask("list")).kernels[0];
      assert.ok(kernel);
      await ask("start", { kernel, path: process.cwd() + "/test.ipynb" });
      await run("run", { code: "roam_test_var=40" });
      assert.equal((await run("run", { code: "roam_test_var+2" })).text, "42");
      assert.ok(
        (
          await ask("complete", { code: "roam_test_v", pos: 11 })
        ).matches.includes("roam_test_var"),
      );
      assert.ok((await ask("inspect", { code: "len", pos: 3 })).doc);
      assert.ok((await run("run", { code: "1/0" })).failed);
      assert.match(
        (await run("run", { code: "print('a'*1900000)" })).text,
        /Output truncated/,
      );
      const pending = await ask("run", {
        code: "import time; print('started',flush=True); time.sleep(10)",
      });
      assert.match(pending.outputs[0].text, /started/);
      assert.ok((await run("interrupt")).failed);
      assert.equal((await run("run", { code: "roam_test_var" })).text, "40");
      const start = await run("debug", { code: "x=123\ny=x+1\nprint(y)" });
      assert.ok(start.paused, JSON.stringify(start));
      const cmd = (command: string) => run("debugCommand", { command });
      assert.ok((await cmd("n")).paused);
      assert.match((await cmd("p x")).text, /123/);
      assert.match((await cmd("c")).text, /124/);
    } finally {
      p.stdin.end();
    }
  },
);
