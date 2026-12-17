"""Regenerate the README screenshots in docs/screenshots from demonstration mode.

Invented cases, simulated reviewers, fictional terminology and the synthetic dummy lexicon; nothing from the live
database. Needs Playwright and Chromium (see the README). Run: .venv/bin/python tools/readme_screenshots.py
"""
import json, os, sys, tempfile, threading
from pathlib import Path
R = Path(__file__).resolve().parents[1]; sys.path[:0] = [str(R), str(R / "tests")]
from farajamh.common import config
from farajamh.pipeline import App
from farajamh.webapp import server
from conftest import approved_mapping
from playwright.sync_api import sync_playwright
OUT = R / "docs/screenshots"
cfg = config(R / "config.yaml"); cfg["storage"] = str(Path(tempfile.mkdtemp()) / "demo.sqlite")
cfg["dictionary"] = {"path": str(R / "pilot/workshop-dummy/dictionary.json")}
for i, p in cfg["identities"].items(): os.environ[p["token_env"]] = "token-" + i
app = App(cfg)
sources = {s["utterance_id"]: s for s in map(json.loads, (R / "pilot/utterances.jsonl").read_text().splitlines())}
done, _, _ = approved_mapping(app, sources["SYN01"])
app.run(sources["SYN02"])
http = server(cfg, 0); threading.Thread(target=http.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{http.server_port}"
with sync_playwright() as p:
    b = p.chromium.launch(); pg = b.new_page(viewport={"width": 1280, "height": 860}, device_scale_factor=1.5); errs = []
    pg.on("pageerror", lambda e: errs.append(str(e)))
    pg.goto(base); pg.wait_for_timeout(500); pg.screenshot(path=OUT / "welcome.png")
    pg.evaluate("localStorage.setItem('farajaQueueFilter','all')"); pg.reload()
    pg.fill("#token", "token-demo_ke"); pg.click("#connect"); pg.wait_for_selector("#queue button")
    def open_case(uid):
        pg.click(f"#queue button[data-id='{uid}']")
        pg.wait_for_function(f"() => document.querySelector('#caseLine')?.textContent.startsWith('{uid}')")
    def step(name):
        pg.click(f"#stepStrip .step-chip[data-pane='{name}']"); pg.wait_for_timeout(250)
        # Sticky bars would cover element captures; release them for the screenshot only.
        pg.evaluate("for (const e of document.querySelectorAll('body *')) { const p = getComputedStyle(e).position; if (p === 'sticky') e.style.position = 'static' }")
    open_case("SYN02"); step("modelsStep")
    rows = pg.locator(".ratingRow")
    for i, (l, c) in enumerate([("correct", "partly_correct"), ("correct", "correct")][: rows.count()]):
        rows.nth(i).locator(f"label:has(input[data-key='literal'][value='{l}'])").click()
        rows.nth(i).locator(f"label:has(input[data-key='contextual'][value='{c}'])").click()
    pg.locator(".cmp").screenshot(path=OUT / "model-comparison.png")
    pg.once("dialog", lambda d: d.accept())
    open_case("SYN01"); step("meaningStep")
    # A fixed date reads better than "today" in a README.
    pg.evaluate("for (const m of document.querySelectorAll('.doneSummary .meta')) m.textContent = m.textContent.replace(/today at \d\d:\d\d/, '17 Dec 2026')")
    pg.locator("#meaningStep").screenshot(path=OUT / "meaning-summary.png")
    step("termStep"); pg.locator("#termSummary").screenshot(path=OUT / "terminology-summary.png")
    step("recordStep"); pg.locator("#caseProgress").screenshot(path=OUT / "record-status.png")
    print("errors", errs); b.close()
http.shutdown()
