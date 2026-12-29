import { useCallback, useEffect, useRef, useState } from "react";
import L from "leaflet";
import { AlertCircle, Clock, Crosshair, LocateFixed, MapPin, Navigation, Search } from "lucide-react";
import { geocodeOsmPlace, reverseGeocodeOsmPlace } from "../api";
import { formatModeName } from "../i18n";
import { estimateLastMileMinutes, haversineKm } from "../utils/travelTime";
import { useLiveLocation } from "../hooks/useLiveLocation";
import { useNavigation } from "../hooks/useNavigation";
import { NavigationBanner } from "./NavigationBanner";
import { NavigationBottomBar } from "./NavigationBottomBar";

const DEFAULT_CENTER = [18.5204, 73.8567];

// Accurate coordinates for Pune Metro stations (Lines 1, 2 & 3)
const PUNE_STATION_COORDS = {
  // Line 1 (Purple Line)
  "pcmc": [18.6298, 73.7997],
  "sant tukaram nagar": [18.6186, 73.8087],
  "nashik phata": [18.6066, 73.8168],
  "kasarwadi": [18.5983, 73.8211],
  "dapodi": [18.5835, 73.8313],
  "bopodi": [18.5715, 73.8357],
  "khadki": [18.5621, 73.8414],
  "shivaji nagar": [18.5314, 73.8485],
  "shivajinagar": [18.5314, 73.8485],
  "district court, pune": [18.5284, 73.8543],
  "civil court": [18.5284, 73.8543],
  "kasba peth": [18.5206, 73.8588],
  "mahatma phule mandai": [18.5136, 73.8576],
  "swargate": [18.5018, 73.8636],

  // Line 2 (Aqua Line)
  "vanaz": [18.5089, 73.8056],
  "anand nagar": [18.5106, 73.8148],
  "paud phata": [18.5112, 73.8226],
  "s.n.d.t. college": [18.5116, 73.8295],
  "garware college": [18.5131, 73.8364],
  "deccan gymkhana": [18.5158, 73.8415],
  "chhatrapati sambhaji udyan": [18.5186, 73.8468],
  "pmc": [18.5228, 73.8535],
  "r.t.o., pune": [18.5295, 73.8645],
  "pune railway station": [18.5289, 73.8744],
  "ruby hall clinic": [18.5336, 73.8789],
  "bund garden": [18.5396, 73.8841],
  "yerawada": [18.5498, 73.8975],
  "kalyani nagar": [18.5484, 73.9045],
  "ramwadi": [18.5546, 73.9182],

  // Line 3 (Pink Line)
  "maan": [18.5875, 73.7115],
  "maan - midc circle phase ii": [18.5902, 73.7185],
  "maan bus depot": [18.5924, 73.7248],
  "hinjawadi phase-ii circle-ii": [18.5941, 73.7302],
  "hinjawadi phase-ii circle-i": [18.5936, 73.7351],
  "padmabhushan chowk": [18.5922, 73.7385],
  "shree shiv chhatrapati shivaji maharaj chowk hinjawadi": [18.5914, 73.7442],
  "hinjawadi phase 1": [18.5913, 73.7505],
  "wakad chowk": [18.5987, 73.7618],
  "shree shiv chhatrapati sports complex mahalunge": [18.5736, 73.7642],
  "mitcon balewadi": [18.5705, 73.7705],
  "r k laxman museum balewadi": [18.5678, 73.7758],
  "balewadi highstreet": [18.5662, 73.7815],
  "balewadi phata": [18.5645, 73.7885],
  "aundh": [18.5592, 73.8075],
  "sakalnagar": [18.5548, 73.8165],
  "savitribai phule pune university": [18.5522, 73.8255],
  "agriculture college": [18.5385, 73.8435],
  "district court pune line 3": [18.5284, 73.8543],
};

function getKnownStationCoords(name) {
  if (!name) return null;
  const hit = PUNE_STATION_COORDS[name.trim().toLowerCase()];
  return hit ? { lat: hit[0], lng: hit[1] } : null;
}

function escapeHtml(str) {
  return String(str)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function createSvgPin(colorHex, labelText = "") {
  const safeLabel = labelText
    ? `<span style="margin-top:2px;background:#0f172a;color:#fff;font-size:10px;font-weight:700;padding:1px 6px;border-radius:999px;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,0.25);">${escapeHtml(labelText)}</span>`
    : "";
  return L.divIcon({
    className: "metrosetu-pin",
    html: `<div style="display:flex;flex-direction:column;align-items:center;transform:translate(-50%,-90%);">
      <svg width="28" height="34" viewBox="0 0 28 34" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M14 0C6.27 0 0 6.27 0 14C0 24.5 14 34 14 34C14 34 28 24.5 28 14C28 6.27 21.73 0 14 0Z" fill="${colorHex}"/>
        <circle cx="14" cy="13.5" r="5.5" fill="white"/>
      </svg>
      ${safeLabel}
    </div>`,
    iconSize: [28, 34],
    iconAnchor: [0, 0],
  });
}

function createUserLocationIcon(heading) {
  const hasHeading = typeof heading === "number" && !Number.isNaN(heading);
  const arrowHtml = hasHeading
    ? `<div style="position:absolute;top:-7px;left:50%;transform:translateX(-50%);width:0;height:0;border-left:5px solid transparent;border-right:5px solid transparent;border-bottom:8px solid #1d4ed8;"></div>`
    : "";
  const rotateStyle = hasHeading ? `transform:rotate(${heading}deg);` : "";
  return L.divIcon({
    className: "metrosetu-user-dot",
    html: `<div style="position:relative;width:22px;height:22px;display:flex;align-items:center;justify-content:center;${rotateStyle}">
      ${arrowHtml}
      <div style="width:16px;height:16px;border-radius:9999px;background:#2563eb;border:3px solid #ffffff;box-shadow:0 2px 6px rgba(37,99,235,0.55);"></div>
    </div>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

export function MapPicker({
  sourceStation,
  destinationStation,
  selectedPlace,
  selectedMode = "auto_rickshaw",
  onLastMileDistanceChange,
  onSelectPlace,
  t,
}) {
  const activeMode = selectedMode || "auto_rickshaw";
  const activeModeRef = useRef(activeMode);
  activeModeRef.current = activeMode;
  const onLastMileDistanceChangeRef = useRef(onLastMileDistanceChange);
  onLastMileDistanceChangeRef.current = onLastMileDistanceChange;
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const stationLayerRef = useRef(null);
  const selectedLayerRef = useRef(null);
  const navRouteLayerRef = useRef(null);
  const userLayerRef = useRef(null);
  const userMarkerRef = useRef(null);
  const userCircleRef = useRef(null);
  const onSelectPlaceRef = useRef(onSelectPlace);
  onSelectPlaceRef.current = onSelectPlace;

  const [mapSearch, setMapSearch] = useState("");
  const [searchingMap, setSearchingMap] = useState(false);
  const [mapError, setMapError] = useState("");
  const [routeMetrics, setRouteMetrics] = useState(null);
  const [navMode, setNavMode] = useState(false);
  const [followMe, setFollowMe] = useState(true);

  const {
    location,
    isRequesting,
    error: gpsError,
    clearError,
    startTracking,
    stopTracking,
  } = useLiveLocation();

  const handleEndNavigation = useCallback(() => {
    setNavMode(false);
    setFollowMe(true);
    stopTracking();
    if (userLayerRef.current) userLayerRef.current.clearLayers();
    if (navRouteLayerRef.current) navRouteLayerRef.current.clearLayers();
    userMarkerRef.current = null;
    userCircleRef.current = null;
  }, [stopTracking]);

  const handleRerouteFromPosition = useCallback((currLoc) => {
    setRouteMetrics((prev) => {
      if (!prev || !prev.points || prev.points.length < 2) return prev;
      const dst = prev.points[prev.points.length - 1];
      const distKm = haversineKm(currLoc.lat, currLoc.lng, dst[0], dst[1]);
      if (prev.hasDestPlace) {
        const lmMin = estimateLastMileMinutes(activeModeRef.current, distKm);
        return {
          ...prev,
          lastMilePoints: [[currLoc.lat, currLoc.lng], dst],
          lastMileKmNum: distKm,
          lastMileKm: distKm.toFixed(1),
          lastMileMin: lmMin,
        };
      }
      const estMinutes = Math.max(2, Math.round((distKm / 30) * 60 + 1));
      return {
        ...prev,
        points: [[currLoc.lat, currLoc.lng], dst],
        distanceKm: distKm.toFixed(1),
        minutes: estMinutes,
      };
    });
  }, []);

  const navRouteData =
    routeMetrics?.hasDestPlace && routeMetrics?.lastMilePoints?.length >= 2
      ? {
          from: routeMetrics.toStationName,
          to: routeMetrics.to,
          points: routeMetrics.lastMilePoints,
          distanceKm: routeMetrics.lastMileKm,
          minutes: routeMetrics.lastMileMin,
        }
      : routeMetrics;

  const nav = useNavigation({
    routeData: navRouteData,
    location,
    isActive: navMode,
    onArrive: handleEndNavigation,
    onReroute: handleRerouteFromPosition,
  });

  const handleStartNavigation = async () => {
    if (!routeMetrics) return;
    clearError();
    const ok = await startTracking();
    if (ok) {
      setFollowMe(true);
      setNavMode(true);
    }
  };

  // Initialize Leaflet OpenStreetMap once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: DEFAULT_CENTER,
      zoom: 13,
      zoomControl: true,
    });

    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(map);

    stationLayerRef.current = L.layerGroup().addTo(map);
    selectedLayerRef.current = L.layerGroup().addTo(map);
    navRouteLayerRef.current = L.layerGroup().addTo(map);
    userLayerRef.current = L.layerGroup().addTo(map);

    map.on("dragstart", () => {
      setFollowMe(false);
    });

    map.on("click", async (e) => {
      const { lat, lng } = e.latlng;
      const fallbackLabel = `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
      onSelectPlaceRef.current({
        name: fallbackLabel,
        lat,
        lng,
        resolving: true,
      });
      const resolved = await reverseGeocodeOsmPlace(lat, lng);
      onSelectPlaceRef.current({
        name: resolved || fallbackLabel,
        lat,
        lng,
        resolving: false,
      });
    });

    mapRef.current = map;

    const ro = new ResizeObserver(() => {
      map.invalidateSize();
    });
    ro.observe(containerRef.current);

    return () => {
      ro.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Pin BOTH From and To metro stations on OpenStreetMap + compute distance & minutes
  useEffect(() => {
    const map = mapRef.current;
    const layer = stationLayerRef.current;
    if (!map || !layer || !destinationStation) return;

    let cancelled = false;
    layer.clearLayers();
    setRouteMetrics(null);

    const srcName = sourceStation?.display_name || sourceStation?.name || "";
    const dstName = destinationStation?.display_name || destinationStation?.name || "";

    (async () => {
      const [srcGeo, dstGeo] = await Promise.all([
        srcName
          ? Promise.resolve(getKnownStationCoords(srcName)).then(
              (known) =>
                known ||
                geocodeOsmPlace(`${srcName} Metro Station Pune`).then(
                  (g) => g || geocodeOsmPlace(`${srcName} Pune`)
                )
            )
          : Promise.resolve(null),
        dstName
          ? Promise.resolve(getKnownStationCoords(dstName)).then(
              (known) =>
                known ||
                geocodeOsmPlace(`${dstName} Metro Station Pune`).then(
                  (g) => g || geocodeOsmPlace(`${dstName} Pune`)
                )
            )
          : Promise.resolve(null),
      ]);

      if (cancelled) return;

      const points = [];

      if (srcGeo && (!dstGeo || srcName !== dstName)) {
        L.marker([srcGeo.lat, srcGeo.lng], {
          icon: createSvgPin("#6B3A8A", `From: ${srcName}`),
        }).addTo(layer);
        points.push([srcGeo.lat, srcGeo.lng]);
      }

      if (dstGeo) {
        L.marker([dstGeo.lat, dstGeo.lng], {
          icon: createSvgPin("#0f766e", `To: ${dstName}`),
        }).addTo(layer);
        points.push([dstGeo.lat, dstGeo.lng]);
      }

      if (srcGeo && dstGeo && srcName !== dstName) {
        L.polyline(
          [
            [srcGeo.lat, srcGeo.lng],
            [dstGeo.lat, dstGeo.lng],
          ],
          {
            color: "#0f766e",
            weight: 3.5,
            dashArray: "6, 8",
            opacity: 0.85,
          }
        ).addTo(layer);
      }

      const hasDestPlace =
        selectedPlace?.lat != null && selectedPlace?.lng != null && Boolean(dstGeo);
      const routePoints = [];
      if (srcGeo && (!dstGeo || srcName !== dstName)) {
        routePoints.push([srcGeo.lat, srcGeo.lng]);
      }
      if (dstGeo) {
        routePoints.push([dstGeo.lat, dstGeo.lng]);
      }

      let metroKm = 0;
      let metroMin = 0;
      if (srcGeo && dstGeo && srcName !== dstName) {
        metroKm = haversineKm(srcGeo.lat, srcGeo.lng, dstGeo.lat, dstGeo.lng);
        metroMin = Math.max(2, Math.round((metroKm / 30) * 60 + 1));
      }

      let lastMileKm = null;
      let lastMileKmNum = null;
      let lastMileMin = null;
      if (hasDestPlace) {
        L.polyline(
          [
            [dstGeo.lat, dstGeo.lng],
            [selectedPlace.lat, selectedPlace.lng],
          ],
          {
            color: "#ea580c",
            weight: 4,
            dashArray: "6, 6",
            opacity: 0.9,
          }
        ).addTo(layer);
        routePoints.push([selectedPlace.lat, selectedPlace.lng]);
        points.push([selectedPlace.lat, selectedPlace.lng]);

        const lmDist = haversineKm(
          dstGeo.lat,
          dstGeo.lng,
          selectedPlace.lat,
          selectedPlace.lng
        );
        lastMileKmNum = lmDist;
        lastMileKm = lmDist.toFixed(1);
        lastMileMin = estimateLastMileMinutes(activeModeRef.current, lmDist);
        onLastMileDistanceChangeRef.current?.(Number(lmDist.toFixed(2)));
      } else {
        onLastMileDistanceChangeRef.current?.(null);
      }

      if (routePoints.length >= 2) {
        const totalKm = (metroKm + (lastMileKm ? Number(lastMileKm) : 0)).toFixed(1);
        const totalMin = metroMin + (lastMileMin || 0);
        setRouteMetrics({
          from: srcName,
          toStationName: dstName,
          to: hasDestPlace ? selectedPlace.name : dstName,
          points: routePoints,
          hasDestPlace,
          lastMilePoints: hasDestPlace
            ? [
                [dstGeo.lat, dstGeo.lng],
                [selectedPlace.lat, selectedPlace.lng],
              ]
            : null,
          metroMin,
          distanceKm: totalKm,
          minutes: totalMin,
          lastMileKmNum,
          lastMileKm,
          lastMileMin,
        });
      }

      if (points.length >= 2) {
        map.fitBounds(points, { padding: [48, 48], maxZoom: 15, animate: true });
      } else if (points.length === 1) {
        map.setView(points[0], 14, { animate: true });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [sourceStation, destinationStation, selectedPlace]);

  // Immediately recalculate last-mile ETA when user switches transport mode (walk / bus / auto)
  useEffect(() => {
    setRouteMetrics((prev) => {
      if (!prev || !prev.hasDestPlace || prev.lastMileKmNum == null) return prev;
      const nextLmMin = estimateLastMileMinutes(activeMode, prev.lastMileKmNum);
      const nextTotal = (prev.metroMin || 0) + nextLmMin;
      if (prev.lastMileMin === nextLmMin && prev.minutes === nextTotal) return prev;
      return {
        ...prev,
        lastMileMin: nextLmMin,
        minutes: nextTotal,
      };
    });
  }, [activeMode]);

  // Update live blue dot, accuracy circle, follow-me, and passed/remaining route segments
  useEffect(() => {
    const map = mapRef.current;
    const userLayer = userLayerRef.current;
    const navLayer = navRouteLayerRef.current;
    if (!map || !userLayer || !navLayer) return;

    if (!navMode) {
      userLayer.clearLayers();
      navLayer.clearLayers();
      userMarkerRef.current = null;
      userCircleRef.current = null;
      return;
    }

    navLayer.clearLayers();
    if (nav.passedCoords.length >= 2) {
      L.polyline(nav.passedCoords, {
        color: "#94a3b8",
        weight: 5,
        opacity: 0.9,
      }).addTo(navLayer);
    }
    if (nav.remainingCoords.length >= 2) {
      L.polyline(nav.remainingCoords, {
        color: "#0f766e",
        weight: 5,
        opacity: 0.95,
      }).addTo(navLayer);
    }

    if (location) {
      const latLng = [location.lat, location.lng];
      const icon = createUserLocationIcon(location.heading);
      if (userMarkerRef.current) {
        userMarkerRef.current.setLatLng(latLng);
        userMarkerRef.current.setIcon(icon);
      } else {
        userMarkerRef.current = L.marker(latLng, { icon, zIndexOffset: 1000 }).addTo(userLayer);
      }

      if (userCircleRef.current) {
        userCircleRef.current.setLatLng(latLng);
        userCircleRef.current.setRadius(location.accuracy || 20);
      } else {
        userCircleRef.current = L.circle(latLng, {
          radius: location.accuracy || 20,
          color: "#2563eb",
          fillColor: "#3b82f6",
          fillOpacity: 0.15,
          weight: 1.5,
        }).addTo(userLayer);
      }

      if (followMe) {
        map.setView(latLng, Math.max(map.getZoom(), 17), { animate: true });
      }
    }
  }, [navMode, location, followMe, nav.passedCoords, nav.remainingCoords]);

  // Render active searched / clicked pin on OpenStreetMap
  useEffect(() => {
    const map = mapRef.current;
    const layer = selectedLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    if (selectedPlace?.lat != null && selectedPlace?.lng != null) {
      const pin = L.marker([selectedPlace.lat, selectedPlace.lng], {
        icon: createSvgPin("#ea580c", selectedPlace.name),
      });
      pin.addTo(layer);
      map.setView([selectedPlace.lat, selectedPlace.lng], Math.max(map.getZoom(), 15), {
        animate: true,
      });
    }
  }, [selectedPlace]);

  // Google-Maps-style free location search across Pune
  const handleOsmSearch = async (e) => {
    e.preventDefault();
    const q = mapSearch.trim();
    if (!q) return;
    setMapError("");
    setSearchingMap(true);
    try {
      const geo =
        (await geocodeOsmPlace(`${q} Pune`)) ||
        (await geocodeOsmPlace(q));
      if (geo) {
        const shortLabel = geo.displayName?.split(",")?.slice(0, 2)?.join(", ") || q;
        onSelectPlace({
          name: q,
          displayName: shortLabel,
          lat: geo.lat,
          lng: geo.lng,
        });
      } else {
        setMapError(t.mapNotFound);
      }
    } catch {
      setMapError(t.mapNotFound);
    } finally {
      setSearchingMap(false);
    }
  };

  return (
    <div className="bg-white rounded-2xl border border-slate-200 shadow-sm overflow-hidden flex flex-col h-full">
      <div className="p-4 border-b border-slate-200 space-y-3 bg-stone-50/70">
        <div className="flex items-center gap-2 min-w-0">
          <MapPin className="w-4 h-4 text-teal-700 shrink-0" />
          <h3 className="text-sm font-bold text-slate-900 truncate">{t.mapTitle}</h3>
        </div>

        <form onSubmit={handleOsmSearch} className="flex items-center gap-2 w-full">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={mapSearch}
              onChange={(e) => setMapSearch(e.target.value)}
              placeholder={t.mapSearchPlaceholder}
              className="w-full min-h-[44px] pl-9 pr-3 text-sm rounded-xl border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-teal-600"
            />
          </div>
          <button
            type="submit"
            disabled={searchingMap}
            className="min-h-[44px] px-5 rounded-xl bg-slate-900 text-white text-xs font-bold hover:bg-slate-800 disabled:opacity-60 cursor-pointer shrink-0"
          >
            {searchingMap ? "..." : t.mapLocateBtn}
          </button>
        </form>
      </div>

      <div className="relative flex-1">
        <div ref={containerRef} className="w-full h-[320px] sm:h-[380px] lg:h-[430px] bg-slate-100" />

        {/* Navigation Top Banner (when in navigation mode) */}
        {navMode && (
          <div className="pointer-events-none absolute top-3 left-3 right-3 z-[450]">
            <NavigationBanner
              currentStep={nav.currentStep}
              remainingMeters={nav.remainingMeters}
              rerouting={nav.rerouting}
              muted={nav.muted}
              onToggleMute={nav.toggleMute}
            />
          </div>
        )}

        {/* Recenter button when user drags map in navigation mode */}
        {navMode && !followMe && location && (
          <button
            type="button"
            onClick={() => {
              setFollowMe(true);
              mapRef.current?.setView([location.lat, location.lng], 17, { animate: true });
            }}
            className="absolute bottom-20 right-3 z-[450] min-h-[44px] px-3.5 py-2 rounded-xl bg-white border border-slate-300 shadow-md text-xs font-bold text-slate-900 inline-flex items-center gap-1.5 hover:bg-stone-50 cursor-pointer"
          >
            <LocateFixed className="w-4 h-4 text-blue-600 shrink-0" />
            <span>Recenter</span>
          </button>
        )}

        {/* Navigation Bottom Bar (when in navigation mode) */}
        {navMode && (
          <div className="pointer-events-none absolute bottom-3 left-3 right-3 z-[450]">
            <NavigationBottomBar
              remainingMeters={nav.remainingMeters}
              remainingSeconds={nav.remainingSeconds}
              arrivalText={nav.arrivalText}
              onEnd={handleEndNavigation}
            />
          </div>
        )}

        {/* Normal Mode: Distance/Minutes Badge + Click Hint */}
        {!navMode && routeMetrics && (
          <div className="pointer-events-none absolute top-3 right-3 z-[400] bg-white/95 backdrop-blur-sm border border-teal-200 rounded-xl px-3 py-2 text-xs font-bold text-teal-950 shadow-sm flex flex-col items-end gap-0.5 max-w-[calc(100%-4rem)]">
            <div className="flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-orange-600 shrink-0" />
              <span>
                ~{routeMetrics.minutes} {t.minutesShort} ({routeMetrics.distanceKm} km)
              </span>
            </div>
            {routeMetrics.lastMileMin != null && (
              <span className="text-[11px] font-semibold text-orange-700">
                Station → Place ({formatModeName(activeMode, t)}): ~{routeMetrics.lastMileMin} {t.minutesShort} ({routeMetrics.lastMileKm} km)
              </span>
            )}
          </div>
        )}

        {!navMode && (
          <div className="pointer-events-none absolute bottom-3 left-3 z-[400] bg-white/95 backdrop-blur-sm border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-medium text-slate-700 shadow-sm flex items-center gap-2 max-w-[calc(100%-1.5rem)]">
            <Crosshair className="w-4 h-4 text-orange-600 shrink-0" />
            <span className="truncate">
              {selectedPlace?.name
                ? `${t.mapSelectedLabel}: ${selectedPlace.name}`
                : t.mapClickHint}
            </span>
          </div>
        )}
      </div>

      {/* GPS or Map Search Error Banner */}
      {(gpsError || mapError) && (
        <div
          role="alert"
          className="px-4 py-3 bg-rose-50 border-t border-rose-200 text-xs font-medium text-rose-900 flex items-center gap-2"
        >
          <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
          <span>{gpsError || mapError}</span>
        </div>
      )}

      {/* Prominent Start / End Live Navigation Button when Route is Ready */}
      {routeMetrics && (
        <div className="p-4 border-t border-slate-200 bg-stone-50/70">
          {!navMode ? (
            <button
              type="button"
              onClick={handleStartNavigation}
              disabled={isRequesting}
              className="w-full min-h-[44px] px-5 rounded-xl bg-teal-800 hover:bg-teal-900 disabled:opacity-60 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
            >
              <Navigation className="w-4 h-4 text-orange-400 shrink-0" />
              <span>{isRequesting ? "Starting GPS..." : "Start"}</span>
            </button>
          ) : (
            <button
              type="button"
              onClick={handleEndNavigation}
              className="w-full min-h-[44px] px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer shadow-xs"
            >
              <span>End</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}
