import copy
import json
from pathlib import Path

import pytest

from farajamh.common import config
from farajamh.pipeline import App, applicability

ROOT = Path(__file__).resolve().parents[1]


@pytest.fixture(autouse=True, scope="session")
def master_files_untouched():
    """Tests must never write the master workbook or the repository dictionary."""
    files = [ROOT / "outputs/workshop-dummy/FarajaMH_Workshop_master_Pack.xlsx", ROOT / "pilot/workshop-dummy/dictionary.json",
             ROOT / "outputs/lexicon/FarajaMH_Lexicon_master.xlsx", ROOT / "pilot/lexicon/dictionary.json"]
    # The real master lexicon is kept out of the public repository; only check it where it exists.
    files = [f for f in files if f.exists()]
    before = [f.read_bytes() for f in files]
    yield
    assert [f.read_bytes() for f in files] == before, "A test changed a master workbook or a repository dictionary JSON"


@pytest.fixture
def cfg(tmp_path, monkeypatch):
    c = config(ROOT / "config.yaml")
    c["storage"] = str(tmp_path / "test.sqlite")
    for identity, profile in c["identities"].items():
        monkeypatch.setenv(profile["token_env"], "token-" + identity)
    return c


@pytest.fixture
def app(cfg):
    result = App(cfg)
    yield result
    result.store.db.close()


@pytest.fixture
def sources():
    return [json.loads(line) for line in (ROOT / "pilot/utterances.jsonl").read_text().splitlines()]


def review_payload(h, action="accept"):
    return {"action": action, "preferred": [copy.deepcopy(h)], "comment": "SIMULATED reviewer evidence comment", "evidence_refs": ["E1"],
        "uncertainties": [], "risk_signal": "not_flagged", "applicability_confirmed": False}


def reviewed(app, source):
    d = app.run(source)
    h = d["comparison"]["groups"][0]["hypotheses"][0]["hypothesis"]
    for identity in ("demo_ke", "demo_tz"):
        d = app.review(source["utterance_id"], review_payload(h), "token-" + identity, d["version"])
    return d, h


def adjudicated(app, source, action="approve"):
    d, h = reviewed(app, source)
    payload = {"action": action, "meanings": [h] if action == "approve" else [], "rationale": "SIMULATED human rationale", "evidence_refs": ["E1"], "risk_signal": "not_flagged"}
    return app.adjudicate(source["utterance_id"], payload, "token-demo_arbitrator", d["version"]), h


def curated(app, source):
    d, h = adjudicated(app, source)
    payload = {"sense_id": "FARAJA:test", "meaning_id": h["id"], "source_label": source["original_text"], "english_gloss": h["meaning"],
        "definition": "A reviewed synthetic sense", "synonyms": [], "cultural_applicability": "Synthetic context only", "example_refs": [source["utterance_id"]],
        "evidence_refs": ["E1"], "owner": "Test curator", "reuse_approved": True, "applicability": applicability(source)}
    return app.curate(source["utterance_id"], payload, "token-demo_curator", d["version"]), h


def approved_mapping(app, source):
    d, h = curated(app, source)
    payload = {"resource": "MFOEM", "action": "approve", "sense_id": "FARAJA:test", "candidate_id": "FIXTURE:MFOEM-emotional-pain",
        "predicate": "skos:relatedMatch", "rationale": "SIMULATED fit evidence", "evidence_refs": ["E1"]}
    d = app.mapping(source["utterance_id"], payload, "token-demo_curator", d["version"])
    # The other two sources are deferred, so sign-off is complete and the case is ready to export.
    for resource in ("MFOMD", "SNOMED_CT"):
        d = app.mapping(source["utterance_id"], {**payload, "resource": resource, "action": "unresolved", "candidate_id": None, "predicate": None,
            "rationale": "SIMULATED deferral"}, "token-demo_curator", d["version"])
    return d, h, payload
