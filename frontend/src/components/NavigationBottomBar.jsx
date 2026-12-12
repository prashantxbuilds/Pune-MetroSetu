import { formatNavDistance } from "../hooks/useNavigation";

export function NavigationBottomBar({
  remainingMeters,
  remainingSeconds,
  arrivalText,
  onEnd,
}) {
  const remainingMinutes = Math.max(1, Math.round((remainingSeconds || 0) / 60));

  return (
    <div className="pointer-events-auto bg-white/95 backdrop-blur-sm rounded-2xl shadow-lg border border-slate-200 p-3 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <div className="flex items-baseline gap-2 flex-wrap">
          <span className="text-base font-extrabold text-teal-900">
            {remainingMinutes} min
          </span>
          <span className="text-xs font-semibold text-slate-600">
            ({formatNavDistance(remainingMeters)})
          </span>
        </div>
        <p className="text-xs font-medium text-slate-500 truncate">
          Arrive {arrivalText}
        </p>
      </div>

      <button
        type="button"
        onClick={onEnd}
        className="min-h-[44px] px-5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white text-xs font-bold transition-colors cursor-pointer shrink-0"
      >
        End
      </button>
    </div>
  );
}
