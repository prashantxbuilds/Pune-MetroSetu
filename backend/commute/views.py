"""HTTP views for MetroSetu API endpoints."""

import json
from django.http import JsonResponse
from django.views.decorators.csrf import csrf_exempt
from django.views.decorators.http import require_GET, require_POST

from .assistant import resolve_assistant_doubt, resolve_places
from .data_loader import load_transit_data
from .recommender import build_recommendation
from .security import rate_limit, sanitize_payload

MAX_BODY_BYTES = 16 * 1024  # 16 KB max JSON payload


@require_GET
@rate_limit(max_requests=60, window_seconds=60)
def stations_view(request):
    """GET /api/stations: return stations and their destinations from transit.json."""
    data = load_transit_data()
    stations = [
        {
            "id": st.get("id"),
            "name": st.get("name"),
            "display_name": st.get("display_name"),
            "lines": st.get("lines", []),
            "platforms": st.get("platforms", []),
            "exits": st.get("exits", []),
            "destinations": st.get("destinations", []),
            "transport": st.get("transport", []),
            "crowd": st.get("crowd", {}),
            "disruptions": st.get("disruptions", {}),
        }
        for st in data.get("stations", [])
    ]
    return JsonResponse(
        {
            "line": data.get("line"),
            "time_bands": data.get("time_bands", []),
            "stations": stations,
        },
        json_dumps_params={"ensure_ascii": False},
    )


def _parse_json_body(request):
    if len(request.body or b"") > MAX_BODY_BYTES:
        return None, JsonResponse({"error": "Request payload is too large."}, status=413)
    try:
        payload = json.loads(request.body.decode("utf-8") or "{}")
    except (UnicodeDecodeError, json.JSONDecodeError):
        return None, JsonResponse({"error": "Invalid JSON body."}, status=400)
    if not isinstance(payload, dict):
        return None, JsonResponse({"error": "Request body must be a JSON object."}, status=400)
    return sanitize_payload(payload), None


@csrf_exempt
@require_POST
@rate_limit(max_requests=30, window_seconds=60)
def recommend_view(request):
    """POST /api/recommend: compute platform, exit, crowd advisory, transport, buffer, and explanation."""
    payload, err = _parse_json_body(request)
    if err is not None:
        return err

    data = load_transit_data()
    try:
        result = build_recommendation(data, payload)
    except LookupError:
        return JsonResponse({"error": "Matching route not found."}, status=404)
    except ValueError:
        return JsonResponse({"error": "Invalid route request."}, status=400)

    return JsonResponse(result, json_dumps_params={"ensure_ascii": False})


@csrf_exempt
@require_POST
@rate_limit(max_requests=30, window_seconds=60)
def resolve_place_view(request):
    """POST /api/resolve-place: identify nearby/keyword places for OpenStreetMap picking."""
    payload, err = _parse_json_body(request)
    if err is not None:
        return err

    data = load_transit_data()
    try:
        result = resolve_places(data, payload)
    except LookupError:
        return JsonResponse({"error": "Station not found."}, status=404)
    except ValueError:
        return JsonResponse({"error": "Invalid place query."}, status=400)

    return JsonResponse(result, json_dumps_params={"ensure_ascii": False})


@csrf_exempt
@require_POST
@rate_limit(max_requests=30, window_seconds=60)
def assistant_view(request):
    """POST /api/assistant: resolve commuter doubts in EN/HI/MR."""
    payload, err = _parse_json_body(request)
    if err is not None:
        return err

    data = load_transit_data()
    try:
        result = resolve_assistant_doubt(data, payload)
    except ValueError:
        return JsonResponse({"error": "Invalid assistant request."}, status=400)

    return JsonResponse(result, json_dumps_params={"ensure_ascii": False})
