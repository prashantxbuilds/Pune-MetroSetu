"""Unit tests for MetroSetu API endpoints, recommender, and Gemini/fallback integration."""

import json
from unittest.mock import patch
from django.test import Client, SimpleTestCase, override_settings


class MetroSetuApiTests(SimpleTestCase):
    def setUp(self):
        self.client = Client()

    def test_get_stations(self):
        resp = self.client.get("/api/stations")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["line"], "Pune Metro (Lines 1, 2 & 3)")
        self.assertEqual(len(data["stations"]), 46)
        self.assertEqual(data["stations"][0]["name"], "Shivajinagar")

    def test_root_index_returns_200(self):
        resp = self.client.get("/")
        self.assertEqual(resp.status_code, 200)

    @override_settings(GEMINI_API_KEY="")
    def test_recommend_fallback_without_api_key(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "query": "COEP towards Swargate",
                        "language": "en",
                        "station": "st1",
                        "time_band": "morning_peak",
                        "disruptions": {"auto_unavailable": False, "closed_exits": []},
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "fallback")
        self.assertIsNone(body["extracted"])
        for key in (
            "platform",
            "exit",
            "crowd_advisory",
            "options",
            "top_pick",
            "buffer",
            "alternate",
            "explanation",
            "source",
        ):
            self.assertIn(key, body)

        self.assertEqual(body["platform"]["id"], "p2")
        self.assertEqual(body["platform"]["towards"], "Swargate")
        self.assertEqual(body["exit"]["id"], "2")
        self.assertTrue(body["exit"]["is_best_exit"])
        self.assertIsNone(body["alternate"])
        breakdown = body["buffer"]["breakdown"]
        self.assertEqual(
            body["buffer"]["transfer_buffer_min"],
            breakdown["exit_walk_min"]
            + breakdown["crowd_delay_min"]
            + breakdown["transport_wait_min"]
            + breakdown["transfer_time_min"],
        )

    @override_settings(GEMINI_API_KEY="")
    def test_recommend_hindi_alias_and_default_platform(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "query": "अस्पताल जाना है",
                        "language": "hi",
                        "station": "Shivajinagar",
                        "time_band": "midday",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "fallback")
        self.assertEqual(body["platform"]["id"], "p1")
        self.assertEqual(body["exit"]["id"], "1")
        self.assertEqual(body["crowd_advisory"]["delay_min"], 0)
        self.assertIn("Shivajinagar", body["explanation"])

    @override_settings(GEMINI_API_KEY="")
    def test_recommend_closed_exit_uses_alternate(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "query": "COEP",
                        "language": "mr",
                        "station": "st1",
                        "time_band": "evening_peak",
                        "disruptions": {"auto_unavailable": False, "closed_exits": ["2"]},
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "fallback")
        self.assertNotEqual(body["exit"]["id"], "2")
        self.assertFalse(body["exit"]["is_best_exit"])
        self.assertIsNotNone(body["alternate"])
        self.assertEqual(body["alternate"]["exit"]["id"], body["exit"]["id"])
        self.assertTrue(len(body["alternate"]["reason"]) > 0)

    @override_settings(GEMINI_API_KEY="")
    def test_recommend_auto_unavailable_returns_alternate(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "query": "Sinhagad Road Office Park",
                        "language": "en",
                        "station": "st3",
                        "time_band": "morning_peak",
                        "disruptions": {"auto_unavailable": True, "closed_exits": []},
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["exit"]["id"], "2")
        self.assertEqual(body["top_pick"]["mode"], "feeder_bus")
        self.assertTrue(all(opt["mode"] != "auto_rickshaw" for opt in body["options"]))
        self.assertIsNotNone(body["alternate"])
        self.assertNotEqual(body["alternate"]["transport"]["mode"], "auto_rickshaw")

    def test_recommend_with_gemini_success(self):
        mock_extracted = {
            "station": "Civil Court",
            "destination": "District Court",
            "preferences": {"direction": "Swargate", "preferred_mode": None, "lift_needed": True},
        }
        mock_explanation = (
            "Use Platform p2 towards Swargate and exit via Exit A - District Court Side. "
            "Walking takes 6 min for free, with a 15 min total buffer."
        )
        with (
            patch("commute.recommender.extract_query_intent", return_value=mock_extracted),
            patch("commute.recommender.generate_friendly_explanation", return_value=mock_explanation),
        ):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps({"query": "court towards Swargate", "language": "en"}),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "gemini")
        self.assertEqual(body["station"]["name"], "Civil Court")
        self.assertEqual(body["destination"]["name"], "District Court")
        self.assertEqual(body["platform"]["id"], "p2")
        self.assertEqual(body["explanation"], mock_explanation)
        self.assertEqual(body["extracted"], mock_extracted)

    def test_recommend_gemini_failure_falls_back_cleanly(self):
        with (
            patch("commute.recommender.extract_query_intent", return_value=None),
            patch("commute.recommender.generate_friendly_explanation", return_value=None),
        ):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps({"query": "COEP", "station": "st1", "language": "en"}),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "fallback")
        self.assertEqual(body["destination"]["name"], "College of Engineering")

    def test_unknown_query_returns_404(self):
        with (
            patch("commute.recommender.extract_query_intent", return_value=None),
            patch("commute.recommender.generate_friendly_explanation", return_value=None),
        ):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps({"query": "nonexistent place xyz", "station": "st1"}),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 404)

    @override_settings(GEMINI_API_KEY="")
    def test_source_and_destination_station_infers_platform(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "source_station": "st1",
                        "destination_station": "st2",
                        "query": "District Court",
                        "language": "en",
                        "time_band": "midday",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source_station"]["id"], "st1")
        self.assertEqual(body["station"]["id"], "st2")
        self.assertEqual(body["stops_count"], 1)
        self.assertEqual(body["platform"]["id"], "p2")

    @override_settings(GEMINI_API_KEY="")
    def test_map_place_pin_falls_back_to_best_exit(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "source_station": "st3",
                        "destination_station": "st1",
                        "query": "FC Road, Pune",
                        "map_place": {"name": "FC Road, Pune", "lat": 18.5284, "lng": 73.8415},
                        "language": "en",
                        "time_band": "midday",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["platform"]["id"], "p1")
        self.assertEqual(body["destination"]["name"], "FC Road, Pune")
        self.assertEqual(body["destination"]["id"], "map_pin")
        self.assertTrue(len(body["options"]) > 0)

    @override_settings(GEMINI_API_KEY="")
    def test_resolve_place_keyword_fallback(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/resolve-place",
                data=json.dumps({"query": "hospital ke paas", "station": "st1", "language": "hi"}),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "fallback")
        self.assertTrue(len(body["suggestions"]) >= 1)
        self.assertEqual(body["suggestions"][0]["matched_destination"], "City Hospital")

    def test_resolve_place_with_gemini_suggestions(self):
        mock_ai = [
            {
                "label": "JM Road near COEP",
                "osm_query": "JM Road Shivajinagar Pune",
                "matched_station": "Shivajinagar",
                "matched_destination": None,
                "reason": "Popular road near Shivajinagar metro",
            }
        ]
        with patch("commute.assistant.resolve_place_suggestions", return_value=mock_ai):
            resp = self.client.post(
                "/api/resolve-place",
                data=json.dumps({"query": "JM Road", "station": "st1", "language": "en"}),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "gemini")
        self.assertEqual(body["suggestions"][0]["label"], "JM Road near COEP")

    @override_settings(GEMINI_API_KEY="")
    def test_assistant_lift_doubt_fallback(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/assistant",
                data=json.dumps(
                    {
                        "message": "Which exit at Shivajinagar has a lift?",
                        "destination_station": "st1",
                        "language": "en",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "fallback")
        self.assertIn("Gate 2 - Police Chowky / COEP Road", body["reply"])

    def test_assistant_with_gemini_and_route(self):
        with (
            patch(
                "commute.assistant.answer_commute_doubt",
                return_value="Take Platform p2 towards Swargate and exit via Exit B - College Road for COEP.",
            ),
            patch("commute.recommender.extract_query_intent", return_value=None),
            patch("commute.recommender.generate_friendly_explanation", return_value=None),
        ):
            resp = self.client.post(
                "/api/assistant",
                data=json.dumps(
                    {
                        "message": "How do I reach COEP?",
                        "destination_station": "st1",
                        "language": "en",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["source"], "gemini")
        self.assertIsNotNone(body["route"])
        self.assertEqual(body["route"]["destination"]["name"], "College of Engineering")

    @override_settings(GEMINI_API_KEY="")
    def test_shivajinagar_railway_station_selects_gate_1(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "source_station": "st2",
                        "destination_station": "st1",
                        "query": "Shivajinagar Railway Station",
                        "map_place": {
                            "name": "Shivajinagar Railway Station",
                            "lat": 18.5326,
                            "lng": 73.8514,
                        },
                        "language": "en",
                        "time_band": "midday",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["exit"]["id"], "1")
        self.assertTrue(body["exit"]["is_best_exit"])
        self.assertEqual(body["destination"]["name"], "Shivajinagar Railway Station")

    @override_settings(GEMINI_API_KEY="")
    def test_map_pin_matches_exit_keywords_instead_of_transport_score(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            for query, expected_exit in (
                ("Shivajinagar Bus Stand", "1"),
                ("Police Chowky", "2"),
                ("Wakdewadi", "3"),
            ):
                resp = self.client.post(
                    "/api/recommend",
                    data=json.dumps(
                        {
                            "destination_station": "st1",
                            "query": query,
                            "map_place": {"name": query, "lat": None, "lng": None},
                            "language": "en",
                            "time_band": "midday",
                        }
                    ),
                    content_type="application/json",
                )
                self.assertEqual(resp.status_code, 200)
                self.assertEqual(resp.json()["exit"]["id"], expected_exit, f"Failed for {query}")

    @override_settings(GEMINI_API_KEY="")
    def test_map_pin_selects_nearest_exit_by_coords(self):
        from commute.recommender import build_recommendation

        sample_data = {
            "time_bands": ["midday"],
            "stations": [
                {
                    "id": "tx1",
                    "name": "Test Station",
                    "platforms": [{"id": "p1", "towards": "North"}],
                    "exits": [
                        {
                            "id": "1",
                            "name": "Gate 1 - East",
                            "has_lift": False,
                            "walk_min": {"p1": 4},
                            "coords": {"lat": 18.5326, "lng": 73.8510},
                        },
                        {
                            "id": "3",
                            "name": "Gate 3 - West",
                            "has_lift": False,
                            "walk_min": {"p1": 2},
                            "coords": {"lat": 18.5320, "lng": 73.8450},
                        },
                    ],
                    "destinations": [],
                    "transport": [
                        {
                            "exit": "1",
                            "mode": "auto_rickshaw",
                            "cost_inr": 50,
                            "time_min": 10,
                            "wait_min": 5,
                            "availability": "low",
                        },
                        {
                            "exit": "3",
                            "mode": "auto_rickshaw",
                            "cost_inr": 15,
                            "time_min": 2,
                            "wait_min": 1,
                            "availability": "high",
                        },
                    ],
                    "crowd": {},
                    "disruptions": {"auto_unavailable": False, "closed_exits": []},
                }
            ],
        }
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            result = build_recommendation(
                sample_data,
                {
                    "query": "Nearby Landmark",
                    "destination_station": "tx1",
                    "map_place": {"name": "Nearby Landmark", "lat": 18.5327, "lng": 73.8512},
                    "time_band": "midday",
                },
            )
        # Gate 1 is ~23 m away while Gate 3 is ~650 m away (even though Gate 3 has better transport score)
        self.assertEqual(result["exit"]["id"], "1")
        self.assertIsNotNone(result["destination"]["distance_km"])
        self.assertLess(result["destination"]["distance_km"], 0.1)

        # If Gate 1 is closed, should pick Gate 3 (open exit)
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            result_closed = build_recommendation(
                sample_data,
                {
                    "query": "Nearby Landmark",
                    "destination_station": "tx1",
                    "map_place": {"name": "Nearby Landmark", "lat": 18.5327, "lng": 73.8512},
                    "time_band": "midday",
                    "disruptions": {"closed_exits": ["1"]},
                },
            )
        self.assertEqual(result_closed["exit"]["id"], "3")

    @override_settings(GEMINI_API_KEY="")
    def test_shivajinagar_railway_station_without_station_selected(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "query": "Shivajinagar Railway Station",
                        "language": "en",
                        "time_band": "midday",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["station"]["id"], "st1")
        self.assertEqual(body["exit"]["id"], "1")

    @override_settings(GEMINI_API_KEY="")
    def test_resolve_place_finds_shivajinagar_railway_station(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            resp = self.client.post(
                "/api/resolve-place",
                data=json.dumps(
                    {
                        "query": "Shivajinagar Railway Station",
                        "station": "st1",
                        "language": "en",
                    }
                ),
                content_type="application/json",
            )
        self.assertEqual(resp.status_code, 200)
        body = resp.json()
        self.assertEqual(body["suggestions"][0]["matched_destination"], "Shivajinagar Railway Station")
        self.assertIn("Exit 1", body["suggestions"][0]["reason"])

    @override_settings(GEMINI_API_KEY="")
    def test_all_46_stations_exits_destinations_and_transport_consistent(self):
        import re
        from commute.assistant import resolve_assistant_doubt
        from commute.data_loader import load_transit_data
        from commute.recommender import build_recommendation

        data = load_transit_data()
        stations = data["stations"]
        self.assertEqual(len(stations), 46)

        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            for st in stations:
                sid = st["id"]
                sname = st["name"]
                exits = st.get("exits", [])
                exit_ids = {str(e["id"]) for e in exits}
                plat_ids = {p["id"] for p in st.get("platforms", [])}
                t_exits = {str(t["exit"]) for t in st.get("transport", [])}

                # Every exit has walk_min for every platform and transport options
                for ex in exits:
                    self.assertTrue(
                        plat_ids.issubset(set(ex.get("walk_min", {}).keys())),
                        f"Missing walk_min at {sid} ({sname}) exit {ex['id']}",
                    )
                self.assertTrue(
                    exit_ids.issubset(t_exits),
                    f"Missing transport options at {sid} ({sname}) exits {exit_ids - t_exits}",
                )

                # Every destination matches its own station and best_exit (scoped and unscoped)
                for dest in st.get("destinations", []):
                    be = str(dest["best_exit"])
                    self.assertIn(be, exit_ids, f"Invalid best_exit at {sid}: {dest['name']} -> {be}")
                    res_scoped = build_recommendation(
                        data,
                        {"query": dest["name"], "destination_station": sid, "time_band": "midday"},
                    )
                    self.assertEqual(
                        res_scoped["exit"]["id"],
                        be,
                        f"Scoped mismatch at {sid} ({sname}) for {dest['name']}",
                    )
                    res_unscoped = build_recommendation(
                        data,
                        {"query": dest["name"], "time_band": "midday"},
                    )
                    self.assertEqual(
                        (res_unscoped["station"]["id"], res_unscoped["exit"]["id"]),
                        (sid, be),
                        f"Unscoped mismatch for {dest['name']}",
                    )

                # Every exit's landmark segment resolves to that exact exit
                for ex in exits:
                    stripped = re.sub(r"^\s*(?:gate|exit)\s*\w+\s*[-:–]?\s*", "", ex["name"], flags=re.I)
                    for seg in (s.strip() for s in re.split(r"[/,|]", stripped) if s.strip()):
                        if seg.lower() in ("east", "west", "north", "south", "main road", "foot-over-bridge side"):
                            continue
                        res_seg = build_recommendation(
                            data,
                            {
                                "query": seg,
                                "destination_station": sid,
                                "time_band": "midday",
                                "map_place": {"name": seg, "lat": 18.52, "lng": 73.85},
                            },
                        )
                        self.assertEqual(
                            res_seg["exit"]["id"],
                            str(ex["id"]),
                            f"Exit segment mismatch at {sid} ({sname}) for '{seg}': got {res_seg['exit']['id']} expected {ex['id']}",
                        )

                # Assistant lift & exit-count questions are not hijacked by station-name destination aliases
                for q in (
                    f"Which exit at {sname} has a lift?",
                    f"How many exits does {sname} have?",
                ):
                    ans = resolve_assistant_doubt(
                        data, {"message": q, "destination_station": sid, "language": "en"}
                    )
                    self.assertIsNone(ans["route"], f"False route hijack at {sid} ({sname}) for '{q}'")

    @override_settings(GEMINI_API_KEY="")
    def test_generic_road_query_does_not_match_unrelated_destination(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            for sid, query in (
                ("st15", "Anand Nagar Link Road"),
                ("st19", "Prabhat Road Side"),
                ("st20", "JM Road South"),
                ("st3", "MSRTC & PMPML Terminal (South)"),
            ):
                resp = self.client.post(
                    "/api/recommend",
                    data=json.dumps(
                        {
                            "destination_station": sid,
                            "query": query,
                            "map_place": {"name": query, "lat": 18.52, "lng": 73.85},
                            "language": "en",
                            "time_band": "midday",
                        }
                    ),
                    content_type="application/json",
                )
                self.assertEqual(resp.status_code, 200)
                body = resp.json()
                expected = {
                    "st15": "3",
                    "st19": "3",
                    "st20": "3",
                    "st3": "2",
                }[sid]
                self.assertEqual(body["exit"]["id"], expected, f"Failed for {sid}: {query}")

    @override_settings(GEMINI_API_KEY="")
    def test_all_exits_have_distinct_mode_specific_travel_times(self):
        from commute.data_loader import load_transit_data

        data = load_transit_data()
        for st in data["stations"]:
            by_exit = {}
            for t in st.get("transport", []):
                by_exit.setdefault(str(t["exit"]), {})[t["mode"]] = t
            for eid, modes in by_exit.items():
                w = modes.get("walk")
                a = modes.get("auto_rickshaw")
                b = modes.get("feeder_bus")
                if w:
                    self.assertEqual(w["wait_min"], 0, f"{st['id']} exit {eid} walk wait_min must be 0")
                if w and a:
                    self.assertGreater(
                        w["time_min"], a["time_min"], f"{st['id']} exit {eid} walk must be slower than auto"
                    )
                    self.assertNotEqual(
                        w["time_min"] + w["wait_min"],
                        a["time_min"] + a["wait_min"],
                        f"{st['id']} exit {eid} walk total equals auto total",
                    )
                if w and b:
                    self.assertGreater(
                        w["time_min"], b["time_min"], f"{st['id']} exit {eid} walk must be slower than bus"
                    )
                    self.assertNotEqual(
                        w["time_min"] + w["wait_min"],
                        b["time_min"] + b["wait_min"],
                        f"{st['id']} exit {eid} walk total equals bus total",
                    )
                if a and b:
                    self.assertLess(
                        a["time_min"], b["time_min"], f"{st['id']} exit {eid} auto must be faster than bus"
                    )

    @override_settings(GEMINI_API_KEY="")
    def test_dynamic_distance_based_mode_times(self):
        with patch.dict("os.environ", {"GEMINI_API_KEY": ""}, clear=False):
            # City Hospital at st1 is 2.0 km
            resp = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {"query": "City Hospital", "destination_station": "st1", "time_band": "midday"}
                ),
                content_type="application/json",
            )
            self.assertEqual(resp.status_code, 200)
            by_mode = {o["mode"]: o for o in resp.json()["options"]}
            self.assertEqual(by_mode["auto_rickshaw"]["time_min"], 7)
            self.assertEqual(by_mode["feeder_bus"]["time_min"], 11)
            self.assertEqual(by_mode["walk"]["time_min"], 25)
            self.assertEqual(by_mode["walk"]["wait_min"], 0)

            # Shivajinagar Railway Station is 0.25 km (short walk beats waiting for auto/bus)
            resp_short = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "query": "Shivajinagar Railway Station",
                        "destination_station": "st1",
                        "time_band": "midday",
                    }
                ),
                content_type="application/json",
            )
            self.assertEqual(resp_short.status_code, 200)
            by_mode_s = {o["mode"]: o for o in resp_short.json()["options"]}
            self.assertEqual(by_mode_s["walk"]["time_min"], 3)
            self.assertEqual(by_mode_s["walk"]["wait_min"], 0)
            self.assertEqual(by_mode_s["auto_rickshaw"]["time_min"], 2)
            self.assertLess(
                by_mode_s["walk"]["time_min"],
                by_mode_s["auto_rickshaw"]["time_min"] + by_mode_s["auto_rickshaw"]["wait_min"],
            )

            # Uncataloged map pin with explicit last_mile_km computes mode-specific times
            resp_pin = self.client.post(
                "/api/recommend",
                data=json.dumps(
                    {
                        "query": "Custom Place",
                        "destination_station": "st1",
                        "map_place": {"name": "Custom Place", "lat": 18.54, "lng": 73.85},
                        "last_mile_km": 1.5,
                        "time_band": "midday",
                    }
                ),
                content_type="application/json",
            )
            self.assertEqual(resp_pin.status_code, 200)
            by_mode_p = {o["mode"]: o for o in resp_pin.json()["options"]}
            self.assertEqual(by_mode_p["auto_rickshaw"]["time_min"], 6)
            self.assertEqual(by_mode_p["feeder_bus"]["time_min"], 9)
            self.assertEqual(by_mode_p["walk"]["time_min"], 19)
