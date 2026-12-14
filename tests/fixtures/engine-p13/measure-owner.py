"""Measure cold owner homepage and guided-step feedback in local Chromium."""
import argparse
import functools
import gzip
import http.server
import json
from pathlib import Path
from statistics import median
import threading
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

parser = argparse.ArgumentParser()
parser.add_argument("revised", type=Path)
parser.add_argument("--previous", type=Path, required=True)
parser.add_argument("--chromium", default="/usr/bin/chromium")
args = parser.parse_args()


class EngineHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *_args):
        pass

    def do_GET(self):
        if urlparse(self.path).path in ("/engine", "/engine/create"):
            self.path = "/engine-shell.html"
        super().do_GET()


def measure(browser, directory):
    server = http.server.ThreadingHTTPServer(
        ("127.0.0.1", 0), functools.partial(EngineHandler, directory=str(directory))
    )
    threading.Thread(target=server.serve_forever, daemon=True).start()
    origin = f"http://127.0.0.1:{server.server_port}"
    measurements = []
    try:
        for _ in range(5):
            context = browser.new_context(viewport={"width": 1440, "height": 900}, reduced_motion="reduce")
            context.route("**/*", lambda route: route.continue_()
                          if urlparse(route.request.url).netloc == urlparse(origin).netloc else route.abort())
            page = context.new_page()
            page.add_init_script("""(() => {
              window.enginePerf = { lcp: 0, cls: 0 };
              new PerformanceObserver(list => {
                for (const entry of list.getEntries()) window.enginePerf.lcp = entry.startTime;
              }).observe({type:'largest-contentful-paint', buffered:true});
              new PerformanceObserver(list => {
                for (const entry of list.getEntries()) if (!entry.hadRecentInput) window.enginePerf.cls += entry.value;
              }).observe({type:'layout-shift', buffered:true});
            })()""")
            cdp = context.new_cdp_session(page)
            cdp.send("Network.enable")
            cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
            cdp.send("Network.emulateNetworkConditions", {
                "offline": False, "latency": 150, "downloadThroughput": 200_000, "uploadThroughput": 94_000
            })
            cdp.send("Emulation.setCPUThrottlingRate", {"rate": 4})
            page.goto(origin + "/engine")
            page.wait_for_function("window.enginePerf?.lcp > 0 && document.querySelector('.eo-hero h1')")
            page.wait_for_timeout(500)
            record = page.evaluate("window.enginePerf")
            paths = page.evaluate("""() => performance.getEntriesByType("resource")
              .map(entry => new URL(entry.name).pathname).filter(path => path.startsWith("/assets/"))""")
            record["homeGzipScriptBytes"] = sum(len(gzip.compress((directory / path[1:]).read_bytes(), mtime=0))
                                                 for path in set(paths) if path.endswith(".js"))
            page.get_by_role("link", name="Create my application").click()
            page.get_by_role("textbox", name="Business idea").fill("We sell products and offer repair services.")
            record["stepFeedbackMs"] = page.evaluate("""() => new Promise((resolve, reject) => {
              const button = document.querySelector('button[type=submit]');
              const start = performance.now();
              button.click();
              const next = () => {
                if (document.querySelector("fieldset.eo-model-choices")) {
                  requestAnimationFrame(() => resolve(performance.now() - start));
                } else if (performance.now() - start > 2000) reject(new Error("Step did not render"));
                else requestAnimationFrame(next);
              };
              requestAnimationFrame(next);
            })""")
            measurements.append(record)
            context.close()
    finally:
        server.shutdown()
        server.server_close()
    return {"samples": measurements, "median": {
        key: round(median(sample[key] for sample in measurements), 2) for key in measurements[0]
    }}


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=args.chromium)
    result = {"conditions": "5 cold samples per build, Chromium, 4× CPU, 1.6 Mbps download, 150 ms latency",
              "previous": measure(browser, args.previous), "revised": measure(browser, args.revised)}
    print(json.dumps(result, indent=2))
    measured = result["revised"]["median"]
    assert measured["lcp"] <= 2500 and measured["cls"] <= .05 and measured["stepFeedbackMs"] <= 200, measured
    browser.close()
