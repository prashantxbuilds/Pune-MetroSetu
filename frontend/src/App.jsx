import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  ArrowUpDown,
  AudioLines,
  Compass,
  Home,
  Map as MapIcon,
  MapPin,
  Search,
  ShieldAlert,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import {
  fetchRecommendation,
  fetchStations,
  geocodeOsmPlace,
  resolvePlaceSuggestions,
} from "./api";
import { LANGUAGES, TRANSLATIONS, formatTimeBand } from "./i18n";
import { InputSkeleton, ResultSkeleton } from "./components/LoadingSkeleton";
import { StationDropdown } from "./components/StationDropdown";
import { buildMetroTabs, flattenMetroTabs, METRO_TABS } from "./data/metroLines";
import { estimateLastMileMinutes } from "./utils/travelTime";

const MapPicker = lazy(() =>
  import("./components/MapPicker").then((m) => ({ default: m.MapPicker }))
);
const MetroMap = lazy(() =>
  import("./components/MetroMap").then((m) => ({ default: m.MetroMap }))
);
const ResultCards = lazy(() =>
  import("./components/ResultCards").then((m) => ({ default: m.ResultCards }))
);
const VoiceAssistant = lazy(() =>
  import("./components/VoiceAssistant").then((m) => ({ default: m.VoiceAssistant }))
);

const STATIONS_CACHE_KEY = "pune_metrosetu_stations_v1";
const DEFAULT_TIME_BANDS = ["morning_peak", "midday", "evening_peak", "night"];

function readCachedStations() {
  try {
    const raw = localStorage.getItem(STATIONS_CACHE_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function buildClientFallbackRoute({
  sourceEntry,
  destEntry,
  query,
  timeBand,
  language,
  autoUnavailable,
  closedExitId,
  mapPlace,
}) {
  const dstStation = destEntry?.backendStation;
  const dstName = destEntry?.name || dstStation?.display_name || dstStation?.name || "Destination Station";
  const srcName = sourceEntry?.name || sourceEntry?.backendStation?.name || "Source Station";

  // Compute corridor stop count & platform direction from METRO_TABS
  let stopsCount = null;
  let inferredPlatform = dstStation?.platforms?.[0] || { id: "p1", towards: dstName };

  for (const tab of METRO_TABS) {
    for (const line of tab.lines) {
      const sIdx = line.stations.findIndex((n) => n.toLowerCase() === srcName.toLowerCase());
      const dIdx = line.stations.findIndex((n) => n.toLowerCase() === dstName.toLowerCase());
      if (sIdx !== -1 && dIdx !== -1) {
        stopsCount = Math.abs(dIdx - sIdx);
        const firstTerm = line.stations[0];
        const lastTerm = line.stations[line.stations.length - 1];
        inferredPlatform =
          dIdx > sIdx
            ? { id: "p2", towards: lastTerm }
            : { id: "p1", towards: firstTerm };
        break;
      }
    }
  }

  const allExits = dstStation?.exits?.length
    ? dstStation.exits
    : [
        { id: "1", name: `Gate 1 - ${dstName} Main Road`, has_lift: true, walk_min: { p1: 2, p2: 3 } },
        { id: "2", name: `Gate 2 - ${dstName} Market Side`, has_lift: false, walk_min: { p1: 3, p2: 2 } },
      ];
  const openExits = allExits.filter((ex) => ex.id !== closedExitId);
  const qNorm = (mapPlace?.name || query || "").trim().toLowerCase();
  const genericTokens = new Set([
    "road", "rd", "street", "st", "chowk", "square", "circle", "park", "mall",
    "gate", "exit", "side", "station", "stand", "stop", "depot", "terminal",
    "hub", "bhavan", "building", "office", "center", "centre", "plaza", "tower",
    "market", "bazaar", "nagar", "colony", "wadi", "phata", "bridge", "flyover",
    "highway", "hwy", "link", "main", "new", "old", "north", "south", "east",
    "west", "local", "near", "city", "bus", "auto", "metro", "pune", "fob",
    "foot", "over", "no", "number", "to", "the", "of", "and", "at", "in", "from",
  ]);
  const stTokens = new Set([
    ...genericTokens,
    ...(`${dstStation?.name || ""} ${dstStation?.display_name || ""}`.toLowerCase().match(/\w+/g) || []),
  ]);

  // 1. Score catalog destination match (exact/word-boundary/distinctive overlap)
  let matchedDest = null;
  let destScore = 0;
  if (qNorm && dstStation?.destinations?.length) {
    const qDistinct = (qNorm.match(/\w+/g) || []).filter((tok) => tok.length >= 2 && !stTokens.has(tok));
    for (const d of dstStation.destinations) {
      const terms = [d.name, ...(d.aliases || [])].filter(Boolean).map((t) => t.toLowerCase());
      for (const term of terms) {
        let s = 0;
        if (term === qNorm) s = 1000 + term.length;
        else if (qNorm.includes(term) && term.length >= 3) s = 500 + term.length;
        else if (qNorm.length >= 3 && term.includes(qNorm)) s = 300 + qNorm.length;
        else {
          const tDistinct = new Set((term.match(/\w+/g) || []).filter((tok) => tok.length >= 2 && !stTokens.has(tok)));
          const hits = qDistinct.filter((tok) => tDistinct.has(tok)).length;
          if (hits > 0 && tDistinct.size > 0) s = 100 * (hits / tDistinct.size) + hits;
        }
        if (s > destScore) {
          destScore = s;
          matchedDest = d;
        }
      }
    }
  }

  let bestExitObj = matchedDest
    ? openExits.find((ex) => ex.id === String(matchedDest.best_exit)) || null
    : null;
  let isBestExit = Boolean(bestExitObj);

  // 2. Score open exit keyword match — prefer strictly more specific exit landmark over shorter dest match
  let kwBestExit = null;
  let kwBestScore = 0;
  if (qNorm) {
    const qTokens = (qNorm.match(/\w+/g) || []).filter((tok) => tok.length >= 2 && !stTokens.has(tok));
    if (qTokens.length > 0) {
      for (const ex of openExits) {
        const cleanName = String(ex.name || "").replace(/^\s*(?:gate|exit)\s*\w+\s*[-:–]?\s*/i, "").toLowerCase();
        const segs = cleanName.split(/[/,|]/).map((s) => s.trim()).filter(Boolean);
        let s = 0;
        for (const seg of segs) {
          if (seg === qNorm) s = Math.max(s, 1000 + seg.length);
          else if (qNorm.includes(seg) && seg.length >= 3) s = Math.max(s, 500 + seg.length);
          else if (qNorm.length >= 3 && seg.includes(qNorm)) s = Math.max(s, 400 + qNorm.length);
          else {
            const exTokens = new Set((seg.match(/\w+/g) || []).filter((tok) => tok.length >= 2 && !stTokens.has(tok)));
            const hits = qTokens.filter((tok) => exTokens.has(tok)).length;
            if (hits > 0 && exTokens.size > 0) s = Math.max(s, 100 * (hits / exTokens.size) + hits * 10);
          }
        }
        if (s > kwBestScore) {
          kwBestScore = s;
          kwBestExit = ex;
        }
      }
    }
  }

  if (kwBestExit && (!bestExitObj || kwBestScore > destScore)) {
    bestExitObj = kwBestExit;
    isBestExit = true;
  }

  // 3. Nearest open exit by coordinates if both mapPlace and exits have lat/lng
  if (!bestExitObj && mapPlace?.lat != null && mapPlace?.lng != null) {
    let minD = Infinity;
    for (const ex of openExits) {
      const exLat = ex.coords?.lat ?? ex.lat;
      const exLng = ex.coords?.lng ?? ex.lng;
      if (typeof exLat !== "number" || typeof exLng !== "number") continue;
      const dLat = ((mapPlace.lat - exLat) * Math.PI) / 180;
      const dLng = ((mapPlace.lng - exLng) * Math.PI) / 180;
      const a =
        Math.sin(dLat / 2) ** 2 +
        Math.cos((exLat * Math.PI) / 180) *
          Math.cos((mapPlace.lat * Math.PI) / 180) *
          Math.sin(dLng / 2) ** 2;
      const dist = 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
      if (dist < minD) {
        minD = dist;
        bestExitObj = ex;
      }
    }
    if (bestExitObj) isBestExit = true;
  }

  const chosenExit = bestExitObj || openExits[0] || allExits[0];
  if (!matchedDest && !bestExitObj) {
    isBestExit = chosenExit.id === allExits[0].id;
  }
  const walkMin = chosenExit.walk_min?.[inferredPlatform.id] ?? 3;
  const crowdLevel = dstStation?.crowd?.[chosenExit.id]?.[timeBand] || "low";
  const crowdDelay = crowdLevel === "high" ? 4 : crowdLevel === "medium" ? 2 : 0;

  const rawOptions = (dstStation?.transport || []).filter(
    (tr) => tr.exit === chosenExit.id && (!autoUnavailable || !tr.mode.includes("auto"))
  );
  const estDistKm = matchedDest?.distance_km ?? null;
  const options = (
    rawOptions.length
      ? rawOptions
      : [
          ...(autoUnavailable
            ? []
            : [{ mode: "auto_rickshaw", cost_inr: 30, time_min: 4, wait_min: 3, availability: "high" }]),
          { mode: "walk", cost_inr: 0, time_min: 12, wait_min: 0, availability: "high" },
        ]
  ).map((o, idx) => ({
    ...o,
    wait_min: o.mode === "walk" ? 0 : o.wait_min,
    time_min: estDistKm > 0 ? estimateLastMileMinutes(o.mode, estDistKm) : o.time_min,
    score: Math.max(55, 92 - idx * 8),
  }));

  const topPick = options[0] || null;
  const waitMin = topPick?.wait_min || 0;
  const rideMin = topPick?.time_min || 0;
  const totalBuffer = walkMin + crowdDelay + waitMin + rideMin;
  const destPlaceName = (mapPlace?.name || query || dstName).trim();

  let explanation = `Get off at Platform ${inferredPlatform.id.toUpperCase()} towards ${inferredPlatform.towards} at ${dstName} and take ${chosenExit.name}.`;
  if (topPick) {
    explanation += ` Best option: ${topPick.mode.replace("_", " ")} (${topPick.time_min} min, ${topPick.cost_inr === 0 ? "Free" : `₹${topPick.cost_inr}`}).`;
  }
  if (language === "hi") {
    explanation = `${dstName} पर प्लेटफॉर्म ${inferredPlatform.id.toUpperCase()} (${inferredPlatform.towards} की ओर) से उतरें और ${chosenExit.name} से बाहर निकलें। कुल समय लगभग ${totalBuffer} मिनट है।`;
  } else if (language === "mr") {
    explanation = `${dstName} येथे प्लॅटफॉर्म ${inferredPlatform.id.toUpperCase()} (${inferredPlatform.towards} दिशेने) वर उतरा आणि ${chosenExit.name} मधून बाहेर पडा. एकूण वेळ सुमारे ${totalBuffer} मिनिटे आहे.`;
  }

  return {
    source_station: sourceEntry ? { id: sourceEntry.backendId, name: srcName } : null,
    stops_count: stopsCount,
    station: { id: destEntry?.backendId || dstName, name: dstName },
    destination: {
      id: "client_route",
      name: destPlaceName,
      best_exit: chosenExit.id,
      distance_km: null,
    },
    time_band: timeBand,
    language,
    platform: inferredPlatform,
    exit: {
      id: chosenExit.id,
      name: chosenExit.name,
      has_lift: Boolean(chosenExit.has_lift),
      walk_min: walkMin,
      is_best_exit: isBestExit,
    },
    crowd_advisory: {
      level: crowdLevel,
      delay_min: crowdDelay,
      time_band: timeBand,
      message: `Crowd at ${chosenExit.name} is ${crowdLevel} (estimated delay: ${crowdDelay} min).`,
    },
    options,
    top_pick: topPick,
    buffer: {
      transfer_buffer_min: totalBuffer,
      breakdown: {
        exit_walk_min: walkMin,
        crowd_delay_min: crowdDelay,
        transport_wait_min: waitMin,
        transfer_time_min: rideMin,
      },
    },
    alternate: null,
    explanation,
    source: "fallback",
  };
}

export default function App() {
  const [language, setLanguage] = useState("en");
  const t = TRANSLATIONS[language] || TRANSLATIONS.en;

  // Start on the Landing page first; inner pages open via tabs or CTAs
  const [activePage, setActivePage] = useState("landing");

  const [stationsData, setStationsData] = useState(() => readCachedStations());
  const [stationsError, setStationsError] = useState("");

  const [sourceUid, setSourceUid] = useState("purple:shivaji-nagar");
  const [destUid, setDestUid] = useState("purple:district-court-pune");
  const [timeBand, setTimeBand] = useState(
    () => readCachedStations()?.time_bands?.[0] || DEFAULT_TIME_BANDS[0]
  );
  const [query, setQuery] = useState("");
  const [selectedMapPlace, setSelectedMapPlace] = useState(null);

  const [placeSuggestions, setPlaceSuggestions] = useState([]);
  const [identifyingPlaces, setIdentifyingPlaces] = useState(false);
  const [suggestionsSource, setSuggestionsSource] = useState("");

  const [autoUnavailable, setAutoUnavailable] = useState(false);
  const [closedExitId, setClosedExitId] = useState("");

  const [result, setResult] = useState(null);
  const [selectedMode, setSelectedMode] = useState(null);
  const [lastMileKm, setLastMileKm] = useState(null);
  const [loadingRecommend, setLoadingRecommend] = useState(false);
  const [recommendError, setRecommendError] = useState("");

  const lastSubmittedQueryRef = useRef("");

  const loadStations = useCallback(async () => {
    setStationsError("");
    try {
      const data = await fetchStations();
      setStationsData(data);
      try {
        localStorage.setItem(STATIONS_CACHE_KEY, JSON.stringify(data));
      } catch {
        // Ignore storage quota errors
      }
      const defaultBand = data.time_bands?.[0] || DEFAULT_TIME_BANDS[0];
      setTimeBand((prev) => prev || defaultBand);
    } catch {
      setStationsError("load_failed");
    }
  }, []);

  useEffect(() => {
    loadStations();
  }, [loadStations]);

  const stations = stationsData?.stations || [];
  const timeBands = stationsData?.time_bands?.length
    ? stationsData.time_bands
    : DEFAULT_TIME_BANDS;

  const metroTabs = useMemo(
    () => buildMetroTabs(stations),
    [stations]
  );

  const flatMetroStations = useMemo(
    () => flattenMetroTabs(metroTabs),
    [metroTabs]
  );

  const sourceEntry = useMemo(
    () => flatMetroStations.find((s) => s.uid === sourceUid) || flatMetroStations[0] || null,
    [flatMetroStations, sourceUid]
  );

  const destEntry = useMemo(
    () => flatMetroStations.find((s) => s.uid === destUid) || flatMetroStations[1] || flatMetroStations[0] || null,
    [flatMetroStations, destUid]
  );

  const sourceStationId = sourceEntry?.backendId || "";
  const destStationId = destEntry?.backendId || "";

  const sourceStation = useMemo(
    () =>
      sourceEntry?.backendStation ||
      stations.find((s) => s.id === sourceStationId) ||
      (sourceEntry ? { id: sourceEntry.backendId, name: sourceEntry.name } : stations[0] || null),
    [sourceEntry, stations, sourceStationId]
  );

  const destinationStation = useMemo(
    () =>
      destEntry?.backendStation ||
      stations.find((s) => s.id === destStationId) ||
      (destEntry ? { id: destEntry.backendId, name: destEntry.name } : stations[0] || null),
    [destEntry, stations, destStationId]
  );

  const runRecommend = useCallback(
    async ({
      nextQuery = query,
      nextSourceStation = sourceStationId,
      nextDestStation = destStationId,
      nextTimeBand = timeBand,
      nextLanguage = language,
      nextAutoUnavailable = autoUnavailable,
      nextClosedExitId = closedExitId,
      nextMapPlace = selectedMapPlace,
    } = {}) => {
      const targetDestObj =
        stations.find((s) => s.id === nextDestStation) || destinationStation;
      const targetDestName =
        destEntry?.name || targetDestObj?.display_name || targetDestObj?.name || "";
      const userTypedQuery = nextQuery.trim();
      const effectiveQuery =
        userTypedQuery ||
        targetDestObj?.destinations?.[0]?.name ||
        targetDestObj?.name ||
        "";
      if (!effectiveQuery) {
        setRecommendError(t.errorEmptyQuery);
        return;
      }

      setLoadingRecommend(true);
      setRecommendError("");
      lastSubmittedQueryRef.current = effectiveQuery;

      let resolvedMapPlace = nextMapPlace;
      if (userTypedQuery && (!resolvedMapPlace || resolvedMapPlace.lat == null)) {
        const geo =
          (await geocodeOsmPlace(`${userTypedQuery} ${targetDestName} Pune`)) ||
          (await geocodeOsmPlace(`${userTypedQuery} Pune`));
        if (geo) {
          resolvedMapPlace = {
            name: userTypedQuery,
            lat: geo.lat,
            lng: geo.lng,
          };
          setSelectedMapPlace(resolvedMapPlace);
        }
      }

      try {
        const data = await fetchRecommendation({
          query: effectiveQuery,
          language: nextLanguage,
          sourceStation: nextSourceStation,
          destinationStation: nextDestStation,
          timeBand: nextTimeBand,
          disruptions: {
            auto_unavailable: nextAutoUnavailable,
            closed_exits: nextClosedExitId ? [nextClosedExitId] : [],
          },
          mapPlace: resolvedMapPlace || { name: effectiveQuery, lat: null, lng: null },
          lastMileKm,
        });
        setResult(data);
        setSelectedMode(data?.top_pick?.mode || null);
        if (data?.station?.id && data.station.id !== nextDestStation) {
          const matched = flatMetroStations.find((s) => s.backendId === data.station.id);
          if (matched) setDestUid(matched.uid);
        }
      } catch {
        const localRoute = buildClientFallbackRoute({
          sourceEntry,
          destEntry,
          query: effectiveQuery,
          timeBand: nextTimeBand,
          language: nextLanguage,
          autoUnavailable: nextAutoUnavailable,
          closedExitId: nextClosedExitId,
          mapPlace: nextMapPlace,
        });
        setResult(localRoute);
        setSelectedMode(localRoute?.top_pick?.mode || null);
        setRecommendError("");
      } finally {
        setLoadingRecommend(false);
      }
    },
    [
      query,
      sourceStationId,
      destStationId,
      timeBand,
      language,
      autoUnavailable,
      closedExitId,
      selectedMapPlace,
      flatMetroStations,
      stations,
      sourceEntry,
      destEntry,
      destinationStation,
      t.errorEmptyQuery,
      t.errorIdentifyGeneric,
      lastMileKm,
    ]
  );

  const handleIdentifyPlaces = async () => {
    const trimmed = query.trim();
    if (!trimmed) {
      setRecommendError(t.errorEmptyQuery);
      return;
    }
    setRecommendError("");
    setIdentifyingPlaces(true);
    try {
      const resp = await resolvePlaceSuggestions({
        query: trimmed,
        station: destStationId,
        language,
      });
      setPlaceSuggestions(resp.suggestions || []);
      setSuggestionsSource(resp.source || "");
    } catch {
      setPlaceSuggestions([]);
      setRecommendError(t.errorIdentifyGeneric);
    } finally {
      setIdentifyingPlaces(false);
    }
  };

  const handleSelectSuggestion = async (suggestion) => {
    const targetStationId = suggestion.matched_station_id || destStationId;
    if (suggestion.matched_station_id && suggestion.matched_station_id !== destStationId) {
      const matched = flatMetroStations.find((s) => s.backendId === suggestion.matched_station_id);
      if (matched) setDestUid(matched.uid);
    }

    setQuery(suggestion.label);
    setPlaceSuggestions([]);
    setRecommendError("");
    setResult(null);

    const targetStationName =
      stations.find((s) => s.id === targetStationId)?.name || destinationStation?.name || "";

    const geo =
      (await geocodeOsmPlace(suggestion.osm_query)) ||
      (await geocodeOsmPlace(`${suggestion.label} ${targetStationName} Pune`)) ||
      (await geocodeOsmPlace(`${targetStationName} Pune`));

    setSelectedMapPlace({
      name: suggestion.label,
      lat: geo?.lat ?? null,
      lng: geo?.lng ?? null,
      matchedDestination: suggestion.matched_destination || null,
    });
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    setPlaceSuggestions([]);
    runRecommend();
  };

  const handleSourceChange = (stationObj) => {
    setSourceUid(stationObj.uid);
    if (lastSubmittedQueryRef.current && result) {
      runRecommend({
        nextQuery: lastSubmittedQueryRef.current,
        nextSourceStation: stationObj.backendId,
      });
    }
  };

  const handleDestStationChange = (stationObj) => {
    setDestUid(stationObj.uid);
    setQuery("");
    setSelectedMapPlace(null);
    setPlaceSuggestions([]);
    setResult(null);
    setRecommendError("");
    setClosedExitId("");
    lastSubmittedQueryRef.current = "";
  };

  const handleSwapStations = () => {
    if (!sourceUid || !destUid) return;
    const oldSrc = sourceUid;
    const oldDst = destUid;
    setSourceUid(oldDst);
    setDestUid(oldSrc);
    setSelectedMapPlace(null);
    setPlaceSuggestions([]);
    setResult(null);
    setRecommendError("");
    setClosedExitId("");
    lastSubmittedQueryRef.current = "";
  };

  const handleMapSelectPlace = (place) => {
    setSelectedMapPlace(place);
    setQuery(place.name);
    setPlaceSuggestions([]);
    setRecommendError("");
  };

  const handleClearDestinationPlace = () => {
    setQuery("");
    setSelectedMapPlace(null);
    setPlaceSuggestions([]);
    setRecommendError("");
    lastSubmittedQueryRef.current = "";
  };

  const handleToggleAutoUnavailable = () => {
    const nextVal = !autoUnavailable;
    setAutoUnavailable(nextVal);
    if (result && (lastSubmittedQueryRef.current || query.trim())) {
      runRecommend({
        nextQuery: lastSubmittedQueryRef.current || query,
        nextAutoUnavailable: nextVal,
      });
    }
  };

  const handleToggleExitClosed = () => {
    const isCurrentlyClosed = Boolean(closedExitId);
    let nextClosedId = "";
    if (!isCurrentlyClosed) {
      nextClosedId =
        result?.destination?.best_exit ||
        result?.exit?.id ||
        destinationStation?.destinations?.[0]?.best_exit ||
        destinationStation?.exits?.[0]?.id ||
        "";
    }
    setClosedExitId(nextClosedId);

    if (result && (lastSubmittedQueryRef.current || query.trim())) {
      runRecommend({
        nextQuery: lastSubmittedQueryRef.current || query,
        nextClosedExitId: nextClosedId,
      });
    }
  };

  const handleLanguageChange = (newLang) => {
    setLanguage(newLang);
    if (result && lastSubmittedQueryRef.current) {
      runRecommend({
        nextQuery: lastSubmittedQueryRef.current,
        nextLanguage: newLang,
      });
    }
  };

  const handleTimeBandChange = (newBand) => {
    setTimeBand(newBand);
    if (result && lastSubmittedQueryRef.current) {
      runRecommend({
        nextQuery: lastSubmittedQueryRef.current,
        nextTimeBand: newBand,
      });
    }
  };

  const handleOpenRouteFromAssistant = async (routeObj) => {
    setActivePage("planner");
    setResult(routeObj);
    if (routeObj?.source_station?.id) {
      const matchedSrc = flatMetroStations.find((s) => s.backendId === routeObj.source_station.id);
      if (matchedSrc) setSourceUid(matchedSrc.uid);
    }
    if (routeObj?.station?.id) {
      const matchedDst = flatMetroStations.find((s) => s.backendId === routeObj.station.id);
      if (matchedDst) setDestUid(matchedDst.uid);
    }
    if (routeObj?.destination?.name) {
      setQuery(routeObj.destination.name);
      lastSubmittedQueryRef.current = routeObj.destination.name;
      const geo = await geocodeOsmPlace(
        `${routeObj.destination.name} ${routeObj.station?.name || ""} Pune`
      );
      if (geo) {
        setSelectedMapPlace({
          name: routeObj.destination.name,
          lat: geo.lat,
          lng: geo.lng,
        });
      }
    }
  };

  const navItems = [
    { id: "landing", label: t.tabLanding, icon: Home },
    { id: "planner", label: t.tabHome, icon: MapIcon },
    { id: "assistant", label: t.tabAssistant, icon: AudioLines },
    { id: "guide", label: t.tabGuide, icon: Compass },
  ];

  return (
    <div className="min-h-screen bg-stone-50 text-slate-900 flex flex-col">
      {/* Unified Sticky Header + Aligned Navigation Tabs */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="min-h-[64px] py-2 flex items-center justify-between gap-3">
            {/* Brand */}
            <button
              type="button"
              onClick={() => setActivePage("landing")}
              className="min-h-[44px] flex items-center gap-3 min-w-0 cursor-pointer text-left"
            >
              <img
                src="/logo.jpg"
                alt={t.appName}
                className="w-10 h-10 rounded-xl object-cover shrink-0 border border-slate-200 shadow-xs"
              />
              <span className="text-base sm:text-lg font-extrabold tracking-tight text-slate-900 truncate">
                {t.appName}
              </span>
            </button>

            {/* Desktop Centered Tabs */}
            <nav
              className="hidden md:flex items-center gap-1 bg-stone-100 p-1 rounded-xl border border-slate-200"
              aria-label="Primary navigation"
            >
              {navItems.map((tab) => {
                const Icon = tab.icon;
                const active = activePage === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActivePage(tab.id)}
                    className={`min-h-[40px] px-4 rounded-lg text-xs font-bold inline-flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${
                      active
                        ? "bg-white text-teal-900 shadow-xs border border-slate-200/80"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 ${
                        active ? "text-orange-600" : "text-slate-400"
                      }`}
                    />
                    <span>{tab.label}</span>
                  </button>
                );
              })}
            </nav>

            {/* Right Actions: Language Switcher */}
            <div className="flex items-center shrink-0">
              <div
                className="inline-flex rounded-xl bg-stone-100 p-1 border border-slate-200 gap-1"
                role="group"
                aria-label="Language"
              >
                {LANGUAGES.map((lang) => {
                  const active = language === lang.code;
                  return (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() => handleLanguageChange(lang.code)}
                      className={`min-h-[38px] px-2.5 sm:px-3 py-1.5 text-xs font-bold rounded-lg transition-colors cursor-pointer ${
                        active
                          ? "bg-teal-800 text-white"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      {lang.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Mobile Aligned Tab Bar (4 equal columns, readable labels without clipping) */}
          <nav
            className="md:hidden grid grid-cols-4 gap-1.5 py-2 border-t border-slate-100"
            aria-label="Mobile navigation"
          >
            {navItems.map((tab) => {
              const Icon = tab.icon;
              const active = activePage === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setActivePage(tab.id)}
                  className={`min-h-[48px] py-1.5 px-1.5 rounded-xl text-[11px] font-bold flex flex-col items-center justify-center gap-1 transition-colors cursor-pointer min-w-0 ${
                    active
                      ? "bg-teal-800 text-white"
                      : "bg-stone-100 text-slate-600"
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? "text-orange-400" : "text-slate-500"
                    }`}
                  />
                  <span className="w-full text-center leading-tight break-words">
                    {tab.label}
                  </span>
                </button>
              );
            })}
          </nav>
        </div>
      </header>

      {/* Main Content Container (Consistent outer margin & bottom clearance for floating button) */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-24 sm:pt-8 sm:pb-24">
        {stationsError && !stationsData && (activePage === "planner" || activePage === "assistant") && (
          <div className="mb-6 bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
              <p className="text-sm font-medium text-rose-900">{t.errorStationsLoad}</p>
            </div>
            <button
              type="button"
              onClick={loadStations}
              className="min-h-[40px] px-4 rounded-xl bg-rose-600 text-white text-xs font-bold hover:bg-rose-700 cursor-pointer shrink-0"
            >
              {t.retry}
            </button>
          </div>
        )}

        {activePage === "landing" ? (
          /* ================= LANDING PAGE ================= */
          <div className="space-y-8">
            {/* Hero Section */}
            <section className="bg-teal-900 text-white rounded-3xl border border-teal-950 shadow-sm p-6 sm:p-8 lg:p-10">
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
                <div className="lg:col-span-7 space-y-4 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-teal-200">
                    <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-teal-800 border border-teal-700 text-teal-100">
                      <span className="w-2 h-2 rounded-full bg-orange-400" />
                      {stationsData?.line || "Pune Metro (Lines 1, 2 & 3)"}
                    </span>
                    <span>{t.subtitle}</span>
                  </div>

                  <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight leading-tight text-white">
                    {t.heroTitle}
                  </h1>
                  <p className="text-sm sm:text-base text-teal-100/90 leading-relaxed max-w-2xl">
                    {t.heroDesc}
                  </p>

                  <div className="pt-2 flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-3">
                    <button
                      type="button"
                      onClick={() => setActivePage("planner")}
                      className="min-h-[44px] px-5 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <span>{t.startPlanningCta}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => setActivePage("assistant")}
                      className="min-h-[44px] px-5 rounded-xl bg-teal-800 hover:bg-teal-700 text-white border border-teal-600 font-bold text-sm inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                    >
                      <AudioLines className="w-4 h-4 text-orange-300" />
                      <span>{t.openAssistantCta}</span>
                    </button>
                  </div>
                </div>

                {/* Live Corridor Summary Card */}
                <div className="lg:col-span-5 bg-teal-950/70 border border-teal-800 rounded-2xl p-4 sm:p-6 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold uppercase tracking-wider text-orange-300">
                      {t.landingLiveLineTitle}
                    </p>
                    <span className="text-xs font-semibold text-teal-200">
                      {t.landingLinesCount}
                    </span>
                  </div>

                  <div className="space-y-2 text-xs">
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-teal-900/80 border border-teal-800">
                      <span className="inline-flex items-center gap-2 font-bold text-white">
                        <span className="w-2.5 h-2.5 rounded-full bg-purple-400 shrink-0" />
                        {t.metroLine1Name}
                      </span>
                      <span className="text-teal-200">Pcmc ↔ Swargate</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-teal-900/80 border border-teal-800">
                      <span className="inline-flex items-center gap-2 font-bold text-white">
                        <span className="w-2.5 h-2.5 rounded-full bg-cyan-400 shrink-0" />
                        {t.metroLine2Name}
                      </span>
                      <span className="text-teal-200">Vanaz ↔ Ramwadi</span>
                    </div>
                    <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-teal-900/80 border border-teal-800">
                      <span className="inline-flex items-center gap-2 font-bold text-white">
                        <span className="w-2.5 h-2.5 rounded-full bg-pink-400 shrink-0" />
                        {t.metroLine3Name}
                      </span>
                      <span className="text-teal-200">Maan ↔ District Court</span>
                    </div>
                  </div>
                </div>
              </div>
            </section>

            {/* Equal-Height 3 Feature Cards */}
            <section className="grid grid-cols-1 md:grid-cols-3 gap-6 items-stretch">
              <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 shadow-xs flex flex-col justify-between h-full">
                <div className="space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-teal-50 border border-teal-200 flex items-center justify-center text-teal-800">
                    <MapIcon className="w-5 h-5" />
                  </div>
                  <h2 className="text-base font-bold text-slate-900">
                    {t.heroFeature1Title}
                  </h2>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {t.heroFeature1Desc}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePage("planner")}
                  className="mt-4 min-h-[44px] inline-flex items-center gap-2 text-xs font-bold text-teal-800 hover:text-orange-600 cursor-pointer"
                >
                  <span>{t.startPlanningCta}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 shadow-xs flex flex-col justify-between h-full">
                <div className="space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-orange-50 border border-orange-200 flex items-center justify-center text-orange-700">
                    <AudioLines className="w-5 h-5" />
                  </div>
                  <h2 className="text-base font-bold text-slate-900">
                    {t.heroFeature3Title}
                  </h2>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {t.heroFeature3Desc}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePage("assistant")}
                  className="mt-4 min-h-[44px] inline-flex items-center gap-2 text-xs font-bold text-teal-800 hover:text-orange-600 cursor-pointer"
                >
                  <span>{t.openAssistantCta}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 shadow-xs flex flex-col justify-between h-full">
                <div className="space-y-3">
                  <div className="w-10 h-10 rounded-xl bg-stone-100 border border-slate-200 flex items-center justify-center text-slate-800">
                    <Compass className="w-5 h-5" />
                  </div>
                  <h2 className="text-base font-bold text-slate-900">
                    {t.heroFeature2Title}
                  </h2>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {t.heroFeature2Desc}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setActivePage("guide")}
                  className="mt-4 min-h-[44px] inline-flex items-center gap-2 text-xs font-bold text-teal-800 hover:text-orange-600 cursor-pointer"
                >
                  <span>{t.openGuideCta}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </section>

            {/* How It Works 3-Step Strip */}
            <section className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-6 space-y-4">
              <h2 className="text-base font-bold text-slate-900">{t.landingHowTitle}</h2>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-stretch">
                {[
                  { title: t.landingStep1Title, desc: t.landingStep1Desc },
                  { title: t.landingStep2Title, desc: t.landingStep2Desc },
                  { title: t.landingStep3Title, desc: t.landingStep3Desc },
                ].map((step) => (
                  <div
                    key={step.title}
                    className="rounded-xl bg-stone-50 border border-slate-200 p-4 space-y-2 h-full"
                  >
                    <h3 className="text-sm font-bold text-teal-900">{step.title}</h3>
                    <p className="text-xs text-slate-600 leading-relaxed">{step.desc}</p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        ) : activePage === "planner" ? (
          /* ================= ROUTE PLANNER PAGE ================= */
          <div className="space-y-6">
            {/* Top Row: Form + Disruptions (Left) & OpenStreetMap (Right) */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-stretch">
              {/* Left Column: Grouped Inputs + Disruptions */}
              <div className="lg:col-span-5 space-y-6 min-w-0">
              <form
                onSubmit={handleSubmit}
                className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6 space-y-4"
              >
                {/* Group 1: Metro Station Journey Box (Single source of truth: METRO_LINES) */}
                <div className="rounded-xl bg-stone-50 border border-slate-200 p-4 space-y-3">
                  <StationDropdown
                    id="source-station-select"
                    label={t.sourceStationLabel}
                    value={sourceUid}
                    tabs={metroTabs}
                    onChange={handleSourceChange}
                    searchPlaceholder="Search source station (From)"
                  />

                  {sourceEntry?.backendStation?.platforms?.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        {t.stationPlatformsLabel}:
                      </span>
                      {sourceEntry.backendStation.platforms.map((p) => (
                        <span
                          key={`src-${p.id}`}
                          className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-semibold text-slate-700"
                        >
                          {p.id.toUpperCase()} → {p.towards}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex items-center gap-2">
                    <div className="h-px flex-1 bg-slate-200" />
                    <button
                      type="button"
                      onClick={handleSwapStations}
                      className="min-h-[40px] inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-white border border-slate-200 hover:bg-stone-100 text-xs font-semibold text-slate-700 cursor-pointer"
                    >
                      <ArrowUpDown className="w-3.5 h-3.5 text-teal-700" />
                      <span>{t.swapStations}</span>
                    </button>
                    <div className="h-px flex-1 bg-slate-200" />
                  </div>

                  <StationDropdown
                    id="dest-station-select"
                    label={t.destinationStationLabel}
                    value={destUid}
                    tabs={metroTabs}
                    onChange={handleDestStationChange}
                    searchPlaceholder="Search destination station (To)"
                  />

                  {destEntry?.backendStation?.platforms?.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                        {t.stationPlatformsLabel}:
                      </span>
                      {destEntry.backendStation.platforms.map((p) => (
                        <span
                          key={`dst-${p.id}`}
                          className="px-2 py-0.5 rounded-md bg-white border border-slate-200 text-[11px] font-semibold text-slate-700"
                        >
                          {p.id.toUpperCase()} → {p.towards}
                        </span>
                      ))}
                    </div>
                  )}
                </div>

                {/* Time of Day */}
                <div>
                  <label
                    htmlFor="time-band-select"
                    className="block text-xs font-semibold text-slate-700 mb-1.5"
                  >
                    {t.timeBandLabel}
                  </label>
                  <select
                    id="time-band-select"
                    value={timeBand}
                    onChange={(e) => handleTimeBandChange(e.target.value)}
                    className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-stone-50 text-sm font-medium text-slate-900 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                  >
                    {timeBands.map((band) => (
                      <option key={band} value={band}>
                        {formatTimeBand(band, t)}
                      </option>
                    ))}
                  </select>
                </div>

                {/* Group 2: Keyword + AI Place Identifier */}
                <div className="space-y-2">
                  <label
                    htmlFor="destination-query"
                    className="block text-xs font-semibold text-slate-700"
                  >
                    {t.queryLabel}
                  </label>
                  <div className="flex flex-col sm:flex-row gap-2">
                    <div className="relative flex-1 min-w-0">
                      <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="destination-query"
                        type="text"
                        value={query}
                        onChange={(e) => {
                          const val = e.target.value;
                          setQuery(val);
                          if (!val.trim() || selectedMapPlace) {
                            setSelectedMapPlace(null);
                          }
                        }}
                        placeholder={t.queryPlaceholder}
                        className="w-full min-h-[44px] pl-9 pr-9 rounded-xl border border-slate-200 bg-stone-50 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
                      />
                      {(query || selectedMapPlace) && (
                        <button
                          type="button"
                          onClick={handleClearDestinationPlace}
                          aria-label="Clear destination place"
                          title="Clear destination place"
                          className="absolute right-2 top-1/2 -translate-y-1/2 w-7 h-7 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-200/70 flex items-center justify-center cursor-pointer"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={handleIdentifyPlaces}
                      disabled={identifyingPlaces}
                      className="min-h-[44px] px-4 rounded-xl border border-orange-300 bg-orange-50 hover:bg-orange-100 text-orange-900 text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer shrink-0 disabled:opacity-60"
                    >
                      <Sparkles className="w-4 h-4 text-orange-600 shrink-0" />
                      <span>{identifyingPlaces ? t.identifyingBtn : t.identifyBtn}</span>
                    </button>
                  </div>

                  {/* AI + Keyword Identified Suggestions */}
                  {placeSuggestions.length > 0 && (
                    <div className="rounded-xl border border-teal-200 bg-teal-50/60 p-3 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-xs font-bold text-teal-900">
                          {t.suggestionsHeading}
                        </p>
                        {suggestionsSource && (
                          <span className="text-[11px] font-bold uppercase text-orange-700">
                            {suggestionsSource === "gemini"
                              ? t.sourceGemini
                              : t.sourceFallback}
                          </span>
                        )}
                      </div>
                      <div className="space-y-2">
                        {placeSuggestions.map((item, idx) => (
                          <button
                            key={`${item.label}-${idx}`}
                            type="button"
                            onClick={() => handleSelectSuggestion(item)}
                            className="w-full min-h-[44px] text-left bg-white hover:bg-orange-50 border border-slate-200 hover:border-orange-300 rounded-xl p-3 transition-colors cursor-pointer"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-bold text-slate-900 flex items-center gap-2">
                                <MapPin className="w-4 h-4 text-orange-600 shrink-0" />
                                {item.label}
                              </span>
                              {item.matched_station && (
                                <span className="text-[11px] font-semibold px-2 py-0.5 rounded bg-teal-50 text-teal-800 border border-teal-200 shrink-0">
                                  {item.matched_station}
                                </span>
                              )}
                            </div>
                            {item.reason && (
                              <p className="text-xs text-slate-500 mt-1 pl-6">
                                {item.reason}
                              </p>
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={loadingRecommend}
                  className="w-full min-h-[44px] rounded-xl bg-teal-800 hover:bg-teal-900 disabled:opacity-60 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                >
                  <Zap className="w-4 h-4 text-orange-400 shrink-0" />
                  <span>{loadingRecommend ? t.searching : t.submit}</span>
                </button>
              </form>

              {/* Group 3: Simulate Disruption Toggles */}
              <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6 space-y-4">
                <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-orange-700">
                  <ShieldAlert className="w-4 h-4 shrink-0" />
                  <span>{t.simulateDisruption}</span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-stretch">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={autoUnavailable}
                    onClick={handleToggleAutoUnavailable}
                    className={`min-h-[44px] flex items-center justify-between gap-2 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      autoUnavailable
                        ? "bg-orange-50 border-orange-400 text-orange-950"
                        : "bg-stone-50 border-slate-200 text-slate-700 hover:bg-stone-100"
                    }`}
                  >
                    <span className="text-xs font-semibold">{t.autoUnavailable}</span>
                    <span
                      className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                        autoUnavailable
                          ? "bg-orange-500 justify-end"
                          : "bg-slate-300 justify-start"
                      }`}
                    >
                      <span className="w-5 h-5 rounded-full bg-white shadow-sm" />
                    </span>
                  </button>

                  <button
                    type="button"
                    role="switch"
                    aria-checked={Boolean(closedExitId)}
                    onClick={handleToggleExitClosed}
                    className={`min-h-[44px] flex items-center justify-between gap-2 p-3 rounded-xl border text-left transition-colors cursor-pointer ${
                      closedExitId
                        ? "bg-orange-50 border-orange-400 text-orange-950"
                        : "bg-stone-50 border-slate-200 text-slate-700 hover:bg-stone-100"
                    }`}
                  >
                    <div className="min-w-0">
                      <span className="block text-xs font-semibold">
                        {t.exitClosed}
                        {closedExitId ? ` (${closedExitId})` : ""}
                      </span>
                      <span className="block text-[11px] text-slate-500 leading-snug">
                        {t.exitClosedHint}
                      </span>
                    </div>
                    <span
                      className={`w-10 h-6 rounded-full p-0.5 transition-colors shrink-0 flex items-center ${
                        closedExitId
                          ? "bg-orange-500 justify-end"
                          : "bg-slate-300 justify-start"
                      }`}
                    >
                      <span className="w-5 h-5 rounded-full bg-white shadow-sm" />
                    </span>
                  </button>
                </div>
              </section>
            </div>

              {/* Right Column: OpenStreetMap */}
              <div className="lg:col-span-7 min-w-0">
                <Suspense fallback={<InputSkeleton />}>
                  <MapPicker
                    sourceStation={sourceStation}
                    destinationStation={destinationStation}
                    selectedPlace={selectedMapPlace}
                    selectedMode={
                      selectedMode ||
                      result?.top_pick?.mode ||
                      (autoUnavailable ? "feeder_bus" : "auto_rickshaw")
                    }
                    onLastMileDistanceChange={setLastMileKm}
                    onSelectPlace={handleMapSelectPlace}
                    t={t}
                  />
                </Suspense>
              </div>
            </div>

            {/* Full-Width Results / Empty State Row */}
            {recommendError && (
              <div
                role="alert"
                className="bg-rose-50 border border-rose-200 text-rose-900 rounded-2xl p-4 flex items-start gap-3 text-sm"
              >
                <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
                <span>{recommendError}</span>
              </div>
            )}

            {loadingRecommend ? (
              <ResultSkeleton />
            ) : result ? (
              <Suspense fallback={<ResultSkeleton />}>
                <ResultCards
                  result={result}
                  t={t}
                  language={language}
                  selectedMode={selectedMode}
                  onSelectMode={setSelectedMode}
                />
              </Suspense>
            ) : (
              !recommendError && (
                <div className="bg-white rounded-2xl border border-dashed border-slate-300 p-6 text-center space-y-2">
                  <p className="text-sm font-bold text-slate-900">
                    {t.emptyStateTitle}
                  </p>
                  <p className="text-xs text-slate-500 leading-relaxed max-w-md mx-auto">
                    {t.emptyStateBody}
                  </p>
                </div>
              )
            )}
          </div>
        ) : activePage === "assistant" ? (
          /* ================= VOICE ASSISTANT PAGE ================= */
          <Suspense fallback={<InputSkeleton />}>
            <VoiceAssistant
              language={language}
              t={t}
              stations={stations}
              sourceStationId={sourceStationId}
              destinationStation={destinationStation}
              timeBand={timeBand}
              autoUnavailable={autoUnavailable}
              closedExitId={closedExitId}
              activeRoute={result}
              onOpenRouteInPlanner={handleOpenRouteFromAssistant}
            />
          </Suspense>
        ) : (
          /* ================= PUNE METRO MAP PAGE ================= */
          <Suspense fallback={<InputSkeleton />}>
            <MetroMap t={t} />
          </Suspense>
        )}
      </main>

      {/* Official Pune Metro WhatsApp Ticket Booking Button */}
      <a
        href="https://wa.me/919420101990?text=Hi"
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Book Pune Metro Ticket on WhatsApp"
        title="Book Pune Metro Ticket on WhatsApp"
        className="fixed bottom-5 right-5 z-40 w-14 h-14 rounded-full bg-[#25D366] hover:bg-[#1ebe5d] text-white shadow-lg flex items-center justify-center transition-transform hover:scale-105 focus:outline-none focus:ring-4 focus:ring-emerald-300"
      >
        <svg
          viewBox="0 0 32 32"
          className="w-7 h-7 fill-current"
          aria-hidden="true"
        >
          <path d="M16.004 3C8.832 3 3 8.832 3 16.004c0 2.523.726 4.982 2.1 7.105L3.67 28.33l5.37-1.408A12.94 12.94 0 0 0 16.004 29C23.172 29 29 23.172 29 16.004 29 8.832 23.172 3 16.004 3zm0 23.62c-2.164 0-4.287-.582-6.137-1.682l-.44-.262-3.187.836.85-3.106-.286-.454A10.57 10.57 0 0 1 5.38 16.004C5.38 10.147 10.147 5.38 16.004 5.38c5.853 0 10.62 4.767 10.62 10.624 0 5.853-4.767 10.616-10.62 10.616zm5.825-7.954c-.32-.16-1.89-.932-2.183-1.038-.293-.107-.506-.16-.72.16-.213.32-.825 1.038-1.012 1.252-.186.213-.373.24-.693.08-.32-.16-1.35-.498-2.572-1.588-.95-.847-1.592-1.893-1.778-2.213-.187-.32-.02-.493.14-.652.144-.143.32-.373.48-.56.16-.186.213-.32.32-.533.106-.213.053-.4-.027-.56-.08-.16-.72-1.733-.986-2.372-.26-.624-.524-.54-.72-.55h-.613c-.213 0-.56.08-.853.4-.293.32-1.12 1.093-1.12 2.666 0 1.573 1.146 3.093 1.306 3.306.16.213 2.256 3.445 5.465 4.83.763.33 1.358.526 1.822.674.766.243 1.463.209 2.014.127.614-.092 1.89-.773 2.156-1.52.267-.746.267-1.386.187-1.52-.08-.133-.293-.213-.613-.373z" />
        </svg>
      </a>
    </div>
  );
}
