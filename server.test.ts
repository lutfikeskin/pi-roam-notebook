import { mkdtemp, copyFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { testServer, owner, person } from "@earendil-works/pi-roam/v1/testing";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/pi-roam/v1";
import { Kernel } from "./contract.ts";
import test from "node:test";
import assert from "node:assert/strict";
test("owner only kernel over Pi RPC", async (t) => {
  // Keep the test plugin outside node_modules containing the built-in plugins.
  const root = await mkdtemp(join(tmpdir(), "roam-notebook-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  for (const f of [
    "plugin.json",
    "package.json",
    "plugin.ts",
    "contract.ts",
    "server.ts",
    "desktop.ts",
    "controls.tsx",
    "bridge.ts",
    "messages.ts",
    "web.tsx",
    "runtime.tsx",
    "parse.ts",
    "view.module.css",
  ])
    await copyFile(f, join(root, f));
  const server = await testServer({ plugins: [root] }, ctx);
  try {
    const params = { id: crypto.randomUUID() };
    const guest = await server.client(
      await person(server, { name: "Guest" }, ctx),
      ctx,
    );
    await assert.rejects(async () => {
      const ref = await guest.get(Kernel, params, ctx);
      await ref.request({ body: '{"op":"list"}' }, ctx);
    });
    const client = await server.client(await owner(server, ctx), ctx);
    const ref = await client.get(Kernel, params, ctx);
    async function ask(op: string, args = {}) {
      const r = JSON.parse(
        await ref.request({ body: JSON.stringify({ op, ...args }) }, ctx),
      );
      assert.ok(!r.error, r.error);
      return r;
    }
    assert.equal(
      (await ask("openVS", { path: "../missing.ipynb" })).result,
      "missing",
    );
    const kernel = (await ask("list")).kernels[0];
    assert.ok(kernel);
    assert.ok(
      (await ask("start", { kernel, path: process.cwd() + "/example.ipynb" }))
        .ready,
    );
    let r = await ask("run", { code: "print(6*7)" });
    let text = "";
    while (true) {
      text += r.outputs.map((o: any) => o.text).join("");
      if (r.done) break;
      r = await ask("poll");
    }
    assert.match(text, /42/);
    await ask("stop");
  } finally {
    await server.close(ctx);
  }
});
