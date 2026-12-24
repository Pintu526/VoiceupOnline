import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { SELF_HOSTED_TESSERACT_OPTIONS as options } from "../src/documentIntelligence/providers/tesseract.ts";

const asset = path => readFileSync(new URL("../public" + path, import.meta.url));
test("FC03 browser OCR serves every LSTM branch the pinned worker can select", () => {
  const worker = asset(options.workerPath).toString();
  for (const variant of ["", "simd-", "relaxedsimd-"]) {
    const file = "tesseract-core-" + variant + "lstm.wasm.js";
    assert.ok(worker.includes(file), file);
    const source = asset(options.corePath + "/" + file);
    assert.ok(source.length > 1000000, file);
    if (variant === "relaxedsimd-") {
      const normalized = source.toString().replaceAll("\r\n", "\n");
      assert.equal(createHash("sha256").update(normalized).digest("hex"),
        "861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3");
    }
  }
  for (const lang of ["eng", "hin", "ori"]) {
    const gz = asset(options.langPath + "/" + lang + ".traineddata.gz");
    assert.deepEqual([...gz.subarray(0, 2)], [31,139]);
  }
});
