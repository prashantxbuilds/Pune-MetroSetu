import { useCallback, useEffect, useRef, useState } from "react";

const GEO_OPTIONS = {
  enableHighAccuracy: true,
  maximumAge: 1000,
  timeout: 10000,
};

function formatGeoError(err) {
  if (!err) return "Unable to access your location.";
  if (err.code === 1) {
    return "Location permission was denied. Please allow location access to start navigation.";
  }
  if (err.code === 2) {
    return "GPS signal is currently unavailable. Please move to an open area and try again.";
  }
  if (err.code === 3) {
    return "Location request timed out. Please check your GPS and try again.";
  }
  return "Unable to access your location. Please check your GPS settings and try again.";
}

export function useLiveLocation() {
  const [location, setLocation] = useState(null);
  const [isTracking, setIsTracking] = useState(false);
  const [isRequesting, setIsRequesting] = useState(false);
  const [error, setError] = useState("");

  const watchIdRef = useRef(null);
  const wakeLockRef = useRef(null);
  const isTrackingRef = useRef(false);

  const releaseWakeLock = useCallback(async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
      } catch {
        // Ignore release errors if already released
      }
      wakeLockRef.current = null;
    }
  }, []);

  const requestWakeLock = useCallback(async () => {
    if (typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    try {
      wakeLockRef.current = await navigator.wakeLock.request("screen");
    } catch {
      // Wake lock may be unavailable on unsupported browsers or low-battery mode
    }
  }, []);

  const stopTracking = useCallback(() => {
    if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }
    isTrackingRef.current = false;
    setIsTracking(false);
    setIsRequesting(false);
    setLocation(null);
    releaseWakeLock();
  }, [releaseWakeLock]);

  const startTracking = useCallback(() => {
    setError("");
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      setError("Geolocation is not supported by your browser.");
      return Promise.resolve(false);
    }

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    setIsRequesting(true);

    return new Promise((resolve) => {
      let settled = false;

      watchIdRef.current = navigator.geolocation.watchPosition(
        (pos) => {
          const nextLoc = {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracy: pos.coords.accuracy ?? 20,
            heading: pos.coords.heading,
            speed: pos.coords.speed,
            timestamp: pos.timestamp || Date.now(),
          };
          setLocation(nextLoc);
          setError("");

          if (!settled) {
            settled = true;
            isTrackingRef.current = true;
            setIsRequesting(false);
            setIsTracking(true);
            requestWakeLock();
            resolve(true);
          }
        },
        (err) => {
          const msg = formatGeoError(err);
          setError(msg);
          if (!settled) {
            settled = true;
            stopTracking();
            resolve(false);
          } else if (err?.code === 1) {
            stopTracking();
          }
        },
        GEO_OPTIONS
      );
    });
  }, [requestWakeLock, stopTracking]);

  // Re-acquire Wake Lock when returning to a visible tab during navigation
  useEffect(() => {
    const handleVisibility = () => {
      if (document.visibilityState === "visible" && isTrackingRef.current) {
        requestWakeLock();
      }
    };
    document.addEventListener("visibilitychange", handleVisibility);
    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
    };
  }, [requestWakeLock]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== "undefined" && navigator.geolocation) {
        navigator.geolocation.clearWatch(watchIdRef.current);
      }
      releaseWakeLock();
    };
  }, [releaseWakeLock]);

  return {
    location,
    isTracking,
    isRequesting,
    error,
    clearError: () => setError(""),
    startTracking,
    stopTracking,
  };
}
