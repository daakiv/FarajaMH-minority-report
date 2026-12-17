# FarajaMH Minority Report

**Multi-model interpretation of idioms of distress in Kiswahili, Sheng and English.**

Part of *FarajaMH: Culturally Adapted Generative AI for Mental Health Screening in Kenya and Tanzania*. Several AI models read each expression independently. Their disagreements are kept, not voted away. A trained reviewer then decides what the expression means, assesses safety, and links the approved meaning to standard vocabularies, or records that no match exists.

It extends [The Minority Report](https://github.com/codata/the-minority-report) by Slava Tykhonov (CODATA). When models disagree, the less-supported reading, the *minority report*, stays visible to the reviewer instead of being discarded.

> **Research prototype.** This is not a diagnostic or screening tool. Use only invented, synthetic wording.

<p align="center">
  <a href="docs/figures/farajamh-workflow-v12-landscape.png">
    <img src="docs/figures/farajamh-workflow-v12-landscape.png" alt="FarajaMH workflow in eight steps: steps 1 to 4 (source and independent readings) on the left, steps 5 to 8 (human review and outputs) on the right" width="820">
  </a>
</p>

*Workflow overview. Select the image to see it at full size.*

## The review screen

<p align="center">
  <a href="docs/screenshots/welcome.png">
    <img src="docs/screenshots/welcome.png" alt="Welcome page with sign-in and the five-step overview" width="760">
  </a>
</p>

<details>
<summary><strong>Explore the review steps</strong></summary>

**Model comparison.** Readings are grouped by meaning and context, not by exact wording. A minority reading stays in view, and once the reviewer rates the models, the app says which reading the ratings favour:

![Model comparison: a majority reading, a minority reading kept for review, and the reviewer's ratings](docs/screenshots/model-comparison.png)

**Meaning decision.** A finished decision shows as a short summary. Below it, the master lexicon lists entries with a similar meaning in different words, as leads for the reviewer:

![Saved meaning decision with similar-meaning entries from the lexicon](docs/screenshots/meaning-summary.png)

**Terminology sign-off.** The local concept and the decision for each vocabulary, with the next case to do:

![Completed terminology sign-off for MFOEM, MFOMD and SNOMED CT](docs/screenshots/terminology-summary.png)

**Record.** Each case ends with a separate status for meaning, terminology, safety, models and export:

![Record step: review status per area](docs/screenshots/record-status.png)

</details>

*Screenshots are from demonstration mode, which uses invented cases, simulated reviewers and fictional terminology. Regenerate them with `tools/readme_screenshots.py`.*

## How it works

The eight steps follow the diagram above.

1. **Utterance and context:** the original wording, language and setting are kept.
2. **Identify expressions:** each expression is reviewed within its full context.
3. **Independent model readings:** each model interprets the expression on its own, before seeing the dictionary.
4. **Dictionary evidence:** the FarajaMH lexicon adds versioned local meanings. It informs the review; it is not a vote.
5. **Compare and route:** in the live configuration, readings are grouped by category and context qualifiers (who, negation and time); differences in wording remain visible. The offline demo uses stricter grouping by semantic frame. The outcome is shown as unanimous, majority, tied or no majority. Minority readings stay visible, and disagreement or safety concerns are flagged for priority review.
6. **Review meaning and safety:** a trained reviewer decides the meaning. A minority reading can be chosen. Safety is assessed separately.
7. **Terminology decisions:** candidates from MFOEM, MFOMD and SNOMED CT are each signed off as an exact, close, broader, narrower or related match, recorded as a gap, or deferred.
8. **Record and outputs:** every decision is saved as a new version with its provenance. Approved meanings and terminology gaps are proposed to the master lexicon, where curators approve changes. Approved mappings are exported as SSSOM and Croissant.

**Dictionary evidence ≠ model vote. Model agreement ≠ correctness. Concept mapping ≠ diagnosis.**

## Why it matters

People often describe distress in idioms such as *moyo unauma* ("my heart hurts") rather than in clinical terms. Screening tools and AI models built on other languages can miss or misread these expressions. This tool:

- **Treats disagreement as a signal.** When models read an idiom differently, that shows where cultural or linguistic knowledge is needed. A minority reading may capture a bodily or cultural sense the others missed.
- **Keeps people in charge.** AI proposes; a trained reviewer decides every meaning and every vocabulary mapping, and the decision is recorded.
- **Shows where standard vocabularies fall short.** Recording a gap when no concept fits is a result in itself, not a failure.

## Outputs

| Output | What it contains |
|---|---|
| Master lexicon | Workshop idioms and newly reviewed expressions, with meanings and context limits (held privately by the team; see below) |
| Local concepts | Reviewed, culturally grounded meanings in FarajaMH's own words |
| SSSOM mapping files | Machine-readable links from local concepts to MFOEM, MFOMD and SNOMED CT, described with Croissant metadata |
| Terminology gap register | Local meanings that no concept in a vocabulary describes, with the reviewer's reason |
| Model scorecard | Model agreement, minority readings chosen and reviewer ratings, for evaluating models |
| Provenance and audit trail | Who decided what, when and on what evidence, for every case |

The export package (Record step, or `export-sssom` on the command line) holds the SSSOM file, CSV tables including `terminology-gaps.csv`, provenance files and a Croissant `catalog.jsonld`. Each package includes a `README.md` that explains every file; see [Commands](docs/COMMANDS.md) for the full list.

**Sample package:** [examples/export-demo](examples/export-demo/) is a demonstration export built from invented cases with simulated reviewers and fictional terminology. Open its [catalog.jsonld](examples/export-demo/catalog.jsonld) to see the Croissant metadata, which passes the official MLCommons `mlcroissant` validator.

## Quick start

Requires Python 3.11 or later (tested on 3.13).

```sh
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.lock
.venv/bin/python -m pytest -q
```

Try it offline with built-in test responses (no models or network needed):

```sh
.venv/bin/python -m farajamh --config config.yaml init
.venv/bin/python -m farajamh --config config.yaml run examples/source.json
FARAJA_DEMO_KE_TOKEN=choose-a-long-token \
  .venv/bin/python -m farajamh --config config.yaml review --serve --port 8765
```

Open http://127.0.0.1:8765/ and sign in with the token you chose. The About page is at http://127.0.0.1:8765/about.

Optional browser tests (sign-in, every review step and phone width, in a headless browser):

```sh
.venv/bin/python -m pip install playwright==1.55.0
.venv/bin/python -m playwright install chromium
.venv/bin/python -m pytest -q tests/test_browser_ui.py
```

## Configurations

| File | Models | Terminology | Use |
|---|---|---|---|
| `config.yaml` | Built-in test responses | Fictional test concepts | Offline demo and tests |
| `config.live-test.yaml` | Local [Ollama](https://ollama.com) models, prompt v4 | Live MFOEM, MFOMD, SNOMED CT (via EBI OLS) | Synthetic test runs on real models |

Each configuration can name several model sets (`model_profiles`). Choose one per run with `--model-set`; see [Setup](docs/SETUP.md#model-sets-small-local-large-hosted). The live configuration has a small local set and a template for a large hosted set.

Data is stored in `work/` (SQLite database and exports), which is not committed.

**The FarajaMH workshop lexicon is not published here.** It is held by the FarajaMH team. The live configuration expects it at `pilot/lexicon/dictionary.json` (built from `outputs/lexicon/FarajaMH_Lexicon_master.xlsx`); without it, use the synthetic dummy lexicon in [`pilot/workshop-dummy/`](pilot/workshop-dummy/), which the offline demo and the tests use.

## Repository layout

| Folder | Contents |
|---|---|
| `farajamh/` | Application code, prompts, schemas, templates and static files (styles, scripts, fonts, logo) |
| `tests/` | Automated tests, including browser tests |
| `tools/` | Scripts for building test data and validation |
| `pilot/`, `examples/` | Synthetic test cases |
| `docs/` | Design, workflow and setup documentation, figures and screenshots; `docs/archive/` keeps records of earlier test runs |
| `evidence/` | Results from earlier synthetic pilot runs |

## Documentation

- [Workflow](docs/WORKFLOW.md): the process in detail
- [Setup](docs/SETUP.md): models, terminology and run modes
- [Commands](docs/COMMANDS.md): every command-line option
- [Historical implementation audit](docs/ALIGNMENT.md): October 2026 check of the code against the v9.1 diagram

## Planned

- Insights page: patterns across reviewed cases and models.
- Onboarding: a guided tour and a practice case.
- Hosting for reviewers and partners (HTTPS and accounts).
- Kiswahili interface.
- Configurable vocabularies (for example HPO), pending team review.
- Enable a large hosted model set and compare it with the small local models.

## Licence

Code: not yet chosen. Please ask before reusing this work.

Exported mapping data (SSSOM and Croissant packages): [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).
