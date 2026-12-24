# Self-Hosted Zero-Cost Tesseract OCR Assets

Pinned, self-hosted assets eliminating runtime CDN fetches and keeping INR 0 expenditure.

Chrome with relaxed SIMD selects `core/tesseract-core-relaxedsimd-lstm.wasm.js`.
This self-contained worker asset comes from tesseract.js-core 7.0.0 under
Apache-2.0 (see core/LICENSE). Its SHA-256 is
`861a536cf9ef8e63cb644d57bab39c388f37f7d6b6f60024b741c5f6b39a59b3`.
Keep the scalar and SIMD LSTM assets for browsers without relaxed SIMD.

- worker.min.js (	esseract.js@7.0.0, Apache-2.0 — see worker.min.js.LICENSE.txt)
- core/tesseract-core-{lstm,simd-lstm}.{js,wasm,wasm.js} (	esseract.js-core@7.0.0, Apache-2.0 — see core/LICENSE)
- lang/*.traineddata.gz (	esseract-ocr/tessdata_fast tag 4.1.0, Apache-2.0, gzipped for self-hosted gzip: true loading)

| Language | Raw bytes | Gzip bytes | SHA-256 (gzip) |
|---|---:|---:|---|
| eng | 4113088 | 1975928 | 22d975baf864a9d30757dccd47020e08c433ba4b2324d1edbfc645df996a15be |
| hin | 1122751 | 921573 | abdc590d1964261361b999fbe75c196eaae423115de20514b495aca026924746 |
| ori | 1480066 | 1068304 | 1aefce0a364d75b004e6bcf89444475a1cf0b308c5b24f74665cdeabb8d5c934 |
