import { useEffect, useMemo, useRef, useState } from "react";
import { Check, ChevronDown, Search, TrainFront } from "lucide-react";

export function StationDropdown({
  id,
  label,
  value,
  tabs = [],
  onChange,
  searchPlaceholder = "Search station...",
}) {
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [activeTabId, setActiveTabId] = useState(tabs[0]?.id || "line12");
  const containerRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    const handleOutside = (e) => {
      if (containerRef.current && !containerRef.current.contains(e.target)) {
        setOpen(false);
      }
    };
    const handleEsc = (e) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", handleOutside);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutside);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [open]);

  const selectedStation = useMemo(() => {
    for (const tab of tabs) {
      for (const line of tab.lines) {
        const found = line.stations.find((st) => st.uid === value);
        if (found) return found;
      }
    }
    return null;
  }, [tabs, value]);

  const handleToggleOpen = () => {
    setOpen((prev) => {
      const next = !prev;
      if (next) {
        setSearch("");
        setActiveTabId(selectedStation?.tabId || tabs[0]?.id || "line12");
      }
      return next;
    });
  };

  // Search across ALL tabs (case-insensitive)
  const searchResultsByTab = useMemo(() => {
    const q = search.trim().toLowerCase();
    return tabs.map((tab) => {
      const filteredLines = tab.lines
        .map((line) => ({
          ...line,
          stations: q
            ? line.stations.filter((st) => st.name.toLowerCase().includes(q))
            : line.stations,
        }))
        .filter((line) => line.stations.length > 0);
      const matchCount = filteredLines.reduce(
        (acc, line) => acc + line.stations.length,
        0
      );
      return {
        ...tab,
        filteredLines,
        matchCount,
      };
    });
  }, [tabs, search]);

  const activeTab =
    searchResultsByTab.find((t) => t.id === activeTabId) ||
    searchResultsByTab[0] ||
    null;

  const hasQuery = search.trim().length > 0;
  const totalMatchesAcrossAllTabs = searchResultsByTab.reduce(
    (acc, t) => acc + t.matchCount,
    0
  );
  const otherTabHasMatches =
    hasQuery &&
    activeTab?.matchCount === 0 &&
    totalMatchesAcrossAllTabs > 0;

  return (
    <div ref={containerRef} className="relative">
      <label
        htmlFor={id}
        className="block text-xs font-semibold text-slate-700 mb-1.5"
      >
        {label}
      </label>

      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={handleToggleOpen}
        className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm font-medium text-slate-900 flex items-center justify-between gap-2 focus:outline-none focus:ring-2 focus:ring-teal-600 cursor-pointer"
      >
        <span className="flex items-center gap-2 min-w-0">
          {selectedStation && (
            <span
              className="w-2.5 h-2.5 rounded-full shrink-0"
              style={{ backgroundColor: selectedStation.lineColor }}
            />
          )}
          <span className="truncate">
            {selectedStation?.name || "Select station"}
          </span>
        </span>
        <ChevronDown
          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
            open ? "rotate-180" : ""
          }`}
        />
      </button>

      {open && activeTab && (
        <div
          role="listbox"
          className="absolute left-0 right-0 mt-2 z-40 rounded-2xl shadow-lg overflow-hidden border-2 transition-colors"
          style={{
            borderColor: activeTab.theme,
            backgroundColor: activeTab.theme,
          }}
        >
          {/* Search Bar + Segmented Tab Toggle */}
          <div className="p-2.5 space-y-2 bg-white border-b border-slate-100">
            <div className="relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={searchPlaceholder}
                autoFocus
                className="w-full min-h-[40px] pl-9 pr-3 rounded-xl border border-slate-200 bg-stone-50 text-xs text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-teal-600 focus:bg-white"
              />
            </div>

            {/* Equal-width Segmented Toggle Buttons (scales dynamically with METRO_TABS) */}
            <div
              className="grid gap-2"
              style={{
                gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))`,
              }}
              role="tablist"
              aria-label="Metro lines"
            >
              {searchResultsByTab.map((tab) => {
                const isActive = tab.id === activeTab.id;
                const showBadge = hasQuery && !isActive && tab.matchCount > 0;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    onClick={() => setActiveTabId(tab.id)}
                    className={`min-h-[40px] px-3 py-1.5 rounded-xl text-xs transition-all cursor-pointer flex items-center justify-center gap-1.5 ${
                      isActive
                        ? "text-white font-bold shadow-xs"
                        : "bg-white text-slate-600 font-semibold border border-slate-200 hover:bg-stone-50"
                    }`}
                    style={isActive ? { backgroundColor: tab.theme } : undefined}
                  >
                    <span className="truncate">{tab.label}</span>
                    {showBadge && (
                      <span
                        className="px-1.5 py-0.5 rounded-full text-[10px] font-bold text-white shrink-0"
                        style={{ backgroundColor: tab.theme }}
                      >
                        {tab.matchCount}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Stations List for Active Tab */}
          <div className="bg-white max-h-72 overflow-y-auto mx-1 mb-1 rounded-b-xl">
            {activeTab.filteredLines.length === 0 ? (
              <div className="px-4 py-6 text-center text-xs font-medium text-slate-500">
                {otherTabHasMatches
                  ? "No station found in this line"
                  : "No station found"}
              </div>
            ) : (
              activeTab.filteredLines.map((grp) => {
                const showSectionHeader = activeTab.lines.length > 1;
                return (
                  <div key={grp.id}>
                    {showSectionHeader && (
                      <div className="sticky top-0 z-10 bg-white px-3 py-2 border-y border-slate-100 flex items-center justify-between gap-3 select-none">
                        <div className="flex items-center gap-1.5 flex-1 min-w-0 max-w-[55%]">
                          <span
                            className="h-1 w-6 rounded-full shrink-0"
                            style={{ backgroundColor: grp.color }}
                          />
                          <span
                            className="w-6 h-6 rounded-full border-2 bg-white flex items-center justify-center shrink-0"
                            style={{
                              borderColor: grp.color,
                              color: grp.color,
                            }}
                          >
                            <TrainFront className="w-3.5 h-3.5" />
                          </span>
                          <div
                            className="h-1 flex-1 rounded-full"
                            style={{ backgroundColor: grp.color }}
                          />
                        </div>
                        <span
                          className="text-xs font-bold text-right shrink-0"
                          style={{ color: grp.color }}
                        >
                          {grp.name}
                        </span>
                      </div>
                    )}

                    <div className="divide-y divide-slate-100">
                      {grp.stations.map((st) => {
                        const isSelected = st.uid === value;
                        return (
                          <button
                            key={st.uid}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => {
                              onChange(st);
                              setOpen(false);
                            }}
                            className={`w-full min-h-[44px] px-4 py-2 text-left text-sm flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              isSelected
                                ? "bg-teal-50 text-teal-950 font-bold"
                                : "text-slate-800 hover:bg-stone-50"
                            }`}
                          >
                            <span className="truncate">{st.name}</span>
                            {isSelected && (
                              <Check className="w-4 h-4 text-teal-700 shrink-0" />
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}
    </div>
  );
}
