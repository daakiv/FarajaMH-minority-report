"""Two-way sync between the master lexicon workbook and the review app's dictionary JSON.

The team keeps the lexicon in the master workbook ("Lexicon" sheet). It has the same columns as the staff's
Lexicon 1-n sheets plus a Source column that says where each row came from: one of the workshops (Kisumu,
Morogoro, Naivasha...) or "System proposal" for an expression reviewed in this app. At the start of every new
expression the app:
  1. adds, as "System proposal" rows, reviewed local concepts that are not in the workbook yet; and
  2. rebuilds the dictionary JSON from the workbook when the workbook has changed.

A local concept becomes a proposal only when it is the latest version, approved for reuse, still matches its
meaning decision, is not simulated, its case is not flagged test/withdrawn, and its expression is not already
in the workbook. The sync also runs in the background right after a local concept is saved or a case is
flagged. When a concept stops qualifying (reuse unticked, case flagged, meaning reopened) its row is
removed, but only while its Review status is still "Needs review"; once the team has set any other status the
row is theirs and stays. The app never edits a row typed by the team, except for one column it owns:
"Terminology result (app)", which shows the latest terminology sign-off (approved concept, gap or deferred per
source) for every row whose expression was reviewed in the app, workshop rows included. Every gap is also listed
on the "Terminology gaps" sheet, which the app rewrites in full; both are recalculated at each sync, so edits
there are overwritten. Every write is preceded by a dated
backup and skipped while Excel has the workbook open. A row the team deletes is added again on the next
sync, so set Review status to Withdrawn rather than deleting it.
"""
import fcntl
import hashlib
import json
import os
import re
import shutil
import tempfile
import threading
from contextlib import contextmanager
from copy import copy
from datetime import datetime, timezone
from pathlib import Path

import openpyxl
from openpyxl.utils import get_column_letter

from .common import CATEGORY_FAMILIES, resolve

SHEET = "Lexicon"
ID_HEADER = "Idiom ID"
# Workbook header -> key. Same order as the staff's Lexicon sheets, with Source added after Idiom ID.
COLUMNS = {"Idiom ID": "id", "Source": "origin", "Session ID": "session", "Country": "country",
           "Workshop type": "workshop_type", "Room / group": "room", "DAP condition as recorded": "workshop_dap",
           "Expression (verbatim)": "expression", "Language / register": "language", "English gloss": "meaning",
           "Gloss origin": "gloss_origin", "Family as recorded": "family_recorded", "Proposed family code": "family_code",
           "Primary construct ID": "primary_construct", "Secondary construct ID": "secondary_construct",
           "Confidence (H/M/L)": "confidence", "Kiswahili / Sheng idiom (Y/N)": "kiswahili_idiom",
           "Severity (annotate)": "severity", "Causal use? (annotate)": "causal_use",
           "Reviewer decision (annotate)": "reviewer_decision", "Mapping note / reason": "note",
           "Review status": "status", "Source reference": "source_reference", "Normalised key (auto)": None}
SYSTEM = "System proposal"
# Where a row came from. Place names still to confirm are marked so; rename them here and in the workbook together.
SOURCES = ["Kenya, Kisumu (clinician workshop)", "Tanzania, Morogoro (clinician workshop)",
           "Kenya, CHP workshop (place to confirm)", "Kenya, Naivasha (PLE workshop)",
           "Tanzania, PLE workshop (place to confirm)", SYSTEM]
STATUSES = ["Draft", "Needs review", "Reviewed", "Final", "Withdrawn"]
NEW_PROPOSAL_STATUS = "Needs review"  # the only status the app sets, and the only one it will remove
# Family code -> (idiom family, workshop template code used by the app). From Seed register 0.
FAMILY_CODES = {"F01": ("Cognitive: Thinking too much", "C"), "F02": ("Sadness, grief, hopelessness", "E"),
                "F03": ("Heart-centred", "E"), "F04": ("Fear, worry, shock, trauma", "E"),
                "F05": ("Head, brain, somatic heat", "S"), "F06": ("Spirit, ancestral, witchcraft", "Sp"),
                "F07": ("Madness, severe disturbance", "Cl"), "F08": ("Context-specific", "Cs"),
                "F09": ("Other bodily", "Ob"), "F10": ("Risk/safety", "R")}
APP_CODE_TO_FAMILY = {"C": "F01", "E": "F02", "S": "F05", "Sp": "F06", "Cl": "F07", "Cs": "F08", "Ob": "F09"}
LANGUAGE_NAMES = {"sw": "Kiswahili", "en": "English"}
APP_COLUMN = "Terminology result (app)"  # app-owned; not one of the staff columns, added on first use
GAP_SHEET = "Terminology gaps"
GAP_HEADERS = ["Idiom ID", "Expression", "Approved meaning", "Vocabulary", "Search terms", "Candidates reviewed",
               "Reviewer's reason", "Case", "Local concept", "Reviewer", "Date"]
RESOURCE_NAMES = {"MFOEM": "MFOEM", "MFOMD": "MFOMD", "SNOMED_CT": "SNOMED CT"}
BACKUPS_KEPT = 30
_thread_lock = threading.Lock()


class SyncError(ValueError):
    pass


def normal(text):
    return " ".join(re.findall(r"\w+", str(text or "").casefold()))


def variants(expression):
    """The whole expression plus each "/"-separated alternative the workshop recorded ("sina raha / sina amani")."""
    parts = [expression] + (str(expression).split("/") if "/" in str(expression or "") else [])
    return [p.strip() for p in parts if p and p.strip()]


def sha256(path):
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def _header(rows):
    for index, row in enumerate(rows):
        if row and row[0] == ID_HEADER:
            return index
    raise SyncError(f"{SHEET} sheet has no '{ID_HEADER}' header row")


def key_formula(column_letter, row):
    return f'=IF({column_letter}{row}="","",LOWER(TRIM({column_letter}{row})))'


def read_workbook(path):
    """Entries from the master workbook. Raises SyncError listing every row to fix."""
    try:
        book = openpyxl.load_workbook(path, read_only=True, data_only=True)
    except Exception as exc:
        raise SyncError(f"Workbook could not be read ({type(exc).__name__}); is it half-saved or not an .xlsx?") from exc
    if SHEET not in book.sheetnames:
        raise SyncError(f"Workbook has no '{SHEET}' sheet")
    rows = list(book[SHEET].iter_rows(values_only=True))
    header = _header(rows)
    names = [COLUMNS.get(str(c).strip(), "terminology_result" if str(c).strip() == APP_COLUMN else None) if c else None for c in rows[header]]
    missing = [title for title, key in COLUMNS.items() if key and key not in names]
    if missing:
        raise SyncError(f"{SHEET} sheet is missing columns: {missing}")
    entries, problems = [], []
    for row in rows[header + 1:]:
        if not (row and isinstance(row[0], str) and row[0].strip()):
            continue
        cell = {n: (v.strip() if isinstance(v, str) else v) for n, v in zip(names, row) if n}
        if cell["origin"] not in SOURCES:
            problems.append(f"{cell['id']}: Source must be one of {SOURCES}, not {cell['origin']!r}")
        if cell["status"] not in STATUSES:
            problems.append(f"{cell['id']}: Review status must be one of {STATUSES}, not {cell['status']!r}")
        if not cell["expression"]:
            problems.append(f"{cell['id']}: Expression (verbatim) is empty")
        family, code = FAMILY_CODES.get(cell["family_code"] or "", (cell["family_recorded"] or "Not assigned", "undetermined"))
        constructs = ", ".join(c for c in (cell["primary_construct"], cell["secondary_construct"]) if c)
        entries.append({"id": cell["id"], "expression": cell["expression"], "meaning": cell["meaning"] or "(no English gloss recorded)",
                        "family": family, "family_code": cell["family_code"], "category_code": code,
                        "constructs": constructs, "confidence": cell["confidence"], "context_limits": cell["note"],
                        "source": " · ".join(str(x) for x in (cell["session"], cell["room"]) if x) or cell["origin"],
                        "workshop_dap": cell["workshop_dap"], "origin": cell["origin"], "status": cell["status"],
                        "reviewer_decision": cell["reviewer_decision"], "from_case": cell["source_reference"],
                        "country": cell["country"], "language": cell["language"], "synthetic": cell["origin"] == SYSTEM,
                        "approval_status": cell["status"], "external_mapping": None,
                        "terminology_result": cell.get("terminology_result")})
    ids = [e["id"] for e in entries]
    problems += [f"{i}: duplicate Idiom ID" for i in sorted({i for i in ids if ids.count(i) > 1})]
    if problems:
        raise SyncError("Workbook rows to fix: " + "; ".join(problems[:20]) + (f"; and {len(problems) - 20} more" if len(problems) > 20 else ""))
    return entries


def review_rows(app):
    """Return (rows for concepts that qualify, {Idiom ID: reason} for this database's concepts that no longer do).

    A concept qualifies when it is the latest version, approved for reuse, still matches its meaning decision,
    and its case is not flagged test/withdrawn. Simulated and fixture-mode concepts are never considered.
    """
    from .pipeline import excluded_case
    latest = {}
    for sense in app.store.senses():
        if sense["id"] not in latest or sense["version"] > latest[sense["id"]]["version"]:
            latest[sense["id"]] = sense
    rows, withdrawn = [], {}
    for sense in sorted(latest.values(), key=lambda s: (s["origin_utterance"], s["id"])):
        if sense.get("simulated"):
            continue
        case = app.store.get(sense["origin_utterance"])
        if case.get("mode") == "fixture":
            continue
        uid, n = sense["origin_utterance"], (re.search(r"-(\d+)$", sense["id"]) or [None, "1"])[1]  # meaning number in the concept ID
        entry_id = f"SYSTEM_{uid}" + ("" if n == "1" else f"_{n}")
        reason = ("no longer approved for reuse" if not sense.get("reuse_approved")
                  else f"case flagged {case['case_flag']['status']}" if excluded_case(case)
                  else "meaning changed since the concept was saved" if not app.sense_current(sense) else None)
        if reason:
            withdrawn[entry_id] = reason
            continue
        notes = sense.get("review_annotations") or {}
        code = notes.get("family_code") or "undetermined"
        family_code = APP_CODE_TO_FAMILY.get(code)
        language = (case.get("source") or {}).get("language")
        limits = sense.get("cultural_applicability")
        rows.append({"Idiom ID": entry_id, "Source": SYSTEM, "Session ID": "SYSTEM", "Room / group": "Review app",
                     "DAP condition as recorded": ", ".join(notes.get("dap_categories") or []) or "Not recorded",
                     "Expression (verbatim)": sense["source_label"].strip(),
                     "Language / register": LANGUAGE_NAMES.get(language, language),
                     "English gloss": (sense.get("meaning") or {}).get("meaning") or sense.get("english_gloss"),
                     "Gloss origin": "Review app",
                     "Family as recorded": CATEGORY_FAMILIES.get(code, [code.replace("_", " ")])[0],
                     "Proposed family code": family_code,
                     "Kiswahili / Sheng idiom (Y/N)": "Y" if language == "sw" else "N",
                     "Mapping note / reason": f"Reviewed in the app: concept {sense['id']} v{sense['version']}, by {sense['curator']['id']} on {sense['created_at'][:10]}"
                                              + (f". Context limits: {limits}" if limits else ""),
                     "Review status": NEW_PROPOSAL_STATUS, "Source reference": uid})
    for row in rows:
        withdrawn.pop(row["Idiom ID"], None)  # another current concept still backs this entry
    return rows, withdrawn


def _latest(reviews, resource, sense_id):
    current = [m for m in reviews if not m.get("stale") and m["decision"]["resource"] == resource and m["decision"]["sense_id"] == sense_id]
    return current[-1] if current else None


def _outcome(review):
    x, c = review["decision"], review.get("candidate") or {}
    if x["action"] == "approve":
        return f"{str(x['predicate']).split(':')[-1]} {c.get('label', '')} ({x['candidate_id']})".replace("  ", " ")
    return {"gap": "gap (none fits)", "unresolved": "deferred", "reject": f"rejected {x.get('candidate_id') or ''}".strip()}.get(x["action"], x["action"])


def terminology_results(app):
    """({normalised expression: [one line per signed-off meaning]}, [gap rows without Idiom ID]).

    Uses each case's latest current decision per source for its current local concepts. Test, withdrawn,
    fixture-mode and simulated cases are left out, as for proposals.
    """
    from .pipeline import excluded_case
    senses = {s["id"]: s for s in app.store.senses()}
    results, gaps = {}, []
    for d in app.store.all():
        if d.get("mode") == "fixture" or excluded_case(d) or not d.get("adjudication"):
            continue
        meanings = {h["id"]: h for h in d["adjudication"]["decision"]["meanings"]}
        for link in d.get("sense_links") or []:
            sense = senses.get(link["id"])
            if link.get("stale") or not sense or sense.get("simulated"):
                continue
            reviews = {r: _latest(d.get("mapping_reviews") or [], r, link["id"]) for r in RESOURCE_NAMES}
            if not any(reviews.values()):
                continue
            dates = sorted(m["timestamp"][:10] for m in reviews.values() if m)
            line = " · ".join(f"{name}: {_outcome(reviews[r]) if reviews[r] else 'not signed off'}" for r, name in RESOURCE_NAMES.items())
            uid = d["source"]["utterance_id"]
            results.setdefault(normal(sense["source_label"]), []).append(f"{line} [case {uid}, {dates[-1]}]")
            meaning = meanings.get(link["meaning_id"]) or {}
            for r, review in reviews.items():
                if not review or review["decision"]["action"] != "gap":
                    continue
                lookup = (d.get("terminology") or {}).get(r) or {}
                lookup = (lookup.get("by_meaning") or {}).get(link["meaning_id"], lookup)
                gaps.append({"Expression": sense["source_label"].strip(), "Approved meaning": meaning.get("meaning"),
                             "Vocabulary": RESOURCE_NAMES[r], "Search terms": ", ".join(lookup.get("queries") or meaning.get("search_terms") or []),
                             "Candidates reviewed": len(lookup.get("candidates") or []), "Reviewer's reason": review["decision"].get("rationale"),
                             "Case": uid, "Local concept": link["id"], "Reviewer": (review.get("identity") or {}).get("id"),
                             "Date": review["timestamp"][:10]})
    return results, gaps


def app_columns(entries, new_rows, removed, results, gaps):
    """What the app-owned column and gap sheet should hold: ({Idiom ID: text or None}, [gap rows])."""
    rows = [(e["id"], e["expression"]) for e in entries if e["id"] not in removed] + [(r["Idiom ID"], r["Expression (verbatim)"]) for r in new_rows]
    column, ids = {}, {}
    for entry_id, expression in rows:
        lines = list(dict.fromkeys(line for v in variants(expression) for line in results.get(normal(v), [])))
        column[entry_id] = " | ".join(lines) or None
        for v in variants(expression):
            ids.setdefault(normal(v), []).append(entry_id)
    sheet = [{"Idiom ID": ", ".join(ids.get(normal(g["Expression"]), [])) or "not in lexicon", **g} for g in gaps]
    return column, sorted(sheet, key=lambda g: (g["Date"], g["Case"], g["Vocabulary"]))


def read_app_columns(path):
    """The app-owned column and gap sheet as they are in the workbook now."""
    book = openpyxl.load_workbook(path, read_only=True, data_only=True)
    rows = list(book[SHEET].iter_rows(values_only=True))
    header = _header(rows)
    names = [str(c).strip() if c else None for c in rows[header]]
    column = {}
    if APP_COLUMN in names:
        i = names.index(APP_COLUMN)
        column = {r[0]: (r[i] if i < len(r) else None) for r in rows[header + 1:] if r and isinstance(r[0], str) and r[0].strip()}
    gaps = []
    if GAP_SHEET in book.sheetnames:
        gap_rows = list(book[GAP_SHEET].iter_rows(values_only=True))
        start = next((i for i, r in enumerate(gap_rows) if r and r[0] == GAP_HEADERS[0]), None)
        gaps = [] if start is None else [dict(zip(GAP_HEADERS, r)) for r in gap_rows[start + 1:] if r and r[0]]
    return column, gaps


def proposals(app):
    """Reviewed local concepts that qualify as System proposal rows (whether or not already in the workbook)."""
    return review_rows(app)[0]


def missing_proposals(app, entries, rows=None):
    known_ids = {e["id"] for e in entries}
    known_expressions = {normal(v) for e in entries for v in variants(e["expression"])}
    out, seen = [], set()
    for row in proposals(app) if rows is None else rows:
        key = normal(row["Expression (verbatim)"])
        if row["Idiom ID"] in known_ids or key in known_expressions or key in seen:
            continue
        seen.add(key)
        out.append(row)
    return out


def excel_open(path):
    path = Path(path)
    return (path.parent / ("~$" + path.name)).exists()


def edit_rows(path, rows, remove_ids, backup_dir, app_column=None, gaps=None):
    """Backup, remove the listed Idiom IDs, append rows with the last data row's styling, then (when given) fill the
    app-owned column and rewrite the gap sheet; atomic replace."""
    path = Path(path)
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    shutil.copy2(path, backup_dir / f"{path.stem}-{stamp}{path.suffix}")
    for old in sorted(backup_dir.glob(f"{path.stem}-*{path.suffix}"))[:-BACKUPS_KEPT]:
        old.unlink()
    book = openpyxl.load_workbook(path)
    sheet = book[SHEET]
    header = next(r for r in range(1, sheet.max_row + 1) if sheet.cell(r, 1).value == ID_HEADER)
    columns = {sheet.cell(header, c).value: c for c in range(1, sheet.max_column + 1) if sheet.cell(header, c).value}
    if app_column is not None and APP_COLUMN not in columns:
        column = max(columns.values()) + 1
        title = sheet.cell(header, column, APP_COLUMN)
        title._style = copy(sheet.cell(header, column - 1)._style)
        sheet.column_dimensions[get_column_letter(column)].width = 60
        columns[APP_COLUMN] = column
        if sheet.auto_filter.ref:
            sheet.auto_filter.ref = f"A{header}:{get_column_letter(column)}{sheet.max_row}"
    for r in sorted((r for r in range(header + 1, sheet.max_row + 1) if sheet.cell(r, 1).value in set(remove_ids)), reverse=True):
        sheet.delete_rows(r)
    last = max(r for r in range(header, sheet.max_row + 1) if sheet.cell(r, 1).value)
    for offset, row in enumerate(rows, start=1):
        for title, column in columns.items():
            cell = sheet.cell(last + offset, column, row.get(title))
            cell._style = copy(sheet.cell(last, column)._style)
    # Deleting rows does not move formulas, so every normalised key is rewritten against its own row.
    if "Normalised key (auto)" in columns:
        expression = get_column_letter(columns["Expression (verbatim)"])
        for r in range(header + 1, last + len(rows) + 1):
            if sheet.cell(r, 1).value:
                sheet.cell(r, columns["Normalised key (auto)"], key_formula(expression, r))
    if app_column is not None:
        for r in range(header + 1, last + len(rows) + 1):
            if sheet.cell(r, 1).value:
                # Assigned, not passed to cell(): openpyxl's cell() ignores None, so stale results would never clear.
                sheet.cell(r, columns[APP_COLUMN]).value = app_column.get(sheet.cell(r, 1).value)
    if gaps is not None:
        write_gap_sheet(book, gaps)
    handle, temp = tempfile.mkstemp(prefix="~$sync-", suffix=path.suffix, dir=path.parent)
    os.close(handle)
    try:
        book.save(temp)
        os.replace(temp, path)
    finally:
        if os.path.exists(temp):
            os.unlink(temp)


def write_gap_sheet(book, gaps):
    from openpyxl.styles import Font, PatternFill
    if GAP_SHEET in book.sheetnames:
        del book[GAP_SHEET]
    sheet = book.create_sheet(GAP_SHEET, index=1)
    sheet["A1"] = "Terminology gaps: where no concept in a vocabulary fits a reviewed expression"
    sheet["A1"].font = Font(bold=True, size=14)
    sheet["A2"] = ("Written by the review app at every sync from the latest sign-offs; edits here are overwritten. A gap is a "
                   "finding: the vocabulary does not describe this local expression of distress. Idiom ID is the Lexicon row "
                   "with the same expression, or 'not in lexicon' when its concept was not approved for reuse.")
    for column, title in enumerate(GAP_HEADERS, start=1):
        cell = sheet.cell(4, column, title)
        cell.font, cell.fill = Font(bold=True, color="FFFFFF"), PatternFill("solid", fgColor="6AA84F")
    for r, gap in enumerate(gaps, start=5):
        for column, title in enumerate(GAP_HEADERS, start=1):
            sheet.cell(r, column, gap.get(title))
    for letter, width in zip("ABCDEFGHIJK", (22, 30, 40, 12, 40, 11, 60, 18, 22, 14, 11)):
        sheet.column_dimensions[letter].width = width
    sheet.freeze_panes = "C5"
    if gaps:
        sheet.auto_filter.ref = f"A4:K{4 + len(gaps)}"


def write_json(path, entries, workbook, workbook_sha):
    version = "master-" + workbook_sha[:10]
    body = {"version": version, "synthetic": False, "curator_approved": False, "source_workbook": Path(workbook).name,
            "sources": {name: sum(e["origin"] == name for e in entries) for name in SOURCES},
            "source_sha256": workbook_sha, "synced_at": datetime.now(timezone.utc).isoformat(),
            "entries": [{**e, "version": version} for e in entries]}
    handle, temp = tempfile.mkstemp(prefix=".dictionary-", suffix=".json", dir=Path(path).parent)
    with os.fdopen(handle, "w") as out:
        out.write(json.dumps(body, ensure_ascii=False, indent=2) + "\n")
    os.replace(temp, path)
    return version


@contextmanager
def _locked(cfg):
    lock_path = resolve(cfg, cfg["storage"]).parent / "dictionary-sync.lock"
    lock_path.parent.mkdir(parents=True, exist_ok=True)
    with _thread_lock, open(lock_path, "w") as handle:
        fcntl.flock(handle, fcntl.LOCK_EX)
        try:
            yield
        finally:
            fcntl.flock(handle, fcntl.LOCK_UN)


def sync(cfg, app=None, write=True):
    """Sync before a new expression. Returns a report, or None when no master workbook is configured.

    Never raises for workbook problems: the last good dictionary stays in use and the report says why.
    """
    settings = cfg.get("dictionary") or {}
    if not settings.get("workbook") or not settings.get("path"):
        return None
    workbook, target = resolve(cfg, settings["workbook"]), resolve(cfg, settings["path"])
    backup_dir = resolve(cfg, settings.get("workbook_backups", str(Path(cfg["storage"]).parent / "workbook-backups")))
    report = {"state": "UNCHANGED", "workbook": workbook.name, "proposals_added": [], "warnings": []}
    with _locked(cfg):
        if not workbook.exists():
            report.update(state="WARNING", warnings=[f"Master workbook not found: {workbook.name}; using the last dictionary"])
            return report
        try:
            entries = read_workbook(workbook)
        except SyncError as exc:
            report.update(state="WARNING", warnings=[str(exc) + "; using the last dictionary"])
            return report
        rows, withdrawn = review_rows(app) if app else ([], {})
        new = missing_proposals(app, entries, rows) if app else []
        # A proposal whose concept stopped qualifying is removed while still "Needs review"; once the team has
        # set any other status the row is theirs and stays.
        system = [e for e in entries if e["origin"] == SYSTEM and e["id"] in withdrawn]
        remove = [e for e in system if e["status"] == NEW_PROPOSAL_STATUS]
        report["left_in_place"] = [f"{e['id']} ({withdrawn[e['id']]}, but Review status is {e['status']}, so the team's row stays)" for e in system if e["status"] != NEW_PROPOSAL_STATUS]
        report["proposals_pending"] = [r["Idiom ID"] for r in new]
        report["removals_pending"] = [e["id"] for e in remove]
        report["proposals_removed"] = []
        column, gaps = ({}, [])
        if app:
            column, gaps = app_columns(entries, new, {e["id"] for e in remove}, *terminology_results(app))
        now_column, now_gaps = read_app_columns(workbook) if app else ({}, [])
        stale = bool(app) and ({k: v for k, v in column.items() if v} != {k: v for k, v in now_column.items() if v and k in column} or gaps != now_gaps)
        report["terminology_gaps"] = len(gaps)
        if (new or remove or stale) and write:
            if excel_open(workbook):
                report["warnings"].append(f"{len(new)} proposal(s) to add, {len(remove)} to remove and the terminology results not written: the workbook is open in Excel. They will be applied at the next sync.")
            else:
                edit_rows(workbook, new, [e["id"] for e in remove], backup_dir, column if app else None, gaps if app else None)
                report["terminology_updated"] = stale
                report["proposals_added"] = [f"{r['Idiom ID']} ({r['Expression (verbatim)']})" for r in new]
                report["proposals_removed"] = [f"{e['id']} ({e['expression']}: {withdrawn[e['id']]})" for e in remove]
                entries = read_workbook(workbook)
        workbook_sha = sha256(workbook)
        current = json.loads(target.read_text()) if target.exists() else {}
        if current.get("source_sha256") != workbook_sha:
            old = {e["id"] for e in current.get("entries", [])}
            report["entries_added"] = [e["id"] for e in entries if e["id"] not in old]
            if write:
                report["version"] = write_json(target, entries, workbook, workbook_sha)
            report["state"] = "UPDATED"
        else:
            report["version"] = current.get("version")
        if report["warnings"]:
            report["state"] = "WARNING" if report["state"] == "UNCHANGED" else report["state"]
        report["entries"] = len(entries)
    return report


def sync_in_background(cfg):
    """Sync on its own connection after a concept or case flag is saved; the save itself never waits or fails."""
    settings = cfg.get("dictionary") or {}
    if not settings.get("workbook") or not settings.get("path"):
        return None
    def work():
        from .pipeline import App
        app = App(cfg)
        try:
            sync(cfg, app)
        except Exception:
            pass  # the next run's sync tries again
        finally:
            app.store.db.close()
    thread = threading.Thread(target=work, name="workbook-sync", daemon=True)
    thread.start()
    return thread


def summary(report):
    """One line for the run log."""
    parts = []
    if report.get("entries_added"):
        parts.append(f"{len(report['entries_added'])} new workbook entries")
    if report["proposals_added"]:
        parts.append("system proposals added: " + ", ".join(report["proposals_added"]))
    if report.get("proposals_removed"):
        parts.append("system proposals removed: " + ", ".join(report["proposals_removed"]))
    if report.get("left_in_place"):
        parts.append("kept: " + ", ".join(report["left_in_place"]))
    if report.get("terminology_updated"):
        parts.append(f"terminology results refreshed ({report['terminology_gaps']} gap(s) listed)")
    if report["state"] == "UPDATED" and not parts:
        parts.append("workbook edits picked up")
    parts += report["warnings"]
    return f"{report['workbook']}: " + ("; ".join(parts) if parts else f"up to date ({report.get('entries', 0)} entries)")
