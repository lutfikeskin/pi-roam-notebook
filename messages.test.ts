import test from "node:test";
import assert from "node:assert/strict";
import { createLanguage } from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
function translator(locale: string) {
  return messages.in(
    createLanguage(
      locale,
      { own: new Map(), catalogs: new Map(), locales: ["en", "tr"] },
      () => {},
    ),
  );
}
test("Pi Roam locale, regional Turkish and English fallback", () => {
  assert.equal(messages("select"), "Select Kernel");
  assert.equal(translator("tr-TR")("select"), "Kernel seç");
  assert.equal(translator("en-US")("count", 1), "1 cell");
  assert.equal(translator("fr-FR")("count", 2), "2 cells");
  assert.equal(translator("de")("runAll"), "Run All");
  const status = messages.message("running", 3);
  assert.equal(translator("tr").render(status), "Hücre 3 çalışıyor…");
  assert.equal(translator("en").render(status), "Running cell 3…");
});
test("all catalogs have the same keys and argument counts", () => {
  const shape = (catalog: object) =>
    Object.entries(catalog)
      .map(([key, v]) => [key, typeof v === "function" ? v.length : -1])
      .sort();
  const [first, ...others] = messages.translations;
  assert.equal(first!.locale, "en");
  for (const entry of others)
    assert.deepEqual(shape(entry.messages), shape(first!.messages));
});
