"""Plain-Python last-mile recommendation engine driven solely by transit.json."""

from difflib import SequenceMatcher
import math
import re
from typing import Any

from .gemini_client import extract_query_intent, generate_friendly_explanation

CROWD_DELAY_MIN = {
    "low": 0,
    "medium": 2,
    "high": 4,
}

AVAILABILITY_SCORE = {
    "high": 1.0,
    "medium": 0.6,
    "low": 0.25,
}

CROWD_SCORE = {
    "low": 1.0,
    "medium": 0.6,
    "high": 0.3,
}

MODE_SPEED_KMH = {
    "auto_rickshaw": 20.0,  # ~3 min/km urban city traffic
    "feeder_bus": 12.0,     # ~5 min/km including stops
    "walk": 4.8,            # ~12.5 min/km brisk city walk
}

MODE_BOARDING_MIN = {
    "auto_rickshaw": 1,
    "feeder_bus": 1,
    "walk": 0,
}


def _estimate_mode_time_min(mode: str, distance_km: float) -> int:
    """Compute realistic last-mile travel minutes for a specific mode and distance."""
    speed = MODE_SPEED_KMH.get(mode, 15.0)
    boarding = MODE_BOARDING_MIN.get(mode, 0)
    raw = (distance_km / speed) * 60.0 + boarding
    rounded = int(math.floor(raw + 0.5))
    if mode == "walk":
        return max(1, rounded)
    return max(2, rounded)


def _parse_positive_km(value: Any) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        km = float(value)
    except (TypeError, ValueError):
        return None
    if not math.isfinite(km) or km <= 0 or km > 25.0:
        return None
    return km

MODE_LABELS = {
    "en": {
        "auto_rickshaw": "Auto Rickshaw",
        "feeder_bus": "Feeder Bus",
        "walk": "Walk",
    },
    "hi": {
        "auto_rickshaw": "ऑटो रिक्शा",
        "feeder_bus": "फीडर बस",
        "walk": "पैदल",
    },
    "mr": {
        "auto_rickshaw": "ऑटो रिक्षा",
        "feeder_bus": "फीडर बस",
        "walk": "चालत",
    },
}

CROWD_LABELS = {
    "en": {"low": "low", "medium": "medium", "high": "high"},
    "hi": {"low": "कम", "medium": "मध्यम", "high": "ज्यादा"},
    "mr": {"low": "कमी", "medium": "मध्यम", "high": "जास्त"},
}

CORRIDOR_ORDERS = {
    "line1": [
        "pcmc", "sant tukaram nagar", "nashik phata", "kasarwadi", "dapodi",
        "bopodi", "khadki", "shivajinagar", "civil court", "kasba peth",
        "mahatma phule mandai", "swargate",
    ],
    "line2": [
        "vanaz", "anand nagar", "paud phata", "s.n.d.t. college", "garware college",
        "deccan gymkhana", "chhatrapati sambhaji udyan", "pmc", "civil court",
        "r.t.o., pune", "pune railway station", "ruby hall clinic", "bund garden",
        "yerawada", "kalyani nagar", "ramwadi",
    ],
    "line3": [
        "maan", "maan - midc circle phase ii", "maan bus depot",
        "hinjawadi phase-ii circle-ii", "hinjawadi phase-ii circle-i",
        "padmabhushan chowk", "shree shiv chhatrapati shivaji maharaj chowk hinjawadi",
        "hinjawadi phase 1", "wakad chowk", "shree shiv chhatrapati sports complex mahalunge",
        "mitcon balewadi", "r k laxman museum balewadi", "balewadi highstreet",
        "balewadi phata", "aundh", "sakalnagar", "savitribai phule pune university",
        "agriculture college", "district court pune line 3",
    ],
}


def _compute_corridor_stops_and_direction(
    src_station: dict,
    dst_station: dict,
) -> tuple[int | None, str | None]:
    """Compute exact stop count and travel direction using real Pune Metro corridor order."""
    src_name = _normalize(src_station.get("name", ""))
    dst_name = _normalize(dst_station.get("name", ""))
    if src_name == dst_name:
        return 0, None

    for line_id, order in CORRIDOR_ORDERS.items():
        if src_name in order and dst_name in order:
            s_idx = order.index(src_name)
            d_idx = order.index(dst_name)
            stops = abs(d_idx - s_idx)
            platforms = dst_station.get("platforms", [])
            if platforms:
                target_plat = platforms[-1] if d_idx > s_idx else platforms[0]
                return stops, target_plat.get("id") or target_plat.get("towards")
            return stops, None

    # Cross-line journey via District Court / Civil Court interchange
    src_lines = src_station.get("lines") or []
    dst_lines = dst_station.get("lines") or []
    for sl in src_lines:
        for dl in dst_lines:
            s_order = CORRIDOR_ORDERS.get(sl, [])
            d_order = CORRIDOR_ORDERS.get(dl, [])
            s_hub = "district court pune line 3" if sl == "line3" else "civil court"
            d_hub = "district court pune line 3" if dl == "line3" else "civil court"
            if src_name in s_order and s_hub in s_order and dst_name in d_order and d_hub in d_order:
                s_leg = abs(s_order.index(s_hub) - s_order.index(src_name))
                d_idx = d_order.index(dst_name)
                d_hub_idx = d_order.index(d_hub)
                d_leg = abs(d_idx - d_hub_idx)
                platforms = dst_station.get("platforms", [])
                dir_hint = None
                if platforms and d_idx != d_hub_idx:
                    target_plat = platforms[-1] if d_idx > d_hub_idx else platforms[0]
                    dir_hint = target_plat.get("id") or target_plat.get("towards")
                return s_leg + d_leg, dir_hint

    return None, None


def _normalize(text: str) -> str:
    return re.sub(r"\s+", " ", (text or "").strip().lower())


def _tokenize(text: str) -> set[str]:
    return {tok for tok in re.findall(r"\w+", text.lower()) if len(tok) >= 2}


def _mode_label(mode: str, lang: str) -> str:
    labels = MODE_LABELS.get(lang, MODE_LABELS["en"])
    return labels.get(mode, mode.replace("_", " ").title())


def _is_auto_mode(mode: str) -> bool:
    return mode == "auto_rickshaw" or "auto" in mode.lower()


STATION_ALIASES = {
    "shivaji nagar": "shivajinagar",
    "district court, pune": "civil court",
    "district court pune": "civil court",
}


def _find_station(stations: list[dict], station_ref: str | None) -> dict | None:
    if not station_ref:
        return None
    ref_norm = _normalize(station_ref)
    alias_norm = STATION_ALIASES.get(ref_norm, ref_norm)
    for st in stations:
        if (
            _normalize(st.get("id", "")) == ref_norm
            or _normalize(st.get("name", "")) in (ref_norm, alias_norm)
            or _normalize(st.get("display_name", "")) in (ref_norm, alias_norm)
        ):
            return st
    return None


GENERIC_PLACE_TOKENS = {
    "road",
    "rd",
    "street",
    "st",
    "chowk",
    "square",
    "circle",
    "park",
    "mall",
    "gate",
    "exit",
    "side",
    "station",
    "stand",
    "stop",
    "depot",
    "terminal",
    "hub",
    "bhavan",
    "building",
    "office",
    "center",
    "centre",
    "plaza",
    "tower",
    "market",
    "bazaar",
    "nagar",
    "colony",
    "wadi",
    "phata",
    "bridge",
    "flyover",
    "highway",
    "hwy",
    "link",
    "main",
    "new",
    "old",
    "north",
    "south",
    "east",
    "west",
    "local",
    "near",
    "city",
    "bus",
    "auto",
    "metro",
    "pune",
    "fob",
    "foot",
    "over",
}


def _score_term_match(
    query_norm: str,
    query_tokens: set[str],
    term: str,
    ignored_overlap_tokens: set[str] | None = None,
) -> tuple[float, str]:
    term_norm = _normalize(term)
    if not term_norm:
        return 0.0, ""
    if query_norm == term_norm:
        return 1000.0 + len(term_norm), term_norm
    if re.search(rf"(?<!\w){re.escape(term_norm)}(?!\w)", query_norm):
        return 500.0 + len(term_norm), term_norm
    if len(term_norm) >= 4 and term_norm in query_norm:
        return 300.0 + len(term_norm), term_norm
    if len(query_norm) >= 3 and query_norm in term_norm:
        return 200.0 + len(query_norm), term_norm

    term_tokens = _tokenize(term_norm)
    ignored = GENERIC_PLACE_TOKENS | (ignored_overlap_tokens or set())
    distinctive_query_tokens = query_tokens - ignored
    distinctive_term_tokens = term_tokens - ignored
    if distinctive_query_tokens and distinctive_term_tokens:
        overlap = len(distinctive_query_tokens & distinctive_term_tokens)
        if overlap > 0:
            ratio = overlap / len(distinctive_term_tokens)
            return 100.0 * ratio + overlap, term_norm

    seq_ratio = SequenceMatcher(None, query_norm, term_norm).ratio()
    if seq_ratio >= 0.72:
        return 80.0 * seq_ratio, term_norm
    return 0.0, ""


def _match_destination_with_score(
    stations: list[dict],
    query: str,
    station_obj: dict | None,
) -> tuple[float, dict, dict, str]:
    query_norm = _normalize(query)
    if not query_norm:
        raise ValueError("Query must not be empty.")
    query_tokens = _tokenize(query_norm)

    candidates = [station_obj] if station_obj is not None else stations
    best: tuple[float, dict, dict, str] | None = None

    for st in candidates:
        st_tokens = _tokenize(st.get("name", "")) | _tokenize(st.get("display_name", ""))
        st_bonus = 20.0 if _normalize(st.get("name", "")) in query_norm else 0.0
        for dest in st.get("destinations", []):
            terms = [dest.get("name", ""), *dest.get("aliases", [])]
            for term in terms:
                score, matched_term = _score_term_match(
                    query_norm,
                    query_tokens,
                    term,
                    ignored_overlap_tokens=st_tokens,
                )
                if score > 0:
                    total = score + st_bonus
                    if best is None or total > best[0]:
                        best = (total, st, dest, matched_term)

    if best is None:
        raise LookupError("No matching destination found for the given query.")
    return best


def _match_destination(
    stations: list[dict],
    query: str,
    station_obj: dict | None,
) -> tuple[dict, dict, str]:
    _, st, dest, matched_term = _match_destination_with_score(stations, query, station_obj)
    return st, dest, matched_term


def _pick_platform(
    station: dict,
    query: str,
    matched_term: str,
    direction_hint: str | None = None,
) -> dict:
    platforms = station.get("platforms", [])
    if not platforms:
        return {"id": "", "towards": ""}

    # 1. Explicit direction/towards/platform hint in request body
    if direction_hint:
        hint_norm = _normalize(direction_hint)
        for p in platforms:
            pid = _normalize(p.get("id", ""))
            towards = _normalize(p.get("towards", ""))
            if hint_norm == pid or hint_norm in towards or towards in hint_norm:
                return p
            for tok in _tokenize(towards):
                if len(tok) >= 3 and tok in hint_norm:
                    return p

    # 2. Infer direction from query text excluding the matched destination term
    query_norm = _normalize(query)
    residual = re.sub(re.escape(matched_term), " ", query_norm) if matched_term else query_norm
    residual = _normalize(residual)

    if residual:
        for p in platforms:
            pid = _normalize(p.get("id", ""))
            towards = _normalize(p.get("towards", ""))
            if pid and re.search(rf"(?<!\w){re.escape(pid)}(?!\w)", residual):
                return p
            if towards and towards in residual:
                return p
            for tok in _tokenize(towards):
                if len(tok) >= 3 and re.search(rf"(?<!\w){re.escape(tok)}(?!\w)", residual):
                    return p

    return platforms[0]


def _score_option(opt: dict, crowd_level: str) -> dict:
    total_time = opt.get("time_min", 0) + opt.get("wait_min", 0)
    time_score = max(0.0, 1.0 - total_time / 40.0)
    cost_score = max(0.0, 1.0 - opt.get("cost_inr", 0) / 80.0)
    avail = opt.get("availability", "medium")
    avail_score = AVAILABILITY_SCORE.get(avail, 0.5)
    crowd_score = CROWD_SCORE.get(crowd_level, 0.5)

    composite = (
        0.45 * time_score
        + 0.25 * cost_score
        + 0.20 * avail_score
        + 0.10 * crowd_score
    ) * 100.0

    return {
        "mode": opt["mode"],
        "cost_inr": opt["cost_inr"],
        "time_min": opt["time_min"],
        "wait_min": opt["wait_min"],
        "availability": avail,
        "score": round(composite, 1),
        "score_breakdown": {
            "time": round(time_score * 100, 1),
            "cost": round(cost_score * 100, 1),
            "availability": round(avail_score * 100, 1),
            "crowd": round(crowd_score * 100, 1),
        },
    }


def _ranked_options_for_exit(
    station: dict,
    exit_id: str,
    time_band: str,
    auto_unavailable: bool,
    distance_km: float | None = None,
) -> list[dict]:
    crowd_level = station.get("crowd", {}).get(exit_id, {}).get(time_band, "low")
    options = []
    for raw_opt in station.get("transport", []):
        if raw_opt.get("exit") != exit_id:
            continue
        mode = raw_opt.get("mode", "")
        if auto_unavailable and _is_auto_mode(mode):
            continue
        opt = dict(raw_opt)
        if mode == "walk":
            opt["wait_min"] = 0
        if distance_km is not None and distance_km > 0:
            opt["time_min"] = _estimate_mode_time_min(mode, distance_km)
        options.append(_score_option(opt, crowd_level))

    options.sort(
        key=lambda o: (
            -o["score"],
            o["time_min"] + o["wait_min"],
            o["cost_inr"],
        )
    )
    return options


def _haversine_km(lat1: float, lng1: float, lat2: float, lng2: float) -> float:
    """Compute great-circle distance in kilometers between two WGS84 coordinates."""
    r_km = 6371.0
    d_lat = math.radians(lat2 - lat1)
    d_lng = math.radians(lng2 - lng1)
    a = (
        math.sin(d_lat / 2.0) ** 2
        + math.cos(math.radians(lat1))
        * math.cos(math.radians(lat2))
        * math.sin(d_lng / 2.0) ** 2
    )
    return r_km * 2.0 * math.atan2(math.sqrt(a), math.sqrt(max(0.0, 1.0 - a)))


def _extract_coords(obj: dict[str, Any] | None) -> tuple[float, float] | None:
    """Extract validated (lat, lng) floats from an object with coords or top-level lat/lng."""
    if not isinstance(obj, dict):
        return None
    source = obj.get("coords") if isinstance(obj.get("coords"), dict) else obj
    lat = source.get("lat")
    lng = source.get("lng")
    if isinstance(lat, bool) or isinstance(lng, bool):
        return None
    try:
        lat_f = float(lat)
        lng_f = float(lng)
    except (TypeError, ValueError):
        return None
    if not (math.isfinite(lat_f) and math.isfinite(lng_f)):
        return None
    if not (-90.0 <= lat_f <= 90.0 and -180.0 <= lng_f <= 180.0):
        return None
    return lat_f, lng_f


def _select_nearest_exit_by_coords(
    open_exits: list[dict],
    target_coords: tuple[float, float] | None,
) -> tuple[dict, float] | None:
    """Pick the physically closest open exit using Haversine distance when coordinates exist."""
    if not target_coords or not open_exits:
        return None
    t_lat, t_lng = target_coords
    best: tuple[float, dict] | None = None
    for ex in open_exits:
        ex_coords = _extract_coords(ex)
        if ex_coords is None:
            continue
        dist_km = _haversine_km(ex_coords[0], ex_coords[1], t_lat, t_lng)
        if best is None or dist_km < best[0]:
            best = (dist_km, ex)
    if best is None:
        return None
    return best[1], best[0]


EXIT_GENERIC_TOKENS = {
    "gate",
    "exit",
    "side",
    "road",
    "rd",
    "near",
    "to",
    "the",
    "of",
    "and",
    "at",
    "in",
    "from",
    "pune",
    "metro",
    "no",
    "number",
    "north",
    "south",
    "east",
    "west",
}


def _score_exit_by_keywords(
    station: dict,
    open_exits: list[dict],
    query: str,
) -> tuple[float, dict] | None:
    """Score open exit names/landmarks against query, ignoring generic & station-name tokens."""
    query_norm = _normalize(query)
    if not query_norm or not open_exits:
        return None

    station_tokens = _tokenize(station.get("name", "")) | _tokenize(
        station.get("display_name", "")
    )
    ignored = EXIT_GENERIC_TOKENS | station_tokens
    query_tokens = _tokenize(query_norm)
    query_distinctive = query_tokens - ignored
    if not query_distinctive:
        return None

    best: tuple[float, dict] | None = None
    for ex in open_exits:
        raw_name = ex.get("name", "")
        # Strip leading "Gate 1 -" style prefix before splitting landmark segments
        stripped = re.sub(r"^\s*(?:gate|exit)\s*\w+\s*[-:–]?\s*", "", raw_name, flags=re.I)
        segments = [seg.strip() for seg in re.split(r"[/,|]", stripped) if seg.strip()]
        aliases = [str(a).strip() for a in (ex.get("aliases") or []) if str(a).strip()]
        landmarks = [str(l).strip() for l in (ex.get("landmarks") or []) if str(l).strip()]
        terms = [*segments, *aliases, *landmarks]

        score = 0.0
        for term in terms:
            term_norm = _normalize(term)
            if not term_norm:
                continue
            term_tokens = _tokenize(term_norm)
            term_distinctive = term_tokens - ignored
            if not term_distinctive:
                continue
            meaningful_overlap = (query_distinctive & term_distinctive) - {"station"}
            if not meaningful_overlap:
                continue
            if query_norm == term_norm:
                score = max(score, 1000.0 + len(term_norm))
            elif re.search(rf"(?<!\w){re.escape(term_norm)}(?!\w)", query_norm):
                score = max(score, 500.0 + len(term_norm))
            elif len(query_norm) >= 3 and re.search(
                rf"(?<!\w){re.escape(query_norm)}(?!\w)", term_norm
            ):
                score = max(score, 400.0 + len(query_norm))
            else:
                overlap_all = len(query_distinctive & term_distinctive)
                ratio = overlap_all / len(term_distinctive)
                score = max(score, 100.0 * ratio + overlap_all * 10.0)

        if score > 0 and (best is None or score > best[0]):
            best = (score, ex)

    return best


def _match_exit_by_keywords(
    station: dict,
    open_exits: list[dict],
    query: str,
) -> dict | None:
    hit = _score_exit_by_keywords(station, open_exits, query)
    return hit[1] if hit is not None else None


def _select_best_open_exit(
    station: dict,
    open_exits: list[dict],
    platform_id: str,
    time_band: str,
    auto_unavailable: bool,
    prefer_motorized: bool = False,
    distance_km: float | None = None,
) -> tuple[dict, list[dict]]:
    best_choice: tuple[tuple, dict, list[dict]] | None = None
    for ex in open_exits:
        opts = _ranked_options_for_exit(
            station,
            ex["id"],
            time_band,
            auto_unavailable,
            distance_km=distance_km,
        )
        walk_from_platform = ex.get("walk_min", {}).get(platform_id, 999)
        top_score = opts[0]["score"] if opts else -1.0
        has_motorized = any(o["mode"] != "walk" for o in opts)
        rank_key = (
            1 if opts else 0,
            1 if (prefer_motorized and has_motorized) else 0,
            top_score,
            -walk_from_platform,
        )
        if best_choice is None or rank_key > best_choice[0]:
            best_choice = (rank_key, ex, opts)

    assert best_choice is not None
    return best_choice[1], best_choice[2]


def _format_crowd_message(exit_name: str, crowd_level: str, delay_min: int, lang: str) -> str:
    level_label = CROWD_LABELS.get(lang, CROWD_LABELS["en"]).get(crowd_level, crowd_level)
    if lang == "hi":
        return f"{exit_name} पर भीड़ {level_label} है (अतिरिक्त देरी: {delay_min} मिनट)।"
    if lang == "mr":
        return f"{exit_name} येथे गर्दी {level_label} आहे (अतिरिक्त विलंब: {delay_min} मिनिटे)."
    return f"Crowd at {exit_name} is {level_label} (estimated delay: {delay_min} min)."


def _format_alternate_reason(
    best_exit_id: str,
    best_exit_closed: bool,
    auto_unavailable: bool,
    alt_exit_name: str,
    alt_mode: str,
    lang: str,
) -> str:
    mode_name = _mode_label(alt_mode, lang)
    is_walk = alt_mode == "walk"
    if best_exit_closed and auto_unavailable:
        if lang == "hi":
            action = f"{alt_exit_name} से पैदल जाएं।" if is_walk else f"{alt_exit_name} से {mode_name} लें।"
            return f"एग्जिट {best_exit_id} बंद है और ऑटो उपलब्ध नहीं हैं; {action}"
        if lang == "mr":
            action = f"{alt_exit_name} मधून चालत जा." if is_walk else f"{alt_exit_name} वरून {mode_name} घ्या."
            return f"एक्झिट {best_exit_id} बंद आहे आणि ऑटो उपलब्ध नाहीत; {action}"
        action = f"walk from {alt_exit_name}." if is_walk else f"use {alt_exit_name} with {mode_name}."
        return f"Exit {best_exit_id} is closed and autos are unavailable; {action}"
    if best_exit_closed:
        if lang == "hi":
            action = f"{alt_exit_name} से पैदल जाएं।" if is_walk else f"{alt_exit_name} से {mode_name} लें।"
            return f"एग्जिट {best_exit_id} बंद है; इसके बजाय {action}"
        if lang == "mr":
            action = f"{alt_exit_name} मधून चालत जा." if is_walk else f"{alt_exit_name} वरून {mode_name} घ्या."
            return f"एक्झिट {best_exit_id} बंद आहे; त्याऐवजी {action}"
        action = f"walk from {alt_exit_name} instead." if is_walk else f"use {alt_exit_name} with {mode_name} instead."
        return f"Exit {best_exit_id} is closed; {action}"
    if lang == "hi":
        return (
            f"ऑटो रिक्शा उपलब्ध नहीं हैं; वैकल्पिक रूप से {alt_exit_name} से पैदल जा सकते हैं।"
            if is_walk
            else f"ऑटो रिक्शा उपलब्ध नहीं हैं; वैकल्पिक रूप से {alt_exit_name} से {mode_name} उपलब्ध है।"
        )
    if lang == "mr":
        return (
            f"ऑटो रिक्षा उपलब्ध नाहीत; पर्यायी म्हणून {alt_exit_name} मधून चालत जाता येते."
            if is_walk
            else f"ऑटो रिक्षा उपलब्ध नाहीत; पर्यायी म्हणून {alt_exit_name} वरून {mode_name} उपलब्ध आहे."
        )
    return (
        f"Auto-rickshaws are unavailable; you can walk via {alt_exit_name}."
        if is_walk
        else f"Auto-rickshaws are unavailable; {mode_name} is available via {alt_exit_name}."
    )


def _format_explanation(
    lang: str,
    station_name: str,
    dest_name: str,
    platform: dict,
    exit_obj: dict,
    top_pick: dict | None,
    buffer_min: int,
    crowd_level: str,
    alternate: dict | None,
) -> str:
    p_id = platform.get("id", "")
    towards = platform.get("towards", "")
    exit_name = exit_obj.get("name", "")
    crowd_label = CROWD_LABELS.get(lang, CROWD_LABELS["en"]).get(crowd_level, crowd_level)

    if top_pick:
        mode_name = _mode_label(top_pick["mode"], lang)
        cost = top_pick["cost_inr"]
        if lang == "hi":
            base = (
                f"{station_name} से {dest_name} जाने के लिए प्लेटफॉर्म {p_id} ({towards} की ओर) से उतरें "
                f"और {exit_name} से बाहर निकलें। सबसे अच्छा विकल्प {mode_name} (₹{cost}) है। "
                f"भीड़ {crowd_label} है और कुल ट्रांसफर बफर {buffer_min} मिनट है।"
            )
        elif lang == "mr":
            base = (
                f"{station_name} वरून {dest_name} कडे जाण्यासाठी प्लॅटफॉर्म {p_id} ({towards} दिशेने) वर उतरा "
                f"आणि {exit_name} मधून बाहेर पडा. सर्वोत्तम पर्याय {mode_name} (₹{cost}) आहे. "
                f"गर्दी {crowd_label} असून एकूण ट्रान्सफर बफर {buffer_min} मिनिटे आहे."
            )
        else:
            base = (
                f"To reach {dest_name} from {station_name}, alight at Platform {p_id} (towards {towards}) "
                f"and take {exit_name}. Best last-mile option: {mode_name} (₹{cost}). "
                f"Crowd is {crowd_label} with a total transfer buffer of {buffer_min} min."
            )
    else:
        if lang == "hi":
            base = (
                f"{station_name} से {dest_name} जाने के लिए प्लेटफॉर्म {p_id} ({towards} की ओर) और "
                f"{exit_name} चुनें। इस एग्जिट पर कोई परिवहन विकल्प उपलब्ध नहीं है।"
            )
        elif lang == "mr":
            base = (
                f"{station_name} वरून {dest_name} साठी प्लॅटफॉर्म {p_id} ({towards} दिशेने) आणि "
                f"{exit_name} निवडा. या एक्झिटवर कोणताही वाहतूक पर्याय उपलब्ध नाही."
            )
        else:
            base = (
                f"To reach {dest_name} from {station_name}, use Platform {p_id} (towards {towards}) "
                f"and {exit_name}. No transport options are available at this exit."
            )

    if alternate and alternate.get("reason"):
        return f"{base} {alternate['reason']}"
    return base


def _find_destination_by_name(
    stations: list[dict],
    dest_name: str | None,
    station_obj: dict | None,
) -> tuple[dict, dict, str] | None:
    if not dest_name:
        return None
    target_norm = _normalize(dest_name)
    candidates = [station_obj] if station_obj is not None else stations
    for st in candidates:
        for dest in st.get("destinations", []):
            if _normalize(dest.get("name", "")) == target_norm:
                return st, dest, dest.get("name", "")
    return None


def build_recommendation(data: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    """Compute last-mile commute recommendation from loaded transit.json data."""
    stations = data.get("stations", [])
    time_bands = data.get("time_bands", [])

    query = payload.get("query", "")
    if not _normalize(query):
        raise ValueError("Query must not be empty.")

    lang = (payload.get("language") or "en").lower()
    if lang not in ("en", "hi", "mr"):
        lang = "en"

    station_ref = payload.get("destination_station") or payload.get("station")
    station_obj = _find_station(stations, station_ref)
    if station_ref and station_obj is None:
        raise LookupError(f"Unknown station: {station_ref}")

    source_station_ref = payload.get("source_station")
    source_station_obj = _find_station(stations, source_station_ref)
    if source_station_ref and source_station_obj is None:
        raise LookupError(f"Unknown source station: {source_station_ref}")

    map_place = payload.get("map_place")
    if not isinstance(map_place, dict):
        map_place = None

    time_band = payload.get("time_band")
    if not time_band or (time_bands and time_band not in time_bands):
        time_band = time_bands[0] if time_bands else "midday"

    extracted = extract_query_intent(query, stations, lang, selected_station=station_obj)
    extraction_ok = extracted is not None

    if station_obj is None and extracted and extracted.get("station"):
        station_obj = _find_station(stations, extracted["station"])

    is_map_pin_fallback = False
    dest_match_score = 0.0
    gemini_match = (
        _find_destination_by_name(stations, extracted.get("destination"), station_obj)
        if extracted
        else None
    )
    if gemini_match is not None:
        station_obj, destination, matched_term = gemini_match
        dest_match_score = 1000.0
    else:
        try:
            dest_match_score, station_obj, destination, matched_term = (
                _match_destination_with_score(stations, query, station_obj)
            )
        except LookupError:
            if map_place is not None and station_obj is not None:
                if not station_obj.get("exits", []):
                    raise
                is_map_pin_fallback = True
                destination = {
                    "id": "map_pin",
                    "name": map_place.get("name") or query.strip(),
                    "aliases": [],
                    "best_exit": "",
                    "distance_km": None,
                    "coords": {
                        "lat": map_place.get("lat"),
                        "lng": map_place.get("lng"),
                    },
                }
                matched_term = ""
            else:
                raise

    station_disruptions = station_obj.get("disruptions", {})
    req_disruptions = payload.get("disruptions") or {}
    if not isinstance(req_disruptions, dict):
        req_disruptions = {}

    auto_unavailable = bool(
        req_disruptions.get(
            "auto_unavailable",
            station_disruptions.get("auto_unavailable", False),
        )
    )
    raw_closed = req_disruptions.get(
        "closed_exits",
        station_disruptions.get("closed_exits", []),
    )
    closed_exits_set = {str(x).strip().upper() for x in (raw_closed or [])}

    extracted_prefs = (extracted or {}).get("preferences") or {}
    direction_hint = (
        payload.get("direction")
        or payload.get("towards")
        or payload.get("platform")
        or extracted_prefs.get("direction")
    )

    stops_count = None
    if source_station_obj is not None:
        stops_count, inferred_dir = _compute_corridor_stops_and_direction(
            source_station_obj, station_obj
        )
        if not direction_hint and inferred_dir:
            direction_hint = inferred_dir
        if stops_count is None:
            src_idx = next(
                (i for i, s in enumerate(stations) if s.get("id") == source_station_obj.get("id")),
                None,
            )
            dst_idx = next(
                (i for i, s in enumerate(stations) if s.get("id") == station_obj.get("id")),
                None,
            )
            if src_idx is not None and dst_idx is not None:
                stops_count = abs(dst_idx - src_idx)
                if not direction_hint and src_idx != dst_idx:
                    platforms = station_obj.get("platforms", [])
                    if platforms:
                        target_platform = platforms[-1] if dst_idx > src_idx else platforms[0]
                        direction_hint = target_platform.get("id") or target_platform.get("towards")

    platform = _pick_platform(station_obj, query, matched_term, direction_hint)
    platform_id = platform.get("id", "")

    all_exits = station_obj.get("exits", [])
    open_exits = [ex for ex in all_exits if str(ex.get("id", "")).strip().upper() not in closed_exits_set]
    if not open_exits:
        raise ValueError(f"All exits at {station_obj.get('name')} are currently closed.")

    target_coords = _extract_coords(map_place) or _extract_coords(destination)
    payload_km = _parse_positive_km(payload.get("last_mile_km"))
    dest_km = _parse_positive_km(destination.get("distance_km"))
    effective_distance_km = dest_km if dest_km is not None else payload_km

    if is_map_pin_fallback:
        nearest = _select_nearest_exit_by_coords(open_exits, target_coords)
        if nearest is not None:
            selected_exit, nearest_km = nearest
            destination["distance_km"] = round(nearest_km, 2)
            effective_distance_km = nearest_km
        else:
            if payload_km is not None and destination.get("distance_km") is None:
                destination["distance_km"] = round(payload_km, 2)
            kw_exit = _match_exit_by_keywords(station_obj, open_exits, query)
            if kw_exit is not None:
                selected_exit = kw_exit
            else:
                selected_exit, _ = _select_best_open_exit(
                    station_obj,
                    open_exits,
                    platform_id,
                    time_band,
                    auto_unavailable=auto_unavailable,
                    distance_km=effective_distance_km,
                )
        destination["best_exit"] = selected_exit["id"]
        best_exit_id = str(selected_exit["id"]).strip().upper()
        best_exit_closed = False
        options = _ranked_options_for_exit(
            station_obj,
            selected_exit["id"],
            time_band,
            auto_unavailable,
            distance_km=effective_distance_km,
        )
    else:
        best_exit_id = str(destination.get("best_exit", "")).strip().upper()
        best_exit_obj = next(
            (ex for ex in all_exits if str(ex.get("id", "")).strip().upper() == best_exit_id),
            None,
        )
        # Prefer a strictly more specific open exit landmark match over a weak/shorter destination match
        # (e.g. "JM Road South" -> Gate 3 instead of generic "JM Road" -> Gate 2).
        exit_kw_hit = (
            _score_exit_by_keywords(station_obj, open_exits, query)
            if gemini_match is None
            else None
        )
        if (
            exit_kw_hit is not None
            and str(exit_kw_hit[1].get("id", "")).strip().upper() != best_exit_id
            and exit_kw_hit[0] > dest_match_score
        ):
            selected_exit = exit_kw_hit[1]
            best_exit_id = str(selected_exit["id"]).strip().upper()
            best_exit_closed = False
            options = _ranked_options_for_exit(
                station_obj,
                selected_exit["id"],
                time_band,
                auto_unavailable,
                distance_km=effective_distance_km,
            )
        else:
            best_exit_closed = best_exit_obj is None or best_exit_id in closed_exits_set

            if not best_exit_closed and best_exit_obj is not None:
                selected_exit = best_exit_obj
                options = _ranked_options_for_exit(
                    station_obj,
                    selected_exit["id"],
                    time_band,
                    auto_unavailable,
                    distance_km=effective_distance_km,
                )
            else:
                nearest = _select_nearest_exit_by_coords(open_exits, target_coords)
                if nearest is not None:
                    selected_exit, _ = nearest
                    options = _ranked_options_for_exit(
                        station_obj,
                        selected_exit["id"],
                        time_band,
                        auto_unavailable,
                        distance_km=effective_distance_km,
                    )
                else:
                    selected_exit, options = _select_best_open_exit(
                        station_obj,
                        open_exits,
                        platform_id,
                        time_band,
                        auto_unavailable,
                        distance_km=effective_distance_km,
                    )

    selected_exit_id = selected_exit["id"]
    exit_walk_min = selected_exit.get("walk_min", {}).get(platform_id, 0)
    crowd_level = station_obj.get("crowd", {}).get(selected_exit_id, {}).get(time_band, "low")
    crowd_delay_min = CROWD_DELAY_MIN.get(crowd_level, 0)

    top_pick = options[0] if options else None
    transport_wait_min = top_pick["wait_min"] if top_pick else 0
    transfer_time_min = top_pick["time_min"] if top_pick else 0
    transfer_buffer_min = exit_walk_min + crowd_delay_min + transport_wait_min + transfer_time_min

    buffer_obj = {
        "transfer_buffer_min": transfer_buffer_min,
        "breakdown": {
            "exit_walk_min": exit_walk_min,
            "crowd_delay_min": crowd_delay_min,
            "transport_wait_min": transport_wait_min,
            "transfer_time_min": transfer_time_min,
        },
    }

    crowd_advisory = {
        "level": crowd_level,
        "delay_min": crowd_delay_min,
        "time_band": time_band,
        "message": _format_crowd_message(selected_exit["name"], crowd_level, crowd_delay_min, lang),
    }

    alternate = None
    if best_exit_closed or auto_unavailable:
        if best_exit_closed:
            alt_exit = selected_exit
            alt_transport = top_pick
        else:
            other_open = [ex for ex in open_exits if ex["id"] != selected_exit_id]
            if other_open:
                cand_exit, cand_opts = _select_best_open_exit(
                    station_obj,
                    other_open,
                    platform_id,
                    time_band,
                    auto_unavailable=True,
                    prefer_motorized=True,
                    distance_km=effective_distance_km,
                )
                if cand_opts:
                    alt_exit, alt_transport = cand_exit, cand_opts[0]
                else:
                    alt_exit, alt_transport = selected_exit, top_pick
            else:
                alt_exit, alt_transport = selected_exit, top_pick

        alt_walk = alt_exit.get("walk_min", {}).get(platform_id, 0)
        alt_mode = alt_transport["mode"] if alt_transport else "walk"
        alternate = {
            "exit": {
                "id": alt_exit["id"],
                "name": alt_exit["name"],
                "has_lift": alt_exit.get("has_lift", False),
                "walk_min": alt_walk,
            },
            "transport": alt_transport,
            "reason": _format_alternate_reason(
                best_exit_id=best_exit_id,
                best_exit_closed=best_exit_closed,
                auto_unavailable=auto_unavailable,
                alt_exit_name=alt_exit["name"],
                alt_mode=alt_mode,
                lang=lang,
            ),
        }

    exit_info = {
        "id": selected_exit["id"],
        "name": selected_exit["name"],
        "has_lift": selected_exit.get("has_lift", False),
        "walk_min": exit_walk_min,
        "is_best_exit": not best_exit_closed,
    }

    fallback_explanation = _format_explanation(
        lang=lang,
        station_name=station_obj.get("name", ""),
        dest_name=destination.get("name", ""),
        platform=platform,
        exit_obj=selected_exit,
        top_pick=top_pick,
        buffer_min=transfer_buffer_min,
        crowd_level=crowd_level,
        alternate=alternate,
    )

    computed_facts = {
        "station": station_obj.get("name"),
        "destination": destination.get("name"),
        "distance_km": destination.get("distance_km"),
        "time_band": time_band,
        "platform": platform,
        "exit": exit_info,
        "crowd_advisory": {
            "level": crowd_level,
            "delay_min": crowd_delay_min,
        },
        "top_pick": top_pick,
        "options": [
            {
                "mode": o["mode"],
                "cost_inr": o["cost_inr"],
                "time_min": o["time_min"],
                "wait_min": o["wait_min"],
                "availability": o["availability"],
                "score": o["score"],
            }
            for o in options
        ],
        "buffer": buffer_obj,
        "alternate": alternate,
    }
    gemini_explanation = generate_friendly_explanation(computed_facts, lang)
    explanation_ok = bool(gemini_explanation)
    explanation = gemini_explanation if explanation_ok else fallback_explanation
    source = "gemini" if (extraction_ok and explanation_ok) else "fallback"

    return {
        "source_station": (
            {
                "id": source_station_obj.get("id"),
                "name": source_station_obj.get("name"),
            }
            if source_station_obj is not None
            else None
        ),
        "stops_count": stops_count,
        "station": {
            "id": station_obj.get("id"),
            "name": station_obj.get("name"),
        },
        "destination": destination,
        "time_band": time_band,
        "language": lang,
        "platform": platform,
        "exit": exit_info,
        "crowd_advisory": crowd_advisory,
        "options": options,
        "top_pick": top_pick,
        "buffer": buffer_obj,
        "alternate": alternate,
        "explanation": explanation,
        "source": source,
        "extracted": extracted,
    }
