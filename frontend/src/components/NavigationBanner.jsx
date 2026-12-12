import { ArrowUp, Flag, RefreshCw, Volume2, VolumeX } from "lucide-react";
import { formatNavDistance } from "../hooks/useNavigation";

function StepIcon({ turnType, rerouting }) {
  if (rerouting || turnType === "reroute") {
    return <RefreshCw className="w-5 h-5 animate-spin shrink-0" />;
  }
  if (turnType === "arrive") {
    return <Flag className="w-5 h-5 shrink-0" />;
  }
  return <ArrowUp className="w-5 h-5 shrink-0" />;
}

export function NavigationBanner({
  currentStep,
  remainingMeters,
  rerouting,
  muted,
  onToggleMute,
}) {
  return (
    <div className="pointer-events-auto bg-teal-900 text-white rounded-2xl shadow-lg border border-teal-700 p-3 flex items-center justify-between gap-3">
      <div className="flex items-center gap-3 min-w-0">
        <div className="w-10 h-10 rounded-xl bg-teal-800 border border-teal-600 text-orange-300 flex items-center justify-center shrink-0">
          <StepIcon turnType={currentStep?.turnType} rerouting={rerouting} />
        </div>
        <div className="min-w-0">
          <p className="text-base font-extrabold leading-tight text-white">
            {rerouting ? "Rerouting..." : formatNavDistance(remainingMeters)}
          </p>
          <p className="text-xs font-medium text-teal-100 leading-snug break-words">
            {currentStep?.instruction}
          </p>
        </div>
      </div>

      <button
        type="button"
        onClick={onToggleMute}
        aria-label={muted ? "Unmute voice guidance" : "Mute voice guidance"}
        title={muted ? "Unmute voice guidance" : "Mute voice guidance"}
        className="min-h-[44px] min-w-[44px] px-2.5 rounded-xl bg-teal-800 hover:bg-teal-700 border border-teal-600 text-white flex items-center justify-center cursor-pointer shrink-0"
      >
        {muted ? (
          <VolumeX className="w-4 h-4 text-orange-300" />
        ) : (
          <Volume2 className="w-4 h-4 text-teal-100" />
        )}
      </button>
    </div>
  );
}
