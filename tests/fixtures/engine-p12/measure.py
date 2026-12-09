"""Measure the isolated built fixture with cold Chromium contexts."""
import argparse
import gzip
import json
from pathlib import Path
from statistics import median

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("build", type=Path)
parser.add_argument("--url", default="http://127.0.0.1:5183/tests/fixtures/engine-p12/")
parser.add_argument("--chromium", default="/usr/bin/chromium")
args = parser.parse_args()
assets = list((args.build / "assets").glob("*"))
sizes = {
    "incrementalJsGzipBytes": sum(len(gzip.compress(asset.read_bytes(), mtime=0)) for asset in assets
                                  if asset.suffix == ".js" and not asset.name.startswith("shared-react-")),
    "cssGzipBytes": sum(len(gzip.compress(asset.read_bytes(), mtime=0)) for asset in assets if asset.suffix == ".css"),
}
assert 0 < sizes["incrementalJsGzipBytes"] <= 40 * 1024, sizes
assert 0 < sizes["cssGzipBytes"] <= 12 * 1024, sizes

with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=args.chromium)
    samples = []
    for index in range(5):
        context = browser.new_context(viewport={"width": 1440, "height": 950}, reduced_motion="reduce")
        page = context.new_page()
        page.add_init_script("""(() => {
          window.enginePerf = { lcp: 0, cls: 0 };
          new PerformanceObserver(list => {
            for (const entry of list.getEntries()) window.enginePerf.lcp = entry.startTime;
          }).observe({type:'largest-contentful-paint', buffered:true});
          new PerformanceObserver(list => {
            for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.enginePerf.cls += entry.value;
          }).observe({type:'layout-shift', buffered:true});
        })();""")
        cdp = context.new_cdp_session(page)
        cdp.send("Network.enable")
        cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
        cdp.send("Network.emulateNetworkConditions", {
            "offline": False, "latency": 150, "downloadThroughput": 200_000, "uploadThroughput": 94_000
        })
        cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
        page.goto(args.url)
        page.wait_for_function("window.enginePerf.lcp > 0")
        page.wait_for_timeout(600)
        sample = page.evaluate("window.enginePerf")
        sample["feedback"] = page.evaluate("""() => new Promise(resolve => {
          const start = performance.now();
          document.querySelector('[aria-label="Mobile"]').click();
          const nextFrame = () => {
            if (document.querySelector('.engine-preview-frame').dataset.viewport === 'mobile') {
              requestAnimationFrame(() => resolve(performance.now() - start));
            } else requestAnimationFrame(nextFrame);
          };
          requestAnimationFrame(nextFrame);
        })""")
        samples.append(sample)
        context.close()
    stats = {key: round(median(item[key] for item in samples), 2) for key in samples[0]}
    print(json.dumps({"assets": sizes, "samples": samples, "median": stats,
                      "feedback": "scripted activation to next rendered frame, not field INP"}, indent=2))
    assert stats["lcp"] <= 2500 and stats["cls"] <= .05 and stats["feedback"] <= 200, stats
    browser.close()
