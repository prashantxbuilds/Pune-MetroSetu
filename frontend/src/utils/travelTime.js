export const MODE_SPEED_KMH = {
  auto_rickshaw: 20,
  feeder_bus: 12,
  walk: 4.8,
};

export const MODE_BOARDING_MIN = {
  auto_rickshaw: 1,
  feeder_bus: 1,
  walk: 0,
};

export function haversineKm(lat1, lng1, lat2, lng2) {
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a)));
}

export function estimateLastMileMinutes(mode, distKm) {
  if (distKm == null || !Number.isFinite(distKm) || distKm <= 0) return 0;
  const speed = MODE_SPEED_KMH[mode] ?? 18;
  const boarding = MODE_BOARDING_MIN[mode] ?? 0;
  const raw = (distKm / speed) * 60 + boarding;
  return mode === "walk" ? Math.max(1, Math.round(raw)) : Math.max(2, Math.round(raw));
}

export function computeAllModeMinutes(distKm) {
  return {
    auto_rickshaw: estimateLastMileMinutes("auto_rickshaw", distKm),
    feeder_bus: estimateLastMileMinutes("feeder_bus", distKm),
    walk: estimateLastMileMinutes("walk", distKm),
  };
}
