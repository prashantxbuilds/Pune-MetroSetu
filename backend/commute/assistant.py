"""Plain-Python + Gemini place resolution and voice doubt-resolution helpers."""

from datetime import datetime, timedelta, timezone
from typing import Any

from .gemini_client import answer_commute_doubt, resolve_place_suggestions
from .recommender import (
    CROWD_DELAY_MIN,
    _find_station,
    _mode_label,
    _normalize,
    _score_term_match,
    _tokenize,
    build_recommendation,
)

IST_TZ = timezone(timedelta(hours=5, minutes=30))


def _current_ist_time_info() -> dict[str, str]:
    now_ist = datetime.now(IST_TZ)
    hour = now_ist.hour
    if 7 <= hour < 11:
        band = "morning_peak"
    elif 11 <= hour < 17:
        band = "midday"
    elif 17 <= hour < 21:
        band = "evening_peak"
    else:
        band = "night"
    return {
        "time_str": now_ist.strftime("%I:%M %p IST").lstrip("0"),
        "time_band": band,
    }


def _station_label(st: dict[str, Any]) -> str:
    return st.get("display_name") or st.get("name") or ""


def _match_station_in_message(stations: list[dict[str, Any]], msg_norm: str) -> dict[str, Any] | None:
    best_match: tuple[int, dict[str, Any]] | None = None
    for st in stations:
        candidates = [st.get("name", ""), st.get("display_name", "")]
        for cand in candidates:
            c_norm = _normalize(cand)
            if not c_norm:
                continue
            if c_norm in msg_norm:
                score = len(c_norm)
                if best_match is None or score > best_match[0]:
                    best_match = (score, st)
    if best_match:
        return best_match[1]

    # Partial token match for multi-word station names (e.g. "wakad", "hinjawadi", "deccan")
    msg_tokens = _tokenize(msg_norm)
    for st in stations:
        for cand in (st.get("name", ""), st.get("display_name", "")):
            c_tokens = [
                t
                for t in _tokenize(cand)
                if len(t) >= 4
                and t not in ("pune", "line", "chowk", "phase", "nagar", "road", "court", "college")
            ]
            if any(tok in msg_tokens for tok in c_tokens):
                return st
    return None


def resolve_places(data: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    """Resolve keyword or nearby-location queries into selectable OpenStreetMap place suggestions."""
    stations = data.get("stations", [])
    query = (payload.get("query") or "").strip()
    if not query:
        raise ValueError("Query must not be empty.")

    lang = (payload.get("language") or "en").lower()
    if lang not in ("en", "hi", "mr"):
        lang = "en"

    station_ref = payload.get("destination_station") or payload.get("station")
    station_obj = _find_station(stations, station_ref)
    if station_ref and station_obj is None:
        raise LookupError(f"Unknown station: {station_ref}")

    # 1. Keyword + alias scoring over transit.json
    query_norm = _normalize(query)
    query_tokens = _tokenize(query_norm)
    keyword_matches: list[tuple[float, dict[str, Any]]] = []
    scope = [station_obj] if station_obj is not None else stations

    for st in scope:
        for dest in st.get("destinations", []):
            terms = [dest.get("name", ""), *dest.get("aliases", [])]
            best_score = 0.0
            for term in terms:
                score, _ = _score_term_match(query_norm, query_tokens, term)
                if score > best_score:
                    best_score = score
            if best_score > 0:
                keyword_matches.append(
                    (
                        best_score,
                        {
                            "label": dest["name"],
                            "osm_query": f"{dest['name']} {st['name']}",
                            "matched_station": st["name"],
                            "matched_station_id": st["id"],
                            "matched_destination": dest["name"],
                            "reason": f"Matched near {st['name']} (Exit {dest.get('best_exit')})",
                        },
                    )
                )

    keyword_matches.sort(key=lambda item: -item[0])

    # 2. Gemini AI nearby/intent place suggestions
    ai_suggestions = resolve_place_suggestions(query, stations, lang, selected_station=station_obj)
    source = "gemini" if ai_suggestions is not None else "fallback"

    merged: list[dict[str, Any]] = []
    seen_labels: set[str] = set()

    if ai_suggestions:
        for item in ai_suggestions:
            key = item["label"].lower()
            if key in seen_labels:
                continue
            seen_labels.add(key)
            st_obj = _find_station(stations, item.get("matched_station")) or station_obj
            merged.append(
                {
                    "label": item["label"],
                    "osm_query": item["osm_query"],
                    "matched_station": st_obj["name"] if st_obj else None,
                    "matched_station_id": st_obj["id"] if st_obj else None,
                    "matched_destination": item.get("matched_destination"),
                    "reason": item.get("reason") or "AI nearby location match",
                }
            )

    for _, item in keyword_matches[:3]:
        key = item["label"].lower()
        if key in seen_labels:
            continue
        seen_labels.add(key)
        merged.append(item)

    # Always provide a direct OpenStreetMap search suggestion for custom nearby places
    if not merged:
        area_hint = f"{query} {station_obj['name']}" if station_obj else query
        merged.append(
            {
                "label": query,
                "osm_query": area_hint,
                "matched_station": station_obj["name"] if station_obj else None,
                "matched_station_id": station_obj["id"] if station_obj else None,
                "matched_destination": None,
                "reason": "Search directly on OpenStreetMap",
            }
        )

    return {
        "suggestions": merged[:4],
        "source": source,
    }


def _fallback_doubt_answer(
    message: str,
    data: dict[str, Any],
    station_obj: dict[str, Any] | None,
    time_band: str,
    lang: str,
    route_result: dict[str, Any] | None,
    ist_info: dict[str, str] | None = None,
) -> str:
    msg = _normalize(message)
    stations = data.get("stations", [])
    target_station = station_obj or (stations[0] if stations else None)

    if route_result is not None:
        return route_result["explanation"]

    if target_station is None:
        return "No transit station data is currently loaded."

    st_name = _station_label(target_station)
    time_label = time_band.replace("_", " ")
    clock_note = f" ({ist_info['time_str']})" if ist_info else ""

    # 0. Line / network / station count questions
    if any(
        k in msg
        for k in (
            "line 1",
            "line 2",
            "line 3",
            "purple",
            "aqua",
            "pink",
            "lines",
            "how many station",
            "kitne station",
            "कितने स्टेशन",
            "किती स्थानक",
        )
    ):
        l1 = [_station_label(s) for s in stations if "line1" in (s.get("lines") or [])]
        l2 = [_station_label(s) for s in stations if "line2" in (s.get("lines") or [])]
        l3 = [_station_label(s) for s in stations if "line3" in (s.get("lines") or [])]
        if "line 3" in msg or "pink" in msg or "लाइन 3" in msg or "पिंक" in msg:
            if lang == "hi":
                return f"लाइन 3 (पिंक लाइन) पर मान से डिस्ट्रिक्ट कोर्ट पुणे लाइन 3 तक {len(l3)} स्टेशन हैं, जिनमें हिंजवडी, वाकड चौक, बालेवाड़ी, औंध और सावित्रीबाई फुले पुणे विश्वविद्यालय शामिल हैं।"
            if lang == "mr":
                return f"लाइन 3 (पिंक लाइन) वर मान ते डिस्ट्रिक्ट कोर्ट पुणे लाइन 3 अशी {len(l3)} स्थानके आहेत, ज्यात हिंजवडी, वाकड चौक, बालेवाडी, औंध आणि सावित्रीबाई फुले पुणे विद्यापीठ यांचा समावेश आहे."
            return (
                f"Line 3 (Pink Line) has {len(l3)} stations from Maan to District Court Pune Line 3, "
                "covering Hinjawadi, Wakad Chowk, Balewadi, Aundh, and Savitribai Phule Pune University."
            )
        if "line 2" in msg or "aqua" in msg or "लाइन 2" in msg or "एक्वा" in msg or "अॅक्वा" in msg:
            if lang == "hi":
                return f"लाइन 2 (एक्वा लाइन) पर वनाज से रामवाडी तक {len(l2)} स्टेशन हैं, जिनमें डेक्कन जिमखाना, डिस्ट्रिक्ट कोर्ट पुणे, पुणे रेलवे स्टेशन और कल्याणी नगर शामिल हैं।"
            if lang == "mr":
                return f"लाइन 2 (अॅक्वा लाइन) वर वनाझ ते रामवाडी अशी {len(l2)} स्थानके आहेत, ज्यात डेक्कन जिमखाना, डिस्ट्रिक्ट कोर्ट पुणे, पुणे रेल्वे स्थानक आणि कल्याणीनगर यांचा समावेश आहे."
            return (
                f"Line 2 (Aqua Line) has {len(l2)} stations from Vanaz to Ramwadi, "
                "including Deccan Gymkhana, District Court Pune, Pune Railway Station, and Kalyani Nagar."
            )
        if "line 1" in msg or "purple" in msg or "लाइन 1" in msg or "पर्पल" in msg:
            if lang == "hi":
                return f"लाइन 1 (पर्पल लाइन) पर पीसीएमसी से स्वारगेट तक {len(l1)} स्टेशन हैं, जिनमें नाशिक फाटा, शिवाजी नगर, डिस्ट्रिक्ट कोर्ट पुणे और महात्मा फुले मंडई शामिल हैं।"
            if lang == "mr":
                return f"लाइन 1 (पर्पल लाइन) वर पीसीएमसी ते स्वारगेट अशी {len(l1)} स्थानके आहेत, ज्यात नाशिक फाटा, शिवाजीनगर, डिस्ट्रिक्ट कोर्ट पुणे आणि महात्मा फुले मंडई यांचा समावेश आहे."
            return (
                f"Line 1 (Purple Line) has {len(l1)} stations from Pcmc to Swargate, "
                "including Nashik Phata, Shivaji Nagar, District Court Pune, and Mahatma Phule Mandai."
            )
        if lang == "hi":
            return f"पुणे मेट्रो में 3 लाइनों पर कुल {len(stations)} स्टेशन हैं: लाइन 1 पर्पल ({len(l1)} स्टेशन), लाइन 2 एक्वा ({len(l2)} स्टेशन) और लाइन 3 पिंक ({len(l3)} स्टेशन)।"
        if lang == "mr":
            return f"पुणे मेट्रोमध्ये 3 मार्गांवर एकूण {len(stations)} स्थानके आहेत: लाइन 1 पर्पल ({len(l1)} स्थानके), लाइन 2 अॅक्वा ({len(l2)} स्थानके) आणि लाइन 3 पिंक ({len(l3)} स्थानके)."
        return (
            f"Pune Metro has {len(stations)} stations across 3 lines: "
            f"Line 1 Purple ({len(l1)} stations, Pcmc to Swargate), "
            f"Line 2 Aqua ({len(l2)} stations, Vanaz to Ramwadi), and "
            f"Line 3 Pink ({len(l3)} stations, Maan to District Court Pune Line 3)."
        )

    # 0b. Interchange questions
    if any(k in msg for k in ("interchange", "transfer", "change line", "connect", "बदल", "इंटरचेंज")):
        if lang == "hi":
            return "पुणे मेट्रो में डिस्ट्रिक्ट कोर्ट (सिविल कोर्ट) मुख्य इंटरचेंज स्टेशन है, जहाँ लाइन 1 (पर्पल), लाइन 2 (एक्वा) और लाइन 3 (पिंक लाइन) आपस में जुड़ती हैं।"
        if lang == "mr":
            return "पुणे मेट्रोमध्ये डिस्ट्रिक्ट कोर्ट (सिव्हिल कोर्ट) हे मुख्य इंटरचेंज स्थानक आहे, जिथे लाइन 1 (पर्पल), लाइन 2 (अॅक्वा) आणि लाइन 3 (पिंक लाइन) एकत्र येतात."
        return "District Court, Pune (Civil Court) is the main interchange hub connecting Line 1 (Purple), Line 2 (Aqua), and Line 3 (Pink Line)."

    # 1. Lift / accessibility questions
    if any(k in msg for k in ("lift", "elevator", "wheelchair", "stairs", "लिफ्ट", "सीढ़ी", "पायऱ्या")):
        lift_exits = [e["name"] for e in target_station.get("exits", []) if e.get("has_lift")]
        if lang == "hi":
            if lift_exits:
                return f"{st_name} स्टेशन पर {', '.join(lift_exits)} पर लिफ्ट उपलब्ध है।"
            return f"{st_name} स्टेशन के किसी भी एग्जिट पर लिफ्ट उपलब्ध नहीं है।"
        if lang == "mr":
            if lift_exits:
                return f"{st_name} स्थानकावर {', '.join(lift_exits)} येथे लिफ्ट उपलब्ध आहे."
            return f"{st_name} स्थानकावरील कोणत्याही एक्झिटवर लिफ्ट उपलब्ध नाही."
        if lift_exits:
            return f"At {st_name}, lift access is available at {', '.join(lift_exits)}."
        return f"None of the exits at {st_name} currently have lift access."

    # 2. Crowd / real-time rush questions
    if any(k in msg for k in ("crowd", "busy", "rush", "now", "right now", "current", "abhi", "भीड़", "गर्दी", "अभी", "सध्या")):
        crowd_map = target_station.get("crowd", {})
        parts = []
        for ex in target_station.get("exits", []):
            lvl = crowd_map.get(ex["id"], {}).get(time_band, "low")
            delay = CROWD_DELAY_MIN.get(lvl, 0)
            parts.append(f"{ex['name']}: {lvl} (+{delay} min)")
        if lang == "hi":
            return f"अभी{clock_note} {st_name} ({time_label}) पर भीड़ की स्थिति: {'; '.join(parts)}।"
        if lang == "mr":
            return f"सध्या{clock_note} {st_name} ({time_label}) येथे गर्दीची स्थिती: {'; '.join(parts)}."
        return f"Current crowd at {st_name}{clock_note} ({time_label}): {'; '.join(parts)}."

    # 3. Platform / direction questions
    if any(k in msg for k in ("platform", "towards", "direction", "प्लेटफॉर्म", "प्लॅटफॉर्म", "दिशा")):
        plats = ", ".join(
            f"{p['id'].upper()} (towards {p['towards']})" for p in target_station.get("platforms", [])
        )
        if lang == "hi":
            return f"{st_name} स्टेशन के प्लेटफॉर्म: {plats}।"
        if lang == "mr":
            return f"{st_name} स्थानकावरील प्लॅटफॉर्म: {plats}."
        return f"Platforms at {st_name}: {plats}."

    # 4. Auto unavailable / disruption / transport / fare questions
    if any(k in msg for k in ("unavailable", "auto", "bus", "walk", "fare", "cost", "transport", "ride", "ऑटो", "बस", "किराया", "भाडे", "रिक्षा")):
        transports = target_station.get("transport", [])
        non_auto = [tr for tr in transports if "auto" not in tr.get("mode", "").lower()]
        pool = non_auto if ("unavailable" in msg or "न मिले" in msg or "नसल्यास" in msg) and non_auto else transports
        seen = set()
        opts = []
        for tr in pool:
            mode_name = _mode_label(tr["mode"], lang)
            if mode_name in seen:
                continue
            seen.add(mode_name)
            cost_txt = "free" if tr["cost_inr"] == 0 else f"₹{tr['cost_inr']}"
            opts.append(f"{mode_name} (Exit {tr['exit']}, {tr['time_min']} min + {tr['wait_min']} min wait, {cost_txt})")
        opts_str = "; ".join(opts[:3])
        if lang == "hi":
            return f"{st_name} पर उपलब्ध लास्ट-माइल विकल्प: {opts_str}।"
        if lang == "mr":
            return f"{st_name} येथे उपलब्ध लास्ट-माइल पर्याय: {opts_str}."
        return f"Last-mile options at {st_name}: {opts_str}."

    # 5. Active planned route questions
    active_route = route_result
    if active_route is None and isinstance(data.get("_active_route"), dict):
        active_route = data["_active_route"]
    if active_route is not None and any(
        k in msg for k in ("route", "plan", "buffer", "option", "top pick", "रूट", "मार्ग", "बफर")
    ):
        st_label = active_route.get("station", {}).get("name", st_name)
        plat = active_route.get("platform", {})
        ex = active_route.get("exit", {})
        buf = active_route.get("buffer", {}).get("transfer_buffer_min", 0)
        top = active_route.get("top_pick") or {}
        top_txt = f"{_mode_label(top.get('mode', ''), lang)} ({top.get('time_min', 0)} min)" if top else ""
        if lang == "hi":
            return f"आपके प्लान किए गए रूट के अनुसार {st_label} पर प्लेटफॉर्म {plat.get('id', '').upper()} ({plat.get('towards', '')}) से उतरें और {ex.get('name', '')} से बाहर निकलें। कुल ट्रांसफर बफर {buf} मिनट है। {top_txt}"
        if lang == "mr":
            return f"तुमच्या नियोजित मार्गानुसार {st_label} येथे प्लॅटफॉर्म {plat.get('id', '').upper()} ({plat.get('towards', '')}) वर उतरा आणि {ex.get('name', '')} मधून बाहेर पडा. एकूण ट्रान्सफर बफर {buf} मिनिटे आहे. {top_txt}"
        return f"For your planned route to {st_label}, alight at platform {plat.get('id', '').upper()} (towards {plat.get('towards', '')}) and use {ex.get('name', '')}. Total transfer buffer is {buf} min. Best last-mile: {top_txt}."

    # 6. Exit / landmark questions (with exact exit count)
    if any(k in msg for k in ("exit", "gate", "landmark", "near", "place", "kitne", "how many", "एग्जिट", "एक्झिट", "कितने", "किती")):
        exits_list = target_station.get("exits", [])
        exits_summary = ", ".join(
            f"{e['name']} ({'Lift' if e.get('has_lift') else 'Stairs'})" for e in exits_list
        )
        dests_summary = ", ".join(d["name"] for d in target_station.get("destinations", []))
        if lang == "hi":
            return f"{st_name} स्टेशन पर कुल {len(exits_list)} एग्जिट हैं: {exits_summary}। प्रमुख स्थान: {dests_summary}।"
        if lang == "mr":
            return f"{st_name} स्थानकावर एकूण {len(exits_list)} एक्झिट आहेत: {exits_summary}. प्रमुख ठिकाणे: {dests_summary}."
        return f"{st_name} has {len(exits_list)} exits: {exits_summary}. Nearby places: {dests_summary}."

    # Default helpful summary for the matched/active station
    plats = ", ".join(f"{p['id'].upper()} towards {p['towards']}" for p in target_station.get("platforms", []))
    exits_summary = ", ".join(e["name"] for e in target_station.get("exits", []))
    dests = ", ".join(d["name"] for d in target_station.get("destinations", []))
    if lang == "hi":
        return f"{st_name} स्टेशन ({plats}): एग्जिट — {exits_summary}। प्रमुख स्थान: {dests}। आप लिफ्ट, भीड़, प्लेटफॉर्म या ऑटो/बस के बारे में पूछ सकते हैं।"
    if lang == "mr":
        return f"{st_name} स्थानक ({plats}): एक्झिट — {exits_summary}. जवळची ठिकाणे: {dests}. तुम्ही लिफ्ट, गर्दी, प्लॅटफॉर्म किंवा ऑटो/बस बद्दल विचारू शकता."
    return (
        f"{st_name} ({plats}) has {exits_summary}. Nearby places: {dests}. "
        "Ask me about exits, lifts, current crowd, fares, or any Pune Metro line."
    )


def _is_station_info_question(msg_norm: str) -> bool:
    """Detect station-level Q&A questions so destination aliases equal to station names don't hijack them."""
    return any(
        k in msg_norm
        for k in (
            "has a lift",
            "have a lift",
            "lift",
            "elevator",
            "wheelchair",
            "how many exit",
            "how many gate",
            "kitne exit",
            "kitne gate",
            "kiti exit",
            "which exit",
            "which gate",
            "how many station",
            "kitne station",
            "crowd",
            "busy",
            "rush",
            "interchange",
            "change line",
            "which platform",
            "platforms at",
            "लिफ्ट",
            "कितने एग्जिट",
            "किती एक्झिट",
            "भीड़",
            "गर्दी",
            "इंटरचेंज",
        )
    )


def resolve_assistant_doubt(data: dict[str, Any], payload: dict[str, Any]) -> dict[str, Any]:
    """Resolve any user commute doubt (and attach route recommendation if applicable)."""
    stations = data.get("stations", [])
    time_bands = data.get("time_bands", [])
    message = (payload.get("message") or payload.get("query") or "").strip()
    if not message:
        raise ValueError("Message must not be empty.")

    lang = (payload.get("language") or "en").lower()
    if lang not in ("en", "hi", "mr"):
        lang = "en"

    ist_info = _current_ist_time_info()
    msg_norm = _normalize(message)
    asks_realtime = any(
        k in msg_norm
        for k in ("now", "right now", "currently", "today", "abhi", "aaj", "अभी", "आज", "सध्या")
    )

    time_band = payload.get("time_band")
    if asks_realtime or not time_band or (time_bands and time_band not in time_bands):
        time_band = ist_info["time_band"]

    dest_station_ref = payload.get("destination_station") or payload.get("station")
    source_station_ref = payload.get("source_station")
    station_obj = _find_station(stations, dest_station_ref)

    # Check if message mentions any station explicitly (overrides context station for Q&A)
    mentioned_station = _match_station_in_message(stations, msg_norm)
    if mentioned_station is not None:
        station_obj = mentioned_station

    # Try computing a route recommendation only when message is not a general station-info question
    route_result = None
    if not _is_station_info_question(msg_norm):
        try:
            route_payload = {
                "query": message,
                "language": lang,
                "source_station": source_station_ref,
                "destination_station": station_obj["id"] if station_obj else dest_station_ref,
                "time_band": time_band,
                "disruptions": payload.get("disruptions") or {},
            }
            route_result = build_recommendation(data, route_payload)
        except (LookupError, ValueError):
            route_result = None

    active_route = payload.get("active_route") if isinstance(payload.get("active_route"), dict) else None
    if route_result is None and active_route is not None:
        # Use active planned route if user is asking about their planned route
        pass

    context = {
        "current_ist_time": ist_info["time_str"],
        "real_time_band": ist_info["time_band"],
        "source_station": source_station_ref,
        "destination_station": _station_label(station_obj) if station_obj else dest_station_ref,
        "destination_station_details": station_obj,
        "time_band": time_band,
        "disruptions": payload.get("disruptions") or {},
        "computed_route": route_result,
        "active_planned_route": active_route,
    }
    history = payload.get("history") if isinstance(payload.get("history"), list) else []

    gemini_reply = answer_commute_doubt(message, data, context, lang, history=history)
    if gemini_reply:
        return {
            "reply": gemini_reply,
            "language": lang,
            "source": "gemini",
            "route": route_result or active_route,
        }

    if active_route is not None:
        data = {**data, "_active_route": active_route}

    fallback_reply = _fallback_doubt_answer(
        message=message,
        data=data,
        station_obj=station_obj,
        time_band=time_band,
        lang=lang,
        route_result=route_result,
        ist_info=ist_info,
    )
    return {
        "reply": fallback_reply,
        "language": lang,
        "source": "fallback",
        "route": route_result or active_route,
    }
