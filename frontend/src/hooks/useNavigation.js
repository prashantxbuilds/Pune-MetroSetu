import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import nearestPointOnLine from "@turf/nearest-point-on-line";
import { lineString, point } from "@turf/helpers";

function toRad(deg) {
  return (deg * Math.PI) / 180;
}

function distanceMeters(lat1, lng1, lat2, lng2) {
  const R = 6371000;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function formatNavDistance(meters) {
  if (meters == null || Number.isNaN(meters)) return "0 m";
  if (meters < 1000) return `${Math.max(0, Math.round(meters))} m`;
  return `${(meters / 1000).toFixed(1)} km`;
}

function formatArrivalClock(remainingSeconds) {
  const arrival = new Date(Date.now() + Math.max(0, remainingSeconds) * 1000);
  return arrival.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

function speakInstruction(text, muted) {
  if (muted || !text || typeof window === "undefined" || !("speechSynthesis" in window)) {
    return;
  }
  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = "en-IN";
    utter.rate = 1.0;
    window.speechSynthesis.speak(utter);
  } catch {
    // Ignore speech errors
  }
}

export function useNavigation({ routeData, location, isActive, onArrive, onReroute }) {
  const [muted, setMuted] = useState(false);
  const [rerouting, setRerouting] = useState(false);
  const [arrived, setArrived] = useState(false);
  const [stepIndex, setStepIndex] = useState(0);

  const offRouteCountRef = useRef(0);
  const lastRerouteAtRef = useRef(0);
  const announcedMilestonesRef = useRef(new Set());
  const arrivedHandledRef = useRef(false);

  const routePoints = routeData?.points || [];
  const totalDistanceMeters = useMemo(() => {
    if (routePoints.length < 2) return 0;
    let sum = 0;
    for (let i = 0; i < routePoints.length - 1; i += 1) {
      sum += distanceMeters(
        routePoints[i][0],
        routePoints[i][1],
        routePoints[i + 1][0],
        routePoints[i + 1][1]
      );
    }
    return sum;
  }, [routePoints]);

  const totalDurationSeconds = Math.max(60, (routeData?.minutes || 5) * 60);

  const steps = useMemo(() => {
    if (routePoints.length < 2) return [];
    const fromName = routeData?.from || "Start";
    const toName = routeData?.to || "Destination";
    const list = [
      {
        id: "step-start",
        instruction: `Head towards ${toName}`,
        target: routePoints[routePoints.length - 1],
        turnType: "straight",
      },
      {
        id: "step-arrive",
        instruction: `Arrive at ${toName}`,
        target: routePoints[routePoints.length - 1],
        turnType: "arrive",
      },
    ];
    if (fromName && toName && routePoints.length > 2) {
      list.unshift({
        id: "step-board",
        instruction: `Continue from ${fromName} towards ${toName}`,
        target: routePoints[1],
        turnType: "straight",
      });
    }
    return list;
  }, [routePoints, routeData?.from, routeData?.to]);

  // Reset navigation state when navigation starts/stops
  useEffect(() => {
    if (!isActive) {
      offRouteCountRef.current = 0;
      lastRerouteAtRef.current = 0;
      announcedMilestonesRef.current = new Set();
      arrivedHandledRef.current = false;
      setRerouting(false);
      setArrived(false);
      setStepIndex(0);
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      return;
    }
    if (steps[0]?.instruction) {
      speakInstruction(steps[0].instruction, muted);
    }
  }, [isActive]); // eslint-disable-line react-hooks/exhaustive-deps

  // Snap live GPS onto route polyline using Turf.js nearestPointOnLine
  const navState = useMemo(() => {
    if (!isActive || routePoints.length < 2) {
      return {
        snappedPoint: null,
        passedCoords: [],
        remainingCoords: routePoints,
        remainingMeters: totalDistanceMeters,
        remainingSeconds: totalDurationSeconds,
        arrivalText: formatArrivalClock(totalDurationSeconds),
        distanceToLineMeters: 0,
        distanceToDestMeters: totalDistanceMeters,
      };
    }

    if (!location) {
      return {
        snappedPoint: routePoints[0],
        passedCoords: [],
        remainingCoords: routePoints,
        remainingMeters: totalDistanceMeters,
        remainingSeconds: totalDurationSeconds,
        arrivalText: formatArrivalClock(totalDurationSeconds),
        distanceToLineMeters: 0,
        distanceToDestMeters: totalDistanceMeters,
      };
    }

    const lineCoordsLngLat = routePoints.map(([lat, lng]) => [lng, lat]);
    const turfLine = lineString(lineCoordsLngLat);
    const turfPt = point([location.lng, location.lat]);
    const snapped = nearestPointOnLine(turfLine, turfPt, { units: "meters" });

    const [snapLng, snapLat] = snapped.geometry.coordinates;
    const snapLatLng = [snapLat, snapLng];
    const segIdx = Math.min(
      Math.max(0, snapped.properties.index ?? 0),
      routePoints.length - 2
    );
    const distToLine = snapped.properties.dist ?? 0;

    const passedCoords = [...routePoints.slice(0, segIdx + 1), snapLatLng];
    const remainingCoords = [snapLatLng, ...routePoints.slice(segIdx + 1)];

    let remMeters = 0;
    for (let i = 0; i < remainingCoords.length - 1; i += 1) {
      remMeters += distanceMeters(
        remainingCoords[i][0],
        remainingCoords[i][1],
        remainingCoords[i + 1][0],
        remainingCoords[i + 1][1]
      );
    }

    const destPt = routePoints[routePoints.length - 1];
    const distToDest = distanceMeters(location.lat, location.lng, destPt[0], destPt[1]);

    const ratio = totalDistanceMeters > 0 ? Math.min(1, remMeters / totalDistanceMeters) : 0;
    const remSeconds = Math.round(totalDurationSeconds * ratio);

    return {
      snappedPoint: snapLatLng,
      passedCoords,
      remainingCoords,
      remainingMeters: remMeters,
      remainingSeconds: remSeconds,
      arrivalText: formatArrivalClock(remSeconds),
      distanceToLineMeters: distToLine,
      distanceToDestMeters: distToDest,
    };
  }, [isActive, location, routePoints, totalDistanceMeters, totalDurationSeconds]);

  // Step advancement, arrival detection, off-route rerouting, and voice milestones
  useEffect(() => {
    if (!isActive || !location || routePoints.length < 2) return;

    // 1. Check arrival (within 30m of destination)
    if (navState.distanceToDestMeters <= 30 && !arrivedHandledRef.current) {
      arrivedHandledRef.current = true;
      setArrived(true);
      const msg = `You have arrived at ${routeData?.to || "your destination"}.`;
      speakInstruction(msg, muted);
      const timer = setTimeout(() => {
        onArrive?.();
      }, 2200);
      return () => clearTimeout(timer);
    }

    // 2. Step advancement (within 30m of current step target)
    const activeStep = steps[stepIndex];
    if (activeStep && stepIndex < steps.length - 1) {
      const dStep = distanceMeters(
        location.lat,
        location.lng,
        activeStep.target[0],
        activeStep.target[1]
      );
      if (dStep <= 30) {
        const nextIdx = stepIndex + 1;
        setStepIndex(nextIdx);
        if (steps[nextIdx]?.instruction) {
          speakInstruction(steps[nextIdx].instruction, muted);
        }
      }
    }

    // 3. Voice milestones (500m, 200m)
    const rem = navState.remainingMeters;
    if (rem <= 500 && rem > 250 && !announcedMilestonesRef.current.has("500")) {
      announcedMilestonesRef.current.add("500");
      speakInstruction(`In 500 meters, ${routeData?.to || "destination"}`, muted);
    } else if (rem <= 200 && rem > 40 && !announcedMilestonesRef.current.has("200")) {
      announcedMilestonesRef.current.add("200");
      speakInstruction(`In 200 meters, ${routeData?.to || "destination"}`, muted);
    }

    // 4. Off-route detection (>40m for 2+ consecutive GPS updates, min 5s cooldown)
    if (navState.distanceToLineMeters > 40) {
      offRouteCountRef.current += 1;
      const now = Date.now();
      if (
        offRouteCountRef.current >= 2 &&
        now - lastRerouteAtRef.current >= 5000 &&
        onReroute
      ) {
        lastRerouteAtRef.current = now;
        offRouteCountRef.current = 0;
        setRerouting(true);
        speakInstruction("Rerouting", muted);
        Promise.resolve(onReroute(location)).finally(() => {
          setRerouting(false);
        });
      }
    } else {
      offRouteCountRef.current = 0;
    }
  }, [
    isActive,
    location,
    navState.distanceToDestMeters,
    navState.distanceToLineMeters,
    navState.remainingMeters,
    routePoints.length,
    routeData?.to,
    steps,
    stepIndex,
    muted,
    onArrive,
    onReroute,
  ]);

  const toggleMute = useCallback(() => {
    setMuted((prev) => {
      const next = !prev;
      if (next && typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
      return next;
    });
  }, []);

  const currentStep = arrived
    ? {
        instruction: `You have arrived at ${routeData?.to || "your destination"}`,
        turnType: "arrive",
      }
    : rerouting
    ? { instruction: "Rerouting...", turnType: "reroute" }
    : steps[stepIndex] || {
        instruction: `Head towards ${routeData?.to || "destination"}`,
        turnType: "straight",
      };

  return {
    ...navState,
    currentStep,
    rerouting,
    arrived,
    muted,
    toggleMute,
  };
}
