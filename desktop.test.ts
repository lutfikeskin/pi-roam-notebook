import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, symlink, writeFile, realpath } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { openNotebook } from "./desktop.ts";
test("VS Code receives only an existing absolute notebook, with special characters intact", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "notebooks-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "çalışma (1) & #2.ipynb");
  await writeFile(path, "{}");
  const other = join(root, "other.txt"),
    link = join(root, "link.ipynb");
  await writeFile(other, "");
  await symlink(other, link);
  const calls: string[] = [];
  const launch = async (p: string) => {
    calls.push(p);
  };
  for (const bad of [
    link,
    other,
    "../test.ipynb",
    "vscode://file/x.ipynb",
    root,
    path + ".ipynb",
  ])
    assert.equal(await openNotebook(bad, launch), "missing");
  assert.equal(await openNotebook(path, launch), "opened");
  assert.deepEqual(calls, [await realpath(path)]);
  assert.equal(
    await openNotebook(path, async () => {
      throw Error();
    }),
    "unavailable",
  );
});
