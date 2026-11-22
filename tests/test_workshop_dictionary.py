import json
import shutil

import openpyxl
import pytest

from conftest import ROOT, curated
from farajamh import workshop_dictionary as wd
from farajamh.dictionary import evidence

MASTER = ROOT / "outputs/lexicon/FarajaMH_Lexicon_master.xlsx"


@pytest.fixture
def master(cfg, tmp_path):
    """Copies of the master workbook and dictionary JSON, wired into the test config."""
    book, target = tmp_path / "book" / MASTER.name, tmp_path / "book" / "dictionary.json"
    book.parent.mkdir()
    shutil.copy(MASTER, book)
    shutil.copy(ROOT / "pilot/lexicon/dictionary.json", target)
    cfg["dictionary"] = {"path": str(target), "workbook": str(book)}
    return book, target


def real_case(app, monkeypatch, sense_changes=None):
    """Fixture cases are simulated and never proposed; treat this one as a real, connected-mode review."""
    if getattr(app, "last_workbook_sync", None):
        app.last_workbook_sync.join()  # the save's own background sync (which sees a simulated case) finishes first
    original = app.store.get
    monkeypatch.setattr(app.store, "get", lambda uid: {**original(uid), "mode": "connected"})
    senses = app.store.senses
    monkeypatch.setattr(app.store, "senses", lambda: [{**s, "simulated": False, **(sense_changes or {})} for s in senses()])


def sheet_rows(book):
    rows = list(openpyxl.load_workbook(book, read_only=True)[wd.SHEET].iter_rows(values_only=True))
    header = wd._header(rows)
    return [dict(zip(rows[header], r)) for r in rows[header + 1:] if r[0]]


def test_reviewed_new_expression_is_written_back_as_system_proposal(app, sources, master, monkeypatch, tmp_path):
    book, target = master
    curated(app, sources[0])
    real_case(app, monkeypatch)
    report = wd.sync(app.cfg, app)
    uid = sources[0]["utterance_id"]
    assert report["state"] == "UPDATED" and report["proposals_added"] == [f"SYSTEM_{uid} ({sources[0]['original_text']})"]
    row = sheet_rows(book)[-1]
    assert (row["Source"], row["Review status"], row["Source reference"], row["Expression (verbatim)"]) == ("System proposal", "Needs review", uid, sources[0]["original_text"])
    assert row["Mapping note / reason"].startswith("Reviewed in the app: concept FARAJA:test") and row["Session ID"] == "SYSTEM"
    assert row["Normalised key (auto)"] == f'=IF(H{len(sheet_rows(book)) + 4}="","",LOWER(TRIM(H{len(sheet_rows(book)) + 4})))'
    # A dated backup was taken before writing, and the JSON was rebuilt from the workbook.
    assert len(list((tmp_path / "workbook-backups").glob("*.xlsx"))) == 1
    library = json.loads(target.read_text())
    assert library["source_sha256"] == wd.sha256(book) and library["version"].startswith("master-")
    found = evidence(app.cfg, {"original_text": sources[0]["original_text"]})
    exact = [e for e in found["entries"] if e["match_type"] == "exact expression"]
    assert [(e["origin"], e["from_case"]) for e in exact] == [("System proposal", uid)]
    # Nothing new: the next sync neither writes nor backs up again.
    assert wd.sync(app.cfg, app)["state"] == "UNCHANGED"
    assert len(list((tmp_path / "workbook-backups").glob("*.xlsx"))) == 1


def test_team_edits_are_read_back_and_withdrawn_rows_stay_withdrawn(app, sources, master, monkeypatch):
    book, target = master
    curated(app, sources[0])
    real_case(app, monkeypatch)
    wd.sync(app.cfg, app)
    workbook = openpyxl.load_workbook(book)
    sheet = workbook[wd.SHEET]
    header = next(r for r in range(1, sheet.max_row + 1) if sheet.cell(r, 1).value == "Idiom ID")
    status_col = [c.value for c in sheet[header]].index("Review status") + 1
    last = max(r for r in range(header, sheet.max_row + 1) if sheet.cell(r, 1).value)
    sheet.cell(last, status_col, "Withdrawn")
    workbook.save(book)
    report = wd.sync(app.cfg, app)
    assert report["state"] == "UPDATED" and not report["proposals_added"]
    assert sheet_rows(book)[-1]["Review status"] == "Withdrawn"
    assert not any(e["origin"] == "System proposal" for e in evidence(app.cfg, {"original_text": sources[0]["original_text"]})["entries"])


def test_open_workbook_is_not_written(app, sources, master, monkeypatch):
    book, _ = master
    curated(app, sources[0])
    real_case(app, monkeypatch)
    (book.parent / ("~$" + book.name)).write_text("excel lock")
    before = wd.sha256(book)
    report = wd.sync(app.cfg, app)
    assert wd.sha256(book) == before and not report["proposals_added"]
    assert "open in Excel" in report["warnings"][0]


def test_broken_workbook_keeps_the_last_dictionary(app, master):
    book, target = master
    workbook = openpyxl.load_workbook(book)
    sheet = workbook[wd.SHEET]
    header = next(r for r in range(1, sheet.max_row + 1) if sheet.cell(r, 1).value == "Idiom ID")
    sheet.cell(header + 1, [c.value for c in sheet[header]].index("Source") + 1, "Somewhere")
    workbook.save(book)
    before = target.read_text()
    report = wd.sync(app.cfg, app)
    assert report["state"] == "WARNING" and "Source must be one of" in report["warnings"][0]
    assert target.read_text() == before


@pytest.mark.parametrize("changes,flag", [({"reuse_approved": False}, None), ({}, "test"), ({}, "withdrawn")])
def test_only_reusable_active_concepts_are_proposed(app, sources, master, monkeypatch, changes, flag):
    d, _ = curated(app, sources[0])
    if flag:
        d = app.flag_case(sources[0]["utterance_id"], {"status": flag, "reason": "Early trial"}, "token-demo_ke", d["version"])
    real_case(app, monkeypatch, changes)
    assert wd.sync(app.cfg, app)["proposals_added"] == []


def test_simulated_fixture_concepts_are_never_proposed(app, sources, master):
    curated(app, sources[0])
    assert wd.sync(app.cfg, app)["proposals_added"] == []


def test_run_syncs_before_the_dictionary_check(app, sources, master):
    events = []
    app.run(sources[0], progress=events.append)
    stages = [e["stage"] for e in events]
    assert stages.index("dictionary_sync") == stages.index("dictionary") - 1
    assert next(e for e in events if e["stage"] == "dictionary_sync")["reason"].startswith(MASTER.name)


def set_status(book, entry_id, status):
    workbook = openpyxl.load_workbook(book)
    sheet = workbook[wd.SHEET]
    header = next(r for r in range(1, sheet.max_row + 1) if sheet.cell(r, 1).value == "Idiom ID")
    column = [c.value for c in sheet[header]].index("Review status") + 1
    row = next(r for r in range(header, sheet.max_row + 1) if sheet.cell(r, 1).value == entry_id)
    sheet.cell(row, column, status)
    workbook.save(book)


def test_unticking_reuse_removes_a_proposed_row(app, sources, master, monkeypatch, tmp_path):
    book, target = master
    curated(app, sources[0])
    real_case(app, monkeypatch)
    wd.sync(app.cfg, app)
    uid = sources[0]["utterance_id"]
    assert sheet_rows(book)[-1]["Idiom ID"] == f"SYSTEM_{uid}"
    real_case(app, monkeypatch, {"reuse_approved": False})
    report = wd.sync(app.cfg, app)
    assert report["proposals_removed"] == [f"SYSTEM_{uid} ({sources[0]['original_text']}: no longer approved for reuse)"]
    assert f"SYSTEM_{uid}" not in [r["Idiom ID"] for r in sheet_rows(book)]
    assert not any(e["id"] == f"SYSTEM_{uid}" for e in json.loads(target.read_text())["entries"])
    assert len(list((tmp_path / "workbook-backups").glob("*.xlsx"))) == 2  # one backup per write
    # Ticking it again brings the proposal back.
    real_case(app, monkeypatch, {"reuse_approved": True})
    assert wd.sync(app.cfg, app)["proposals_added"]


@pytest.mark.parametrize("status", ["Draft", "Reviewed", "Final", "Withdrawn"])
def test_rows_the_team_has_decided_stay(app, sources, master, monkeypatch, status):
    book, _ = master
    curated(app, sources[0])
    real_case(app, monkeypatch)
    wd.sync(app.cfg, app)
    uid = sources[0]["utterance_id"]
    set_status(book, f"SYSTEM_{uid}", status)
    real_case(app, monkeypatch, {"reuse_approved": False})
    report = wd.sync(app.cfg, app)
    assert not report["proposals_removed"] and f"Review status is {status}" in report["left_in_place"][0]
    assert sheet_rows(book)[-1]["Review status"] == status


def test_rows_from_another_database_are_never_removed(app, sources, master, monkeypatch):
    # A System proposal row whose case is not in this database is left alone.
    book, _ = master
    curated(app, sources[0])
    real_case(app, monkeypatch)
    wd.sync(app.cfg, app)
    other = wd.review_rows(app)[0][0] | {"Idiom ID": "SYSTEM_ELSEWHERE-1", "Expression (verbatim)": "elsewhere words", "Source reference": "ELSEWHERE-1"}
    wd.edit_rows(book, [other], [], book.parent / "bk")
    real_case(app, monkeypatch, {"reuse_approved": False})
    wd.sync(app.cfg, app)
    assert "SYSTEM_ELSEWHERE-1" in [r["Idiom ID"] for r in sheet_rows(book)]


def test_saving_a_concept_starts_a_background_sync(app, sources, master):
    curated(app, sources[0])
    assert app.last_workbook_sync is not None
    app.last_workbook_sync.join(timeout=30)
    assert not app.last_workbook_sync.is_alive()


def test_no_background_sync_without_a_workbook(app, sources):
    curated(app, sources[0])
    assert app.last_workbook_sync is None


def test_every_workshop_row_keeps_its_source(master):
    book, _ = master
    entries = wd.read_workbook(book)
    sources = {e["origin"] for e in entries}
    assert {"Kenya, Kisumu (clinician workshop)", "Tanzania, Morogoro (clinician workshop)", "System proposal"} <= sources <= set(wd.SOURCES)
    kisumu = next(e for e in entries if e["id"] == "KE-TBC-RA-DEP-002")
    assert (kisumu["expression"], kisumu["family_code"], kisumu["category_code"], kisumu["status"]) == ("sina raha", "F02", "E", "Draft")


def test_removing_a_row_keeps_every_normalised_key_on_its_own_row(app, sources, master, monkeypatch):
    book, _ = master
    curated(app, sources[0])
    real_case(app, monkeypatch)
    wd.sync(app.cfg, app)
    first = sheet_rows(book)[0]["Idiom ID"]
    wd.edit_rows(book, [], [first], book.parent / "bk")
    sheet = openpyxl.load_workbook(book)[wd.SHEET]
    header = next(r for r in range(1, sheet.max_row + 1) if sheet.cell(r, 1).value == "Idiom ID")
    key = [c.value for c in sheet[header]].index("Normalised key (auto)") + 1
    rows = [r for r in range(header + 1, sheet.max_row + 1) if sheet.cell(r, 1).value]
    assert all(sheet.cell(r, key).value == wd.key_formula("H", r) for r in rows)


def test_withdrawn_rows_and_recorded_alternatives(cfg, tmp_path):
    library = {"version": "v", "entries": [
        {"id": "A", "expression": "sina raha / sina amani", "status": "Draft", "meaning": "m"},
        {"id": "B", "expression": "sina amani", "status": "Withdrawn", "meaning": "m"}]}
    (tmp_path / "d.json").write_text(json.dumps(library))
    cfg["dictionary"] = {"path": str(tmp_path / "d.json")}
    found = evidence(cfg, {"original_text": "sina amani"})
    assert [(e["id"], e["match_type"]) for e in found["entries"]] == [("A", "exact match to one recorded alternative")]
