"""Versioned dictionary evidence, never a model vote or automatic approval."""
import json
import re
from .common import file_hash, resolve


def features(text):
    # Explicit, inspectable test rules, not a general Kiswahili stemmer.
    variants={"kichwani":"kichwa", "imejaa":"jaa", "yamejaa":"jaa", "yananijaa":"jaa", "kinajaa":"jaa"}
    return {variants.get(w,w) for w in re.findall(r"\w+",text.casefold())} - {"ya","na","wa","kwa","ni","la"}


def evidence(cfg, source):
    path = cfg.get('dictionary', {}).get('path')
    if not path:
        return {'state':'NOT_CONFIGURED','entries':[]}
    path = resolve(cfg, path)
    library = json.loads(path.read_text())
    expression=source.get('expression_span',{}).get('text',source['original_text'])
    tokens = features(expression)
    matches = []
    query = expression.strip().casefold()
    for entry in library['entries']:
        if entry.get('status') in ('Rejected', 'Withdrawn') or entry.get('reviewer_decision') in ('Reject', 'Withdraw'):
            continue  # rejected or withdrawn by the team in the master workbook
        words = features(entry['expression'])
        shared = sorted(tokens & words)
        exact = query == entry['expression'].strip().casefold()
        # Workshop rows often record alternatives as "sina raha / sina amani"; each one counts as the expression.
        variant = not exact and '/' in entry['expression'] and query in {v.strip().casefold() for v in entry['expression'].split('/')}
        if exact or variant or len(shared) >= 2:
            matches.append({**entry,'matched_words':shared,'match_type':'exact expression' if exact
                            else 'exact match to one recorded alternative' if variant else 'multiple normalized features; not verified equivalence'})
    return {'state':'CANDIDATES' if matches else 'NO_MATCH','version':library['version'],
        'matching_version':'phrase-features-2', 'query_expression':expression, 'sha256':file_hash(path),'synthetic':library.get('synthetic'),
        'curator_approved':library.get('curator_approved',False),'entries':matches,
        'notice':'Dictionary evidence is not a vote. Lexical overlap does not establish contextual fit.'}


# Words that say nothing about the meaning itself ("the speaker is experiencing ...").
MEANING_STOPWORDS = set("""a an the and or of to in on for with by from at as is are was were be been being it its this that these those
i me my mine you your he she his her they them their we our us who which what when where while into over than then there
speaker speakers person persons someone people woman man feel feels feeling feelings felt experience experiences experiencing
experienced express expresses expressing expression sense sensation having have has had am not no very much more most so too
also about like due following related some something one being life day days daily thing things state describe described
describes metaphor metaphorically emotional physical significant profound deep possibly indicating circumstances using since
content kind type way""".split())
APP_FAMILY = {"C": "F01", "E": "F02", "S": "F05", "Sp": "F06", "Cl": "F07", "Cs": "F08", "Ob": "F09"}


def meaning_words(text):
    """English meaning words reduced to a short stem, keeping one readable form of each."""
    out = {}
    for word in re.findall(r"[a-z]+", (text or "").casefold()):
        if word in MEANING_STOPWORDS or len(word) < 3:
            continue
        stem = word
        for suffix, repl in (("iness", "y"), ("ness", ""), ("ing", ""), ("ed", ""), ("ly", ""), ("es", ""), ("s", "")):
            if stem.endswith(suffix) and len(stem) - len(suffix) >= 4:
                stem = stem[:-len(suffix)] + repl
                break
        out.setdefault(stem[:6], word)
    return out


def related(cfg, source, meanings, annotations=None, shown=None, limit=30):
    """Master-lexicon entries whose recorded meaning shares words with a reviewer-approved meaning.

    Read from the current dictionary file, not the case's saved snapshot. Different wording is the point:
    entries step 4 already shows (`shown`, the saved wording check; checked afresh when absent) and the case's own
    system proposal are left out.
    A shared word is a lead for the reviewer, not evidence of the same concept.
    """
    path = cfg.get('dictionary', {}).get('path')
    if not path or not meanings:
        return None
    path = resolve(cfg, path)
    library = json.loads(path.read_text())
    wording = set(shown) if shown is not None else {e['id'] for e in evidence(cfg, source)['entries']}
    uid = source.get('utterance_id')
    annotations = annotations or {}
    groups = []
    for h in meanings:
        note = annotations.get(h.get('id')) or {}
        query = meaning_words(h.get('meaning'))
        terms = {t.casefold().strip() for t in h.get('search_terms') or [] if t.strip()}
        for t in terms:
            for stem, word in meaning_words(t).items():
                query.setdefault(stem, word)
        family = APP_FAMILY.get(note.get('family_code'))
        daps = {d.casefold() for d in note.get('dap_categories') or []}
        found = []
        for entry in library['entries']:
            if entry['id'] in wording or (uid and entry.get('from_case') == uid):
                continue
            if entry.get('status') in ('Rejected', 'Withdrawn') or entry.get('reviewer_decision') in ('Reject', 'Withdraw'):
                continue
            gloss = (entry.get('meaning') or '').casefold()
            shared = sorted(query[s] for s in set(query) & set(meaning_words(gloss)))
            if not shared:
                continue
            phrases = sorted(t for t in terms if ' ' in t and t in gloss)
            same_family = bool(family) and entry.get('family_code') == family
            entry_daps = (entry.get('workshop_dap') or '').casefold()
            same_dap = sorted(d for d in daps if d in entry_daps or entry_daps == 'all dap')
            score = len(shared) + 2 * len(phrases) + same_family + bool(same_dap)
            if score < 2:
                continue  # one common word and nothing else is too weak to show
            reasons = ['shares ' + ', '.join(shared)] + ['contains "' + p + '"' for p in phrases]
            if same_family:
                reasons.append('same category (' + entry.get('family', family) + ')')
            if same_dap:
                reasons.append('same DAP (' + ', '.join(d.capitalize() for d in same_dap) + ')')
            found.append({**entry, 'score': score, 'shared_words': shared, 'phrases': phrases, 'same_family': same_family,
                          'same_dap': same_dap, 'why': '; '.join(reasons)})
        found.sort(key=lambda e: (-e['score'], e['expression'].casefold()))
        groups.append({'meaning_id': h.get('id'), 'meaning': h.get('meaning'), 'total': len(found), 'entries': found[:limit]})
    return {'version': library['version'], 'sha256': file_hash(path), 'matching_version': 'meaning-words-1', 'meanings': groups,
            'notice': 'Different wording, similar recorded meaning. Shared words are a lead, not a match: check each entry before relying on it.'}
