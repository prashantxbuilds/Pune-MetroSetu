import { useEffect, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bus,
  CarFront,
  Clock,
  Compass,
  DoorOpen,
  Footprints,
  Sparkles,
  TrainFront,
  Users,
  Volume2,
  VolumeX,
} from "lucide-react";
import { formatModeName } from "../i18n";
import { isTtsSupported, speakWithBestVoice, stopSpeech } from "../utils/speech";

const CROWD_STYLES = {
  low: {
    pill: "bg-emerald-100 text-emerald-800 border-emerald-200",
    dot: "bg-emerald-500",
  },
  medium: {
    pill: "bg-amber-100 text-amber-800 border-amber-200",
    dot: "bg-amber-500",
  },
  high: {
    pill: "bg-rose-100 text-rose-800 border-rose-200",
    dot: "bg-rose-500",
  },
};

const BREAKDOWN_ITEMS = [
  { key: "exit_walk_min", color: "bg-teal-600", dot: "bg-teal-600" },
  { key: "crowd_delay_min", color: "bg-orange-500", dot: "bg-orange-500" },
  { key: "transport_wait_min", color: "bg-amber-400", dot: "bg-amber-400" },
  { key: "transfer_time_min", color: "bg-cyan-500", dot: "bg-cyan-500" },
];

function ModeIcon({ mode, className = "w-5 h-5" }) {
  if (mode === "feeder_bus") return <Bus className={className} />;
  if (mode === "walk") return <Footprints className={className} />;
  return <CarFront className={className} />;
}

export function ResultCards({ result, t, language = "en", selectedMode, onSelectMode }) {
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    setSpeaking(false);
    stopSpeech();
    return () => {
      stopSpeech();
    };
  }, [result]);

  if (!result) return null;

  const {
    source_station: sourceStation,
    stops_count: stopsCount,
    station,
    destination,
    platform,
    exit,
    crowd_advisory: crowdAdvisory,
    options = [],
    top_pick: topPick,
    buffer,
    alternate,
    explanation,
  } = result;

  const ttsSupported = isTtsSupported();

  const handleToggleSpeak = () => {
    if (!ttsSupported || !explanation) return;
    if (speaking) {
      stopSpeech();
      setSpeaking(false);
      return;
    }
    speakWithBestVoice(explanation, language, {
      onStart: () => setSpeaking(true),
      onEnd: () => setSpeaking(false),
      onError: () => setSpeaking(false),
    });
  };

  const crowdStyle = CROWD_STYLES[crowdAdvisory?.level] || CROWD_STYLES.low;
  const activeOption =
    (selectedMode && options.find((o) => o.mode === selectedMode)) ||
    topPick ||
    options[0] ||
    null;
  const activeMode = activeOption?.mode || null;
  const baseBreakdown = buffer?.breakdown || {};
  const breakdown = activeOption
    ? {
        exit_walk_min: baseBreakdown.exit_walk_min ?? exit?.walk_min ?? 0,
        crowd_delay_min: baseBreakdown.crowd_delay_min ?? crowdAdvisory?.delay_min ?? 0,
        transport_wait_min: activeOption.mode === "walk" ? 0 : activeOption.wait_min ?? 0,
        transfer_time_min: activeOption.time_min ?? 0,
      }
    : baseBreakdown;
  const totalBuffer =
    (breakdown.exit_walk_min || 0) +
    (breakdown.crowd_delay_min || 0) +
    (breakdown.transport_wait_min || 0) +
    (breakdown.transfer_time_min || 0);
  const breakdownLabel = (key) => {
    if (key === "transfer_time_min" && activeMode === "walk") {
      return formatModeName("walk", t);
    }
    return t.breakdown[key];
  };

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
      {/* Alternate Route Banner (full-width when disruptions apply) */}
      {alternate && (
        <section className="lg:col-span-12 bg-gradient-to-br from-orange-50 to-amber-50 rounded-2xl border-2 border-orange-300 shadow-sm p-4 sm:p-6 space-y-3">
          <div className="flex items-center gap-2 text-orange-900">
            <AlertTriangle className="w-5 h-5 text-orange-600 shrink-0" />
            <h3 className="text-base font-bold">{t.alternateRouteTitle}</h3>
          </div>
          <p className="text-sm text-orange-950 font-medium">{alternate.reason}</p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
            <div className="bg-white/90 rounded-xl border border-orange-200 p-3">
              <p className="text-[11px] font-semibold uppercase text-orange-700">
                {t.alternateExitLabel}
              </p>
              <p className="text-sm font-bold text-slate-900 break-words">
                {alternate.exit?.name}
              </p>
              <p className="text-xs text-slate-600">
                {alternate.exit?.walk_min} {t.minutesShort} {t.walkFromPlatform}
              </p>
            </div>
            {alternate.transport && (
              <div className="bg-white/90 rounded-xl border border-orange-200 p-3">
                <p className="text-[11px] font-semibold uppercase text-orange-700">
                  {t.alternateTransportLabel}
                </p>
                <div className="flex items-center gap-1.5 text-sm font-bold text-slate-900">
                  <ModeIcon mode={alternate.transport.mode} className="w-4 h-4 text-orange-600" />
                  <span>{formatModeName(alternate.transport.mode, t)}</span>
                </div>
                <p className="text-xs text-slate-600">
                  {alternate.transport.time_min + alternate.transport.wait_min} {t.minutesShort} ·{" "}
                  {alternate.transport.cost_inr === 0
                    ? t.freeLabel
                    : `₹${alternate.transport.cost_inr}`}
                </p>
              </div>
            )}
          </div>
        </section>
      )}

      {/* Left Column: Destination, Platform & Exit + Transfer Buffer */}
      <div className="lg:col-span-6 space-y-6 min-w-0">
        {/* Destination header + Metro Journey Strip + Crowd Badge */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6 space-y-4">
        {sourceStation?.name && (
          <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-teal-900 bg-stone-50 border border-slate-200 rounded-xl px-3 py-2">
            <span>{sourceStation.name}</span>
            <ArrowRight className="w-3.5 h-3.5 text-orange-600 shrink-0" />
            <span>{station?.name}</span>
            {stopsCount != null && (
              <span className="ml-auto text-[11px] font-bold text-teal-800 bg-teal-50 border border-teal-200 px-2 py-0.5 rounded-full">
                {stopsCount === 0
                  ? t.sameStationLabel
                  : `${stopsCount} ${stopsCount === 1 ? t.stopLabel : t.stopsLabel}`}
              </span>
            )}
          </div>
        )}

        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-xs font-medium uppercase tracking-wide text-teal-700">
              {station?.name}
            </p>
            <h2 className="text-lg font-bold text-slate-900 break-words">
              {destination?.name}
            </h2>
            {destination?.distance_km != null && (
              <p className="text-xs text-slate-500">
                {destination.distance_km} {t.distanceLabel}
              </p>
            )}
          </div>

          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-semibold border shrink-0 ${crowdStyle.pill}`}
          >
            <span className={`w-2 h-2 rounded-full ${crowdStyle.dot}`} />
            <Users className="w-3.5 h-3.5" />
            <span>
              {t.crowdLabel}: {t.crowdLevels[crowdAdvisory?.level] || crowdAdvisory?.level}
            </span>
            <span className="opacity-75">
              (+{crowdAdvisory?.delay_min ?? 0} {t.minutesShort})
            </span>
          </span>
        </div>

        {/* Platform + Exit grid */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 items-stretch">
          <div className="rounded-xl bg-teal-50/70 border border-teal-100 p-3.5 min-w-0 flex flex-col justify-between">
            <div className="flex items-center gap-1.5 text-xs font-semibold text-teal-800 mb-1.5">
              <TrainFront className="w-4 h-4 shrink-0" />
              <span>{t.platformLabel}</span>
            </div>
            <div className="flex items-baseline gap-2 flex-wrap">
              <span className="text-xl font-bold text-teal-950 uppercase">
                {platform?.id}
              </span>
              <span className="text-sm text-teal-900 flex items-center gap-1 min-w-0 break-words">
                <Compass className="w-3.5 h-3.5 shrink-0 text-teal-700" />
                {t.towardsLabel}: <strong className="font-semibold">{platform?.towards}</strong>
              </span>
            </div>
          </div>

          <div className="rounded-xl bg-orange-50/70 border border-orange-100 p-3.5 min-w-0 flex flex-col justify-between">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-orange-800">
                <DoorOpen className="w-4 h-4 shrink-0" />
                <span>{t.exitLabel}</span>
              </span>
              <span
                className={`text-[11px] font-semibold px-2 py-0.5 rounded-full shrink-0 ${
                  exit?.is_best_exit
                    ? "bg-teal-100 text-teal-800"
                    : "bg-orange-200 text-orange-900"
                }`}
              >
                {exit?.is_best_exit ? t.bestExitBadge : t.alternateExitBadge}
              </span>
            </div>
            <div className="flex items-baseline gap-2 flex-wrap">
              {exit?.id && (
                <span className="text-lg font-extrabold text-orange-900 shrink-0">
                  Gate {exit.id}
                </span>
              )}
              <p className="text-sm font-bold text-slate-900 break-words">
                {exit?.name}
              </p>
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-600">
              <span>
                {exit?.walk_min} {t.minutesShort} {t.walkFromPlatform}
              </span>
              <span className="font-medium text-teal-800">
                {exit?.has_lift ? t.liftAvailable : t.noLift}
              </span>
            </div>
          </div>
        </div>

        {crowdAdvisory?.message && (
          <p className="text-xs text-slate-600 bg-slate-50 rounded-xl p-3 border border-slate-100">
            {crowdAdvisory.message}
          </p>
        )}
      </section>

      {/* Transfer Buffer Card with Breakdown Bar */}
      <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Clock className="w-4 h-4 text-teal-700 shrink-0" />
            <h3 className="text-base font-bold text-slate-900">{t.bufferTitle}</h3>
          </div>
          <span className="text-lg font-extrabold text-teal-800">
            {totalBuffer} {t.minutesShort}
          </span>
        </div>

        {/* Stacked progress bar */}
        <div
          className="w-full h-3.5 rounded-full bg-slate-100 overflow-hidden flex"
          role="img"
          aria-label={t.totalBuffer}
        >
          {BREAKDOWN_ITEMS.map((item) => {
            const val = breakdown[item.key] || 0;
            if (val <= 0 || totalBuffer <= 0) return null;
            const pct = (val / totalBuffer) * 100;
            return (
              <div
                key={item.key}
                style={{ width: `${pct}%` }}
                className={`${item.color} h-full transition-all duration-300`}
                title={`${breakdownLabel(item.key)}: ${val} ${t.minutesShort}`}
              />
            );
          })}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          {BREAKDOWN_ITEMS.map((item) => {
            const val = breakdown[item.key] ?? 0;
            return (
              <div
                key={item.key}
                className="flex items-center justify-between gap-2 bg-slate-50 rounded-xl p-3 border border-slate-100"
              >
                <span className="flex items-center gap-2 text-slate-600 min-w-0">
                  <span className={`w-2.5 h-2.5 rounded-full shrink-0 ${item.dot}`} />
                  <span className="break-words">{breakdownLabel(item.key)}</span>
                </span>
                <span className="font-bold text-slate-900 shrink-0">
                  {val} {t.minutesShort}
                </span>
              </div>
            );
          })}
        </div>
      </section>
      </div>

      {/* Right Column: Last-Mile Options */}
      <div className="lg:col-span-6 space-y-6 min-w-0">
        {/* Last-Mile Options */}
        <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6 space-y-4">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-bold text-slate-900">{t.lastMileTitle}</h3>
        </div>

        {options.length === 0 ? (
          <p className="text-sm text-slate-600 bg-slate-50 rounded-xl p-3 border border-slate-200">
            {t.noOptionsAvailable}
          </p>
        ) : (
          <div className="space-y-2.5">
            {options.map((opt, idx) => {
              const isTop = topPick && opt.mode === topPick.mode && idx === 0;
              const isSelected = activeOption && opt.mode === activeOption.mode;
              const isWalk = opt.mode === "walk";
              const waitMin = isWalk ? 0 : opt.wait_min;
              const totalOptTime = opt.time_min + waitMin;
              return (
                <button
                  type="button"
                  key={`${opt.mode}-${idx}`}
                  onClick={() => onSelectMode?.(opt.mode)}
                  aria-pressed={isSelected}
                  className={`w-full text-left rounded-xl p-3 border transition-colors cursor-pointer ${
                    isSelected
                      ? "bg-teal-50/80 border-teal-500 ring-1 ring-teal-500/30"
                      : "bg-slate-50/60 border-slate-200 hover:border-teal-300"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      <div
                        className={`p-2 rounded-xl shrink-0 ${
                          isSelected
                            ? "bg-teal-600 text-white"
                            : "bg-white text-slate-700 border border-slate-200"
                        }`}
                      >
                        <ModeIcon mode={opt.mode} className="w-4 h-4" />
                      </div>
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-sm text-slate-900">
                            {formatModeName(opt.mode, t)}
                          </span>
                          {isTop && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-bold bg-orange-500 text-white">
                              <Sparkles className="w-3 h-3" />
                              {t.topPickBadge}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          {isWalk
                            ? `${opt.time_min} ${t.minutesShort} ${formatModeName("walk", t).toLowerCase()}`
                            : `${opt.time_min} ${t.minutesShort} ${t.rideLabel} + ${waitMin} ${t.minutesShort} ${t.waitLabel}`}
                        </p>
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <p className="text-sm font-bold text-slate-900">
                        {opt.cost_inr === 0 ? t.freeLabel : `₹${opt.cost_inr}`}
                      </p>
                      <p className="text-xs font-medium text-teal-800">
                        {totalOptTime} {t.minutesShort}
                      </p>
                    </div>
                  </div>

                  <div className="mt-2 pt-2 border-t border-slate-200/70 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                    <span>
                      {t.availabilityLabel}:{" "}
                      <strong className="text-slate-800">
                        {t.availabilityLevels?.[opt.availability] || opt.availability}
                      </strong>
                    </span>
                    <span className="font-semibold text-teal-700">
                      {t.scoreLabel}: {opt.score}
                    </span>
                  </div>
                </button>
              );
            })}
          </div>
        )}
      </section>
      </div>

      {/* Short Route Summary with Voice Read-Aloud Button */}
      {explanation && (
        <section className="lg:col-span-12 bg-teal-900 text-white rounded-2xl shadow-sm p-4 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="space-y-1.5 min-w-0">
            <h3 className="text-xs font-bold uppercase tracking-wider text-orange-300">
              {t.explanationTitle}
            </h3>
            <p className="text-sm leading-relaxed text-teal-50">{explanation}</p>
          </div>
          {ttsSupported && (
            <button
              type="button"
              onClick={handleToggleSpeak}
              className={`w-full sm:w-auto min-h-[44px] px-4 py-2 rounded-xl text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer shrink-0 ${
                speaking
                  ? "bg-orange-500 hover:bg-orange-600 text-white"
                  : "bg-teal-800 hover:bg-teal-700 text-white border border-teal-600"
              }`}
            >
              {speaking ? (
                <>
                  <VolumeX className="w-4 h-4 shrink-0" />
                  <span>{t.stopListeningSummary}</span>
                </>
              ) : (
                <>
                  <Volume2 className="w-4 h-4 text-orange-300 shrink-0" />
                  <span>{t.listenSummary}</span>
                </>
              )}
            </button>
          )}
        </section>
      )}
    </div>
  );
}
