"""Build the master lexicon workbook from the staff's Cultural Framework workbook.

Combines the "Lexicon 1 - ..." to "Lexicon n - ..." sheets into one "Lexicon" sheet with the same columns plus
a Source column (which workshop, or "System proposal"), and carries over the System proposal rows from the
previous master workbook. The review app then reads and writes this file (farajamh/workshop_dictionary.py).

    .venv/bin/python tools/build_lexicon_master.py FRAMEWORK.xlsx [--previous OLD_MASTER.xlsx] [--out PATH]

Re-run it only to rebuild from a newer framework file: it overwrites --out, so check first that the team has
not edited the master since (their edits would be lost). The previous master is never changed.
"""
import argparse
import sys
from datetime import date
from pathlib import Path

import openpyxl
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.datavalidation import DataValidation

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from farajamh import workshop_dictionary as wd  # noqa: E402

ROOT = Path(__file__).resolve().parents[1]
DEFAULT_OUT = ROOT / "outputs/lexicon/FarajaMH_Lexicon_master.xlsx"
DEFAULT_PREVIOUS = ROOT / "outputs/workshop-dummy/FarajaMH_Workshop_master_Pack.xlsx"
HEADER_ROW = 4
VALIDATION_ROWS = 5000
GREEN, WHITE, TITLE = "6AA84F", "FFFFFF", "274E13"
# Which Source each staff lexicon sheet becomes, by its number ("Lexicon 1 - Clinician KE" -> 1).
LEXICON_SOURCE = {1: wd.SOURCES[0], 2: wd.SOURCES[1], 3: wd.SOURCES[2], 4: wd.SOURCES[3], 5: wd.SOURCES[4]}
OLD_STATUS = {"Proposed": wd.NEW_PROPOSAL_STATUS, "Validated": "Reviewed", "Rejected": "Withdrawn"}
LISTS = {"Source": wd.SOURCES, "Country": ["Kenya", "Tanzania"],
         "Workshop type": ["Clinician-led", "CHP-led", "PLE-led", "To be confirmed"],
         "Confidence (H/M/L)": ["H", "M", "L"], "Kiswahili / Sheng idiom (Y/N)": ["Y", "N"],
         "Severity (annotate)": ["Transient", "Persistent", "Disabling", "Not determinable"],
         "Causal use? (annotate)": ["Yes", "No"],
         "Reviewer decision (annotate)": ["Accept", "Amend", "Reject", "Unmapped", "Withdraw"],
         "Review status": wd.STATUSES}
WIDTHS = {"Idiom ID": 21, "Source": 30, "Session ID": 15, "Country": 9, "Workshop type": 12, "Room / group": 12,
          "DAP condition as recorded": 14, "Expression (verbatim)": 34, "Language / register": 15, "English gloss": 30,
          "Gloss origin": 11, "Family as recorded": 20, "Mapping note / reason": 40, "Source reference": 24,
          "Normalised key (auto)": 18}


def staff_rows(framework):
    """(source, {header: value}) for every filled row of every Lexicon sheet."""
    book = openpyxl.load_workbook(framework, read_only=True)
    counts = {}
    for title in book.sheetnames:
        if not title.startswith("Lexicon "):
            continue
        number = int(title.split()[1])
        rows = list(book[title].iter_rows(values_only=True))
        header = next(i for i, r in enumerate(rows) if r and r[0] == wd.ID_HEADER)
        names = [str(c).strip() if c else None for c in rows[header]]
        counts[title] = 0
        for row in rows[header + 1:]:
            if row and isinstance(row[0], str) and row[0].strip():
                counts[title] += 1
                yield LEXICON_SOURCE[number], {n: v for n, v in zip(names, row) if n and n != "Normalised key (auto)"}
    print("Rows per staff sheet:", counts)


def previous_system_rows(previous):
    """System proposal rows from the old "Dummy dictionary" master, in the new columns."""
    if not previous or not Path(previous).exists():
        return []
    book = openpyxl.load_workbook(previous, read_only=True, data_only=True)
    if "Dummy dictionary" not in book.sheetnames:
        return []
    rows = list(book["Dummy dictionary"].iter_rows(values_only=True))
    header = next(i for i, r in enumerate(rows) if r and r[0] == "Entry ID")
    names = [str(c).strip() if c else None for c in rows[header]]
    out = []
    for row in rows[header + 1:]:
        cell = dict(zip(names, row))
        if cell.get("Origin") != "System proposal":
            continue
        code = cell.get("Workbook code")
        out.append({"Idiom ID": cell["Entry ID"], "Source": wd.SYSTEM, "Session ID": "SYSTEM", "Room / group": "Review app",
                    "DAP condition as recorded": cell.get("Workshop DAP category"), "Expression (verbatim)": cell.get("Expression"),
                    "Language / register": None, "English gloss": cell.get("Invented meaning"), "Gloss origin": "Review app",
                    "Family as recorded": cell.get("Family"), "Proposed family code": wd.APP_CODE_TO_FAMILY.get(code),
                    "Mapping note / reason": f"{cell.get('Wording source')}. Context limits: {cell.get('Context limits (invented)')}",
                    "Review status": OLD_STATUS.get(cell.get("Status"), wd.NEW_PROPOSAL_STATUS), "Source reference": cell.get("From case")})
    return out


def write_lexicon(sheet, rows):
    headers = list(wd.COLUMNS)
    sheet["A1"] = "Lexicon - master (all workshops and system proposals)"
    sheet["A1"].font = Font(bold=True, size=14, color=TITLE)
    sheet["A2"] = ("One row per idiom. Same columns as the staff's Lexicon 1-n sheets, plus Source (column B): the workshop the "
                   "row came from, or 'System proposal' for an expression reviewed in the review app. To drop a row, set Review "
                   "status to Withdrawn; do not delete it. The app only adds rows with Review status 'Needs review'.")
    sheet["A2"].alignment = Alignment(wrap_text=False)
    for column, title in enumerate(headers, start=1):
        cell = sheet.cell(HEADER_ROW, column, title)
        cell.font = Font(bold=True, color=WHITE)
        cell.fill = PatternFill("solid", fgColor=GREEN)
        cell.alignment = Alignment(wrap_text=True, vertical="top")
        sheet.column_dimensions[get_column_letter(column)].width = WIDTHS.get(title, 11)
    sheet.row_dimensions[HEADER_ROW].height = 45
    expression = get_column_letter(headers.index("Expression (verbatim)") + 1)
    body = Alignment(vertical="top", wrap_text=False)
    for r, row in enumerate(rows, start=HEADER_ROW + 1):
        for column, title in enumerate(headers, start=1):
            value = wd.key_formula(expression, r) if title == "Normalised key (auto)" else row.get(title)
            sheet.cell(r, column, value).alignment = body
    sheet.freeze_panes = f"{get_column_letter(headers.index('Expression (verbatim)') + 2)}{HEADER_ROW + 1}"
    sheet.auto_filter.ref = f"A{HEADER_ROW}:{get_column_letter(len(headers))}{HEADER_ROW + len(rows)}"
    for title, options in LISTS.items():
        letter = get_column_letter(headers.index(title) + 1)
        rule = DataValidation(type="list", formula1='"' + ",".join(options) + '"', allow_blank=True)
        rule.add(f"{letter}{HEADER_ROW + 1}:{letter}{VALIDATION_ROWS}")
        sheet.add_data_validation(rule)


def write_key(sheet, framework):
    bold = Font(bold=True)
    blocks = [("Source", "Meaning", [
                  (wd.SOURCES[0], "Lexicon 1: clinician-led workshop, Kenya (Kisumu)"),
                  (wd.SOURCES[1], "Lexicon 2: clinician-led workshop, Tanzania (Morogoro)"),
                  (wd.SOURCES[2], "Lexicon 3: CHP workshop, Kenya. Place to confirm"),
                  (wd.SOURCES[3], "Lexicon 4: PLE workshop, Kenya (Naivasha). Empty until the workshop is entered"),
                  (wd.SOURCES[4], "Lexicon 5: PLE workshop, Tanzania. Place to confirm; empty until entered"),
                  (wd.SYSTEM, "Expression reviewed in the review app and written here automatically (Session ID SYSTEM)")]),
              ("Review status", "Meaning", [
                  ("Draft", "Copied from the workshop; not yet reviewed"),
                  ("Needs review", "Waiting for the team. The only status the app sets; the app may remove its own row only while it is still this"),
                  ("Reviewed", "Checked by the team"), ("Final", "Agreed for the lexicon"),
                  ("Withdrawn", "Kept for the record but not used as dictionary evidence")]),
              ("Family code", "Idiom family (app category code)", [(code, f"{name} ({app})") for code, (name, app) in wd.FAMILY_CODES.items()]),
              ("Confidence", "Meaning", [("H", "Meaning documented and match direct"), ("M", "Plausible; needs confirmation"),
                                         ("L", "Meaning undocumented, ambiguous or context-dependent")])]
    sheet["A1"], sheet["A1"].font = "Key", Font(bold=True, size=14, color=TITLE)
    r = 3
    for head, meaning, items in blocks:
        sheet.cell(r, 1, head).font = bold
        sheet.cell(r, 2, meaning).font = bold
        for code, text in items:
            r += 1
            sheet.cell(r, 1, code)
            sheet.cell(r, 2, text)
        r += 2
    constructs = openpyxl.load_workbook(framework, read_only=True)["Construct map"]
    rows = list(constructs.iter_rows(values_only=True))
    header = next(i for i, x in enumerate(rows) if x and x[0] == "Construct ID")
    names = list(rows[header])
    keep = ["Construct ID", "DAP construct", "Symptom", "DSM-5-TR source (criterion, page)", "Domain", "Screener anchor"]
    for column, title in enumerate(keep, start=1):
        sheet.cell(r, column, title).font = bold
    for row in rows[header + 1:]:
        if not row or not row[0] or row[0] == "Total":
            continue
        r += 1
        for column, title in enumerate(keep, start=1):
            sheet.cell(r, column, row[names.index(title)])
    sheet.column_dimensions["A"].width, sheet.column_dimensions["B"].width = 40, 70
    for letter in "CDEF":
        sheet.column_dimensions[letter].width = 30


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("framework", type=Path, help="The staff's Cultural Framework workbook (.xlsx) with Lexicon 1-n sheets")
    parser.add_argument("--previous", type=Path, default=DEFAULT_PREVIOUS, help="Old master to carry System proposal rows from")
    parser.add_argument("--out", type=Path, default=DEFAULT_OUT)
    args = parser.parse_args()
    rows = [{**row, "Source": source} for source, row in staff_rows(args.framework)]
    system = previous_system_rows(args.previous)
    print(f"System proposal rows carried over: {len(system)}")
    book = openpyxl.Workbook()
    write_lexicon(book.active, rows + system)
    book.active.title = wd.SHEET
    write_key(book.create_sheet("Key"), args.framework)
    book.properties.title = "FarajaMH lexicon master"
    book.properties.description = f"Built {date.today().isoformat()} from {args.framework.name}"
    args.out.parent.mkdir(parents=True, exist_ok=True)
    book.save(args.out)
    entries = wd.read_workbook(args.out)  # fails loudly if the new file breaks the app's rules
    print(f"Wrote {args.out} ({len(entries)} rows)")


if __name__ == "__main__":
    main()
