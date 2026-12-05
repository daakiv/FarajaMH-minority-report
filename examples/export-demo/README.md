# FarajaMH Minority Report export

**SIMULATED DEMONSTRATION. NOT FOR RELEASE.** Reviews and terminology in this package are simulated.

Version 1.0.1 · 2 reviewed link(s) · 1 terminology gap(s).

Research prototype output. A mapping is not a diagnosis, and the package does not establish clinical or cultural validity.

| File | What it contains |
|---|---|
| `SIMULATED.mappings.sssom.tsv` | Main result: reviewed links from FarajaMH local concepts to MFOEM, MFOMD and SNOMED CT, in SSSOM 1.0 (one row per link). |
| `approved-mappings.csv` | The same links as a CSV table. |
| `mappings.xlsx` | Reading copy for the team: the links and the local concepts as Excel sheets. Not part of the catalogued dataset. |
| `local-concepts.csv` | One row per local concept: the reviewed meaning, its expression, language, idiom family and DAP categories. Joins to the links on subject_id. |
| `terminology-gaps.csv` | Terminology gap register: vocabularies that were searched and have no fitting concept, with the reviewer's reason. |
| `approved-synthetic.csv` | The approved expressions: case identifier and original wording, unchanged. |
| `catalog.jsonld` | Croissant 1.0 metadata describing the catalogued files, their columns, checksums and licence, for dataset portals and ML tools. |
| `mapping-provenance.json` | For each link: the case, the full decision, who made it and when. |
| `contextual-assertions.json` | For each case: its context qualifiers (who, negation, time), the approved meanings, the safety queue and the local concepts used. |
| `ckb.json` | The full reusable meaning records (the knowledge base): definitions, cultural and contextual limits, owner and version. |
| `unresolved-and-gaps.json` | Every terminology decision that is not an approval (gaps, deferrals, rejections), for every case, including cases not exported. |
| `excluded-mappings.json` | Approved links left out of the main file, and why (for example, a lookup-only target). |
| `excluded-cases.json` | Cases left out of this export, and why (test, withdrawn or not ready). |

`catalog.jsonld` lists the CSV and SSSOM files with SHA-256 checksums; a changed file no longer matches its checksum.
