import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolvePopupMessage } from "../src/popup/messages.ts";

const readJson = (path) => JSON.parse(readFileSync(new URL(path, import.meta.url), "utf8"));
const en = readJson("../public/_locales/en/messages.json");
const bn = readJson("../public/_locales/bn/messages.json");
const sv = readJson("../public/_locales/sv/messages.json");
const manifest = readJson("../manifest.json");
const popup = readFileSync(new URL("../src/popup/App.tsx", import.meta.url), "utf8");

assert.equal(manifest.default_locale, "en");
for (const [locale, catalog] of [["bn", bn], ["sv", sv]]) {
  assert.deepEqual(Object.keys(catalog).sort(), Object.keys(en).sort(), locale + " catalog keys");
  for (const key of Object.keys(en)) {
    assert.ok(catalog[key].message.trim());
    assert.notEqual(catalog[key].message, en[key].message);
    assert.equal(resolvePopupMessage(key, (name) => catalog[name]?.message ?? ""), catalog[key].message);
    assert.equal(resolvePopupMessage(key, () => ""), en[key].message);
    assert.ok(popup.includes('popupText("' + key + '")'), key + " is not wired into the popup");
  }
}
console.log("test-popup-locale.mjs: OK");
