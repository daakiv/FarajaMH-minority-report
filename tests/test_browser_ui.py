"""Browser tests: the review page in a real (headless) Chromium, against a fixture-mode server.

They protect what reviewers do every day while the interface is redesigned: sign in, open a case, move through
every step, and see no JavaScript errors. Skipped when Playwright or its Chromium is not installed
(.venv/bin/pip install playwright==1.55.0 && .venv/bin/python -m playwright install chromium).
"""
import threading
import urllib.error
import urllib.request

import pytest

from conftest import adjudicated
from farajamh.webapp import server

playwright = pytest.importorskip("playwright.sync_api")
STEPS = ["runSummaryStep", "utteranceStep", "modelsStep", "dictionaryStep", "meaningStep", "termStep", "recordStep"]


@pytest.fixture
def base(cfg):
    http = server(cfg, 0)
    thread = threading.Thread(target=http.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{http.server_port}"
    http.shutdown()
    http.server_close()


@pytest.fixture
def page(base):
    with playwright.sync_playwright() as p:
        try:
            browser = p.chromium.launch()
        except Exception as exc:  # Chromium not downloaded
            pytest.skip(f"Chromium not available: {exc}")
        context = browser.new_context(viewport={"width": 1366, "height": 900})
        page = context.new_page()
        page.errors = []
        page.on("pageerror", lambda e: page.errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and page.errors.append(m.text))
        page.goto(base)
        yield page
        browser.close()


def sign_in(page, token="token-demo_ke"):
    page.fill("#token", token)
    page.click("#connect")
    page.wait_for_selector("#queue button")


def test_static_files_are_served_and_nothing_else(base):
    for name, kind in (("app.js", "text/javascript"), ("app.css", "text/css")):
        with urllib.request.urlopen(f"{base}/static/{name}") as response:
            assert response.headers["Content-Type"].startswith(kind) and response.read()
    for bad in ("../webapp.py", "..%2Fwebapp.py", "nope.js", "app.js.bak", "", "brand"):
        with pytest.raises(urllib.error.HTTPError) as err:
            urllib.request.urlopen(f"{base}/static/{bad}")
        assert err.value.code == 404


def test_sign_in_open_a_case_and_visit_every_step(app, sources, page):
    adjudicated(app, sources[0])
    assert not page.errors, page.errors
    sign_in(page)
    page.click(f"#queue button[data-id='{sources[0]['utterance_id']}']")
    page.wait_for_selector("#workspace:not([hidden])")
    for step in STEPS:
        page.click(f"#stepStrip .step-chip[data-pane='{step}']")
        assert page.is_visible(f"#{step}"), step
        others = [s for s in STEPS if s != step and page.is_visible(f"#{s}")]
        assert not others, f"{step} open together with {others}"
    page.click("#stepBack")
    assert page.is_visible("#termStep")
    assert not page.errors, page.errors


def test_wrong_token_is_refused_without_errors(page):
    page.fill("#token", "not-a-token")
    page.click("#connect")
    page.wait_for_timeout(500)
    assert not page.is_visible("#queue button")
    assert not [e for e in page.errors if "400" not in e], page.errors


def test_phone_width_has_no_sideways_scroll(app, sources, page):
    adjudicated(app, sources[0])
    page.set_viewport_size({"width": 390, "height": 844})
    sign_in(page)
    page.click(f"#queue button[data-id='{sources[0]['utterance_id']}']")
    page.wait_for_selector("#workspace:not([hidden])")
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")


def test_welcome_and_about_pages_need_no_sign_in_and_show_no_case_text(app, sources, base, page):
    adjudicated(app, sources[0])
    with urllib.request.urlopen(f"{base}/api/about") as response:
        body = response.read().decode()
    assert '"mode_kind":"demo"' in body and '"expressions_reviewed":1' in body
    assert sources[0]["original_text"] not in body and sources[0]["utterance_id"] not in body
    page.reload()
    page.wait_for_selector("#welcomeStats:not([hidden])")
    assert page.is_visible("#signInForm") and not page.is_visible("#main")
    assert page.inner_text("#modeBanner") == "Demonstration · simulated data"
    page.goto(base + "/about")
    assert page.inner_text("#modeBanner").startswith("Demonstration")
    # The workflow diagram explains each box on click; the example tabs switch panels.
    page.click(".flowNode[data-node='gaps']")
    assert page.inner_text("#flowDetail").startswith("Gap · terminology gap register")
    assert page.get_attribute(".flowNode[data-node='gaps']", "aria-pressed") == "true"
    assert page.is_visible("#panel-readings") and not page.is_visible("#panel-mapping")
    page.click("#tab-mapping")
    assert page.is_visible("#panel-mapping") and not page.is_visible("#panel-readings")
    page.focus("#tab-mapping")
    page.keyboard.press("ArrowRight")
    assert page.is_visible("#panel-readings")
    page.set_viewport_size({"width": 390, "height": 844})
    assert page.evaluate("document.documentElement.scrollWidth <= window.innerWidth + 1")
    assert not page.errors, page.errors


def test_empty_token_help_and_glossary(app, sources, page):
    adjudicated(app, sources[0])
    page.click("#connect")
    assert page.inner_text("#signInError") == "Enter your reviewer access token."
    sign_in(page)
    assert not page.is_visible("#welcome")
    page.click("#helpButton")
    assert page.is_visible("#helpDialog") and "Gap" in page.inner_text("#helpDialog")
    page.fill("#glossarySearch", "snomed")
    assert page.locator(".glossary dt:visible").count() == 1 and page.locator(".glossary dt:visible").inner_text() == "SNOMED CT"
    page.fill("#glossarySearch", "zzzz")
    assert page.is_visible("#glossaryEmpty")
    page.fill("#glossarySearch", "")
    page.click(".helpSteps summary:has-text('Terminology')")
    assert page.is_visible(".helpSteps details[open] p")
    page.click("#helpClose")
    assert not page.is_visible("#helpDialog")
    assert not page.errors, page.errors


@pytest.mark.parametrize("uid,title,roles", [
    ("SYN04", "All models agree on the meaning and context", ["all"]),
    ("SYN02", "A majority, with a minority reading kept for review", ["majority", "minority"]),
    ("SYN01", "The models are split evenly", ["competing", "competing"]),
    ("SYN03", "The models disagree; no majority", ["competing", "competing", "competing"]),
    ("SYN17", "Too few usable readings to compare", ["competing", "abstained", "failed"]),
    ("SYN15", "All models agree on the meaning and context", ["all", "failed"]),
])
def test_model_comparison_shows_every_outcome(app, sources, page, uid, title, roles):
    app.run(next(s for s in sources if s["utterance_id"] == uid))
    sign_in(page)
    page.click(f"#queue button[data-id='{uid}']")
    page.wait_for_selector("#workspace:not([hidden])")
    page.click("#stepStrip .step-chip[data-pane='modelsStep']")
    assert page.inner_text(".cmpVerdict strong") == title
    # The demo configuration groups by full meaning frame, and the note says so (the live one says category).
    assert "full meaning frame" in page.inner_text("#modelSummary") and "Groups are formed by category" not in page.inner_text("#modelSummary")
    found = page.eval_on_selector_all(".cmpGroup", "cards => cards.map(c => [...c.classList].find(x => x !== 'cmpGroup'))")
    assert found == roles
    # Every usable model appears once inside a group, with a Use button that fills step 5.
    models = app.store.get(uid)["models"]
    in_groups = sum(len(g["models"]) for g in app.store.get(uid)["comparison"]["groups"])
    listed = page.eval_on_selector_all(".cmpReading", "rows => rows.flatMap(r => r.dataset.models.split(','))")
    assert len(listed) == len(set(listed)) == in_groups
    shown = in_groups + page.locator(".cmpGroup.abstained, .cmpGroup.failed").count()
    assert shown == len(models), "every model must appear in the comparison"
    page.locator(".cmpReading button").first.click()
    assert page.is_visible("#meaningStep")
    assert not page.errors, page.errors


def test_case_panel_is_a_to_do_queue_and_can_be_hidden(app, sources, page):
    from conftest import approved_mapping
    approved_mapping(app, sources[0])            # complete
    adjudicated(app, sources[1])                 # still needs terminology
    done, todo = sources[0]["utterance_id"], sources[1]["utterance_id"]
    sign_in(page)
    ids = page.eval_on_selector_all("#queue button[data-id]", "b => b.map(x => x.dataset.id)")
    assert ids == [todo], "only work still to do is listed by default"
    assert page.get_attribute("#queueFilter button[aria-pressed=true]", "aria-pressed") == "true"
    assert page.inner_text("#queueFilter button[aria-pressed=true]").startswith("To do")
    # A completed case stays reachable, and stays visible while it is open.
    page.click("#queueFilter button:has-text('Complete')")
    page.click(f"#queue button[data-id='{done}']")
    page.wait_for_selector("#workspace:not([hidden])")
    page.click("#queueFilter button:has-text('To do')")
    assert page.inner_text(f"#queue button.pinned[data-id='{done}']").startswith(done)
    # Separate status lines on the Record step.
    page.click("#stepStrip .step-chip[data-pane='termStep']")  # deferred sources used to crash the page here
    assert "deferred" in page.inner_text("#candidateResults")
    page.click("#stepStrip .step-chip[data-pane='recordStep']")
    labels = page.eval_on_selector_all("#caseProgress .status b", "b => b.map(x => x.textContent)")
    assert labels == ["Meaning", "Terminology", "Safety", "Models", "Export"]
    # Hiding the case list gives the review the full width, and is remembered.
    page.click("#toggleCases")
    assert not page.is_visible("#casePanel") and page.is_visible("#showCases")
    page.reload()
    page.wait_for_selector("#showCases:not([hidden])")
    assert not page.is_visible("#casePanel")
    page.click("#showCases")
    assert page.is_visible("#casePanel")
    assert not page.errors, page.errors


def test_saved_meaning_lists_similar_lexicon_entries(app, cfg, sources, page):
    from farajamh.common import ROOT
    cfg["dictionary"] = {"path": str(ROOT.parent / "pilot/workshop-dummy/dictionary.json")}
    adjudicated(app, sources[0])
    sign_in(page)
    page.click(f"#queue button[data-id='{sources[0]['utterance_id']}']")
    page.wait_for_selector("#workspace:not([hidden])")
    page.click("#stepStrip .step-chip[data-pane='meaningStep']")
    assert page.is_visible("#relatedLexicon")
    assert "similar meaning, different words" in page.inner_text("#relatedLexicon")
    assert "Lexicon version" in page.inner_text("#relatedLexiconList")
    page.click("#stepStrip .step-chip[data-pane='dictionaryStep']")
    assert "listed in step 5" in page.inner_text("#dictionaryEvidence")
    assert not page.errors, page.errors
