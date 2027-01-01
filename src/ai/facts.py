"""Deterministic checks of generated text against its source: numbers, units, names."""

import re

_TIME = {
    "second": r"seconds?|secondi|秒", "minute": r"minutes?|minuti|minuto|分钟", "hour": r"hours?|ore|ora|h|小时",
    "day": r"days?|giorni|giorno|天", "week": r"weeks?|settimane|settimana|周",
    "month": r"months?|mesi|mese|个月", "year": r"years?|anni|anno|年",
}
_UNITS = {
    **_TIME,
    "%": r"%|％|percent|per\s?cent|per\s?cento|(?:punti\s)?percentuali",
    "usd": r"\$|dollars?|dollari|dollaro|usd|美元", "eur": r"€|euros?|eur|欧元", "gbp": r"£|pounds?|sterline",
    "cny": r"¥|yuan|rmb|元", "x": r"x|×|times|-?fold|volte",
    "kb": r"kb|kilobytes?", "mb": r"mb|megabytes?", "gb": r"gb|gigabytes?", "tb": r"tb|terabytes?",
    "w": r"w|watts?", "kw": r"kw|kilowatts?", "mw": r"mw|megawatts?", "gw": r"gw|gigawatts?",
}
_SCALES = {
    r"hundred": 1e2, r"thousand|mila|k": 1e3, r"万": 1e4, r"million[is]?|milion[ei]|mn|M": 1e6, r"亿": 1e8,
    r"billion[s]?|miliard[oi]|bn|B": 1e9, r"trillion[s]?|trilion[ei]|T": 1e12,
}
# Abbreviations are capitalised in English; Italian ones are not used in English ("5 days ago").
_EN_MONTHS = [
    "january|(?-i:Jan)", "february|(?-i:Feb)", "march|(?-i:Mar)", "april|(?-i:Apr)", "may", "june|(?-i:Jun)",
    "july|(?-i:Jul)", "august|(?-i:Aug)", "september|(?-i:Sept|Sep)", "october|(?-i:Oct)", "november|(?-i:Nov)",
    "december|(?-i:Dec)",
]
_IT_MONTHS = "gennaio|gen febbraio|feb marzo|mar aprile|apr maggio|mag giugno|giu luglio|lug agosto|ago settembre|set ottobre|ott novembre|nov dicembre|dic".split()
# Exact conversions only: a month is not a number of days.
_DURATIONS = {"second": ("s", 1), "minute": ("s", 60), "hour": ("s", 3600), "day": ("s", 86400), "week": ("s", 604800),
              "month": ("m", 1), "year": ("m", 12)}


def _number_words(language: str) -> dict[str, int]:
    """Number words of one language only: English "due to" is not the Italian 2."""
    if language == "it":
        units = "zero uno due tre quattro cinque sei sette otto nove dieci undici dodici tredici quattordici quindici sedici diciassette diciotto diciannove".split()
        tens = "venti trenta quaranta cinquanta sessanta settanta ottanta novanta".split()
    else:
        units = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
        tens = "twenty thirty forty fifty sixty seventy eighty ninety".split()
    words = {w: n for n, w in enumerate(units)}
    for n, ten in enumerate(tens, start=2):
        words[ten] = n * 10
        for unit in range(1, 10):
            if language == "it":
                stem = ten[:-1] if unit in (1, 8) else ten
                words[stem + ("tré" if unit == 3 else units[unit])] = n * 10 + unit
            else:
                words[f"{ten}-{units[unit]}"] = n * 10 + unit
    if language == "it":
        for n in range(1, 10):
            words[("" if n == 1 else units[n]) + "cento"] = n * 100
        words["mille"] = 1000
    return words


def _number_pattern(words: dict[str, int], articles: tuple[str, ...]) -> re.Pattern:
    article = rf"(?:{'|'.join(articles)})(?=\s+(?:hundred|thousand|million|billion|trillion|milione|miliardo|trilione)\b)"
    return re.compile(
        r"(?<![\w.,])(?P<digits>\d+(?:[.,]\d+)*)|(?<![0-9.,])(?P<cjk>(?<=[\u4e00-\u9fff])\d+(?:\.\d+)?)"
        r"|(?<![\w-])(?P<word>" + "|".join(sorted(map(re.escape, words), key=len, reverse=True)) + r"|" + article + r")(?!\w)"
        r"|(?<=[^A-Za-z0-9.,])(?P<tail>\d+(?:[.,]\d+)*)",
        re.IGNORECASE,
    )


_ARTICLES = {"en": ("a",), "it": ("un", "uno", "una")}
_WORDS = {language: _number_words(language) for language in ("en", "it")}
_NUMBER = {language: _number_pattern(_WORDS[language], _ARTICLES[language]) for language in ("en", "it")}


def _month_patterns(names: list[str]) -> tuple[list[re.Pattern], list[re.Pattern]]:
    after = [re.compile(rf"(?:st|nd|rd|th|°|º)?\s+(?:of\s+)?(?:{m})\b", re.IGNORECASE) for m in names]
    before = [re.compile(rf"\b(?:{m})\.?\s+$", re.IGNORECASE) for m in names]
    return after, before


_MONTHS = {"en": _month_patterns(_EN_MONTHS), "it": _month_patterns(_IT_MONTHS)}
# Suffix letters are case sensitive: "1.5B" is a billion, "8m" is not a million.
_SCALE = [(re.compile(rf"(?:\s*(?:{p})(?![A-Za-z]))" if p in ("万", "亿") else
                      rf"(?:[\s-]+(?i:{'|'.join(a for a in p.split('|') if len(a) > 2 or a == 'mn')})(?![A-Za-z])"
                      rf"|(?:{'|'.join(a for a in p.split('|') if len(a) <= 2 and a != 'mn') or '(?!)'})(?![A-Za-z]))"), value)
          for p, value in _SCALES.items()]
_UNIT = [(re.compile(rf"(?:[\s-]*(?:(?:di|of|in)\s+)?)(?:{pattern})(?![A-Za-z])", re.IGNORECASE), unit)
         for unit, pattern in _UNITS.items()]
_CURRENCY_BEFORE = [(re.compile(rf"(?:{_UNITS[unit]})\s?$", re.IGNORECASE), unit) for unit in ("usd", "eur", "gbp", "cny")]
_RANGE = re.compile(r"\s*(?:-|–|—|~|to|and|a|e|o|or)\s*[$€£]?\s*", re.IGNORECASE)
_NOT_NAMES = set("In A The Il La Lo I Gli Le Un Una Con Per Di Da Su Tra Fra Oltre Solo Circa On At Of For With And E Dal Nel Al".split())


def _value(digits: str, language: str) -> float:
    separators = re.findall(r"[.,]", digits)
    if not separators:
        return float(digits)
    last = separators[-1]
    grouped = re.fullmatch(r"\d{1,3}(?:%s\d{3})+" % re.escape(last), digits)
    thousands = "." if language == "it" else ","
    if grouped and (len(separators) > 1 or last == thousands):
        return float(digits.replace(last, ""))
    head, _, tail = digits.rpartition(last)
    return float(re.sub(r"[.,]", "", head) + "." + tail)


def _named(name: str, source: str) -> bool:
    """Is this name, version included, in the source? "Grok 5" must not match "Grok 5.5"."""
    parts = [re.escape(part) for part in re.split(r"[\s_-]+|(?<=[A-Za-z])(?=\d)", name) if part]
    return bool(re.search(r"(?<![A-Za-z0-9])" + r"[\s_-]*".join(parts) + r"(?![A-Za-z]|\d|\.\d)", source, re.IGNORECASE))


def _scan(text: str, language: str):
    """Yield (written, value, units, name): ``name`` is set for a number that is part of a name."""
    found = []
    position = 0
    language_key = "it" if language.lower().startswith("it") else "en"
    words, articles = _WORDS[language_key], _ARTICLES[language_key]
    while match := _NUMBER[language_key].search(text, position):
        start, end = match.span()
        position = end
        word = match["word"]
        digits = match["digits"] or match["cjk"] or match["tail"]
        if digits:
            glued = re.search(r"[A-Za-z][A-Za-z0-9._+-]*$", text[:start])
            if glued and re.fullmatch(r"(?:mid|early|late)-", glued[0], re.IGNORECASE):
                glued = None  # "mid-2026" is the year, not a name
            version = digits.count(".") > 1
            # "5G", "3D", "4o": letters that are neither a unit nor a scale.
            suffix = re.match(r"[A-Za-z]+", text[end:])
            odd = suffix and not any(p.match(text, end) for p, _ in _UNIT + _SCALE) \
                and not re.match(r"(?:st|nd|rd|th)\b", suffix[0])
            if glued or version or odd:
                tail = re.match(r"[A-Za-z0-9]*(?:[._-][A-Za-z0-9]+)*", text[end:])[0]
                name = (glued[0] if glued else "") + digits + tail
                found.append((name, None, set(), name, start, end + len(tail)))
                position = end + len(tail)
                continue
            value = _value(digits, language)
        else:
            value = 1.0 if word.lower() in articles else float(words[word.lower()])
        scaled = False
        while True:
            for pattern, factor in _SCALE:
                if step := pattern.match(text, end):
                    value, end, scaled = value * factor, step.end(), True
                    break
            else:
                break
        units = {unit for pattern, unit in _UNIT if pattern.match(text, end)}
        units |= {unit for pattern, unit in _CURRENCY_BEFORE if pattern.search(text[:start])}
        if not re.fullmatch(r"(?:19|20)\d\d", text[start:end]):  # "3 Jan 2027": the month is the day's, not the year's
            for month, (after, before) in enumerate(zip(*_MONTHS[language_key]), start=1):
                if after.match(text, end) or before.search(text[:start]):
                    units.add(f"month{month}")
        position = max(position, end)
        if word and word.lower() in ("one", "uno", *articles) and not scaled and not units:
            continue  # "one of", "uno dei": not a quantity
        # "per un milione di token" is a rate, not a quantity of the news.
        if word and word.lower() in articles and re.search(r"\b(?:per|every|ogni)\s+$", text[:start], re.IGNORECASE):
            continue
        found.append((text[start:end], value, units, None, start, end))
    # "25-40%": the unit belongs to both ends.
    for first, second in zip(found, found[1:]):
        if first[3] is None and second[3] is None and _RANGE.fullmatch(text[first[5]:second[4]]):
            first[2].update(second[2])
    return found


def _confirms(value: float, units: set[str], other: float, other_units: set[str]) -> bool:
    def same(a: float, b: float) -> bool:
        return abs(a - b) <= 1e-9 * max(abs(a), 1)

    for unit in units & _DURATIONS.keys():
        family, factor = _DURATIONS[unit]
        return units - {unit} <= other_units and any(
            _DURATIONS[o][0] == family and same(value * factor, other * _DURATIONS[o][1])
            for o in other_units & _DURATIONS.keys()
        )
    return units <= other_units and same(value, other)


def unsupported(text: str, source: str, language: str) -> list[str]:
    """The numbers and versioned names of ``text`` that ``source`` does not confirm."""
    facts = _scan(source, "en")
    # ISO dates, as in history search results.
    for year, month, day in re.findall(r"\b(\d{4})-(\d{2})-(\d{2})\b", source):
        facts += [("", float(year), set(), None, 0, 0), ("", float(day), {f"month{int(month)}"}, None, 0, 0)]
    missing = []
    for written, value, units, name, start, _ in _scan(text, language):
        if name:
            ok = _named(name, source) or _named(re.sub(r"^[vV](?=\d)", "", name), source)
        else:
            previous = re.search(r"\b([A-Z][A-Za-z+]*(?:-[A-Za-z]+)*)[ -]$", text[:start])
            if (previous and not units and previous[1] not in _NOT_NAMES and re.fullmatch(r"\d{1,2}(?:\.\d+)?", written)
                    and re.search(rf"\b{re.escape(previous[1])}\b", source)):
                written = f"{previous[1]} {written}"
                ok = _named(written, source)
            else:
                ok = any(_confirms(value, units, other, other_units)
                         for _, other, other_units, other_name, _, _ in facts if other_name is None)
        if not ok:
            missing.append(written.strip())
    return missing


def sentences(text: str) -> list[str]:
    parts = re.split(r"(?<!\b[A-Z]\.)(?<!\becc\.)(?<!\bvs\.)(?<!\be\.g\.)(?<!\bJan\.)(?<!\bFeb\.)(?<!\bMar\.)(?<!\bApr\.)(?<!\bJun\.)(?<!\bJul\.)(?<!\bAug\.)(?<!\bSep\.)(?<!\bSept\.)(?<!\bOct\.)(?<!\bNov\.)(?<!\bDec\.)(?<=[.!?…])\s+(?=[\"'«“(]?[A-Z0-9À-Ý])|(?<=[。！？])", text.strip())
    return [part for part in parts if part]


def fix_trilioni(text: str) -> str:
    """Italian says "mille miliardi": 1,8 trillion is 1.800 miliardi."""
    def billions(match: re.Match) -> str:
        value = _value(match[1], "it") * 1000
        number = f"{value:,.2f}".rstrip("0").rstrip(".") if value % 1 else f"{value:,.0f}"
        return number.translate(str.maketrans(",.", ".,")) + " miliardi"

    text = re.sub(r"(\d+(?:[.,]\d+)*)\s+trilion[ei]\b", billions, text, flags=re.IGNORECASE)
    text = re.sub(r"\bun trilione\b", "mille miliardi", text, flags=re.IGNORECASE)
    return re.sub(r"\btrilion[ei]\b", "migliaia di miliardi", text, flags=re.IGNORECASE)
