import assert from "node:assert/strict";

import { imageExtension } from "../src/utils/favicon.ts";

let passed = 0;
let failed = 0;

function check(name: string, body: () => void): void {
  try {
    body();
    passed += 1;
    console.log(`ok   ${name}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL ${name}`);
    console.log(`     ${(error as Error).message.split("\n").slice(0, 6).join("\n     ")}`);
  }
}

const bytes = (...values: number[]): Uint8Array => Uint8Array.from(values);

check("a PNG is recognised by its signature", () => {
  assert.equal(imageExtension(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a)), "png");
});

check("an ICO, a JPEG, a GIF and a WebP are recognised too", () => {
  assert.equal(imageExtension(bytes(0x00, 0x00, 0x01, 0x00, 0x10, 0x10)), "ico");
  assert.equal(imageExtension(bytes(0xff, 0xd8, 0xff, 0xe0)), "jpg");
  assert.equal(imageExtension(bytes(0x47, 0x49, 0x46, 0x38, 0x39, 0x61)), "gif");
  assert.equal(
    imageExtension(bytes(0x52, 0x49, 0x46, 0x46, 0x20, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50)),
    "webp",
  );
});

check("SVG is recognised with and without an XML declaration", () => {
  assert.equal(imageExtension(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>")), "svg");
  assert.equal(imageExtension(new TextEncoder().encode('<?xml version="1.0"?><svg/>')), "svg");
  assert.equal(imageExtension(new TextEncoder().encode("\n  <svg></svg>")), "svg");
});

check("anything else has no extension rather than a guessed one", () => {
  assert.equal(imageExtension(bytes(0x00, 0x01, 0x02, 0x03)), undefined);
  assert.equal(imageExtension(new TextEncoder().encode("not an image")), undefined);
  assert.equal(imageExtension(new Uint8Array()), undefined);
});

console.log(failed === 0 ? `\nall ${passed} checks passed` : `\n${failed} check(s) failed`);
process.exit(failed === 0 ? 0 : 1);
