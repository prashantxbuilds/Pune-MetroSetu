import { useState } from "react";

const PUNE_LINES = [
  {
    id: "line1",
    color: "#8B2F7F",
    activeClass: "bg-purple-700 text-white border-purple-700",
    dotClass: "bg-purple-600",
    stations: [
      { name: "Pcmc", x: 800, y: 40, side: "right" },
      { name: "Sant Tukaram Nagar", x: 800, y: 82, side: "right" },
      { name: "Nashik Phata", x: 800, y: 124, side: "right" },
      { name: "Kasarwadi", x: 800, y: 166, side: "right" },
      { name: "Dapodi", x: 800, y: 208, side: "right" },
      { name: "Bopodi", x: 800, y: 250, side: "right" },
      { name: "Khadki", x: 800, y: 292, side: "right" },
      { name: "Shivaji Nagar", x: 800, y: 345, side: "right" },
      { name: "District Court, Pune", x: 800, y: 470, side: "top-right", interchange: ["line1", "line2", "line3"] },
      { name: "Kasba Peth", x: 800, y: 550, side: "right" },
      { name: "Mahatma Phule Mandai", x: 800, y: 615, side: "right" },
      { name: "Swargate", x: 800, y: 680, side: "right" },
    ],
  },
  {
    id: "line2",
    color: "#0E8FB5",
    activeClass: "bg-cyan-700 text-white border-cyan-700",
    dotClass: "bg-cyan-600",
    stations: [
      { name: "Vanaz", x: 65, y: 470, side: "top" },
      { name: "Anand Nagar", x: 155, y: 470, side: "bottom" },
      { name: "Paud Phata", x: 245, y: 470, side: "top" },
      { name: "S.N.D.T. College", x: 335, y: 470, side: "bottom" },
      { name: "Garware College", x: 425, y: 470, side: "top" },
      { name: "Deccan Gymkhana", x: 515, y: 470, side: "bottom" },
      { name: "Chhatrapati Sambhaji Udyan", x: 605, y: 470, side: "top" },
      { name: "Pmc", x: 695, y: 470, side: "bottom" },
      { name: "District Court, Pune", x: 800, y: 470, side: "top-right", interchange: ["line1", "line2", "line3"] },
      { name: "R.T.O., Pune", x: 905, y: 470, side: "bottom" },
      { name: "Pune Railway Station", x: 1005, y: 470, side: "top" },
      { name: "Ruby Hall Clinic", x: 1100, y: 470, side: "bottom" },
      { name: "Bund Garden", x: 1190, y: 470, side: "top" },
      { name: "Yerawada", x: 1275, y: 470, side: "bottom" },
      { name: "Kalyani Nagar", x: 1355, y: 470, side: "top" },
      { name: "Ramwadi", x: 1435, y: 470, side: "bottom" },
    ],
  },
  {
    id: "line3",
    color: "#E0489B",
    activeClass: "bg-pink-600 text-white border-pink-600",
    dotClass: "bg-pink-600",
    stations: [
      { name: "Maan", x: 65, y: 50, side: "right" },
      { name: "Maan - MIDC Circle Phase II", x: 110, y: 84, side: "right" },
      { name: "Maan Bus Depot", x: 155, y: 118, side: "right" },
      { name: "Hinjawadi Phase-II Circle-II", x: 200, y: 152, side: "right" },
      { name: "Hinjawadi Phase-II Circle-I", x: 245, y: 186, side: "right" },
      { name: "Padmabhushan Chowk", x: 290, y: 220, side: "right" },
      { name: "Shree Shiv Chhatrapati Shivaji Maharaj Chowk Hinjawadi", x: 335, y: 254, side: "right" },
      { name: "Hinjawadi Phase 1", x: 380, y: 288, side: "right" },
      { name: "Wakad Chowk", x: 425, y: 322, side: "right" },
      { name: "Sports Complex Mahalunge", x: 425, y: 360, side: "left" },
      { name: "Mitcon Balewadi", x: 485, y: 360, side: "top" },
      { name: "R K Laxman Museum Balewadi", x: 545, y: 392, side: "left" },
      { name: "Balewadi Highstreet", x: 605, y: 392, side: "top" },
      { name: "Balewadi Phata", x: 655, y: 356, side: "left" },
      { name: "Aundh", x: 655, y: 316, side: "left" },
      { name: "SakalNagar", x: 655, y: 276, side: "left" },
      { name: "Savitribai Phule Pune University", x: 715, y: 316, side: "top" },
      { name: "Agriculture College", x: 735, y: 386, side: "left" },
      { name: "District Court Pune Line 3", x: 800, y: 470, side: "top-right", interchange: ["line1", "line2", "line3"] },
    ],
  },
];

const LINE_PLATFORMS = {
  line1: [
    { id: "P1", towards: "Pcmc" },
    { id: "P2", towards: "Swargate" },
  ],
  line2: [
    { id: "P1", towards: "Vanaz" },
    { id: "P2", towards: "Ramwadi" },
  ],
  line3: [
    { id: "P1", towards: "Maan" },
    { id: "P2", towards: "District Court Pune Line 3" },
  ],
};

function getLineLabel(lineId, t) {
  if (lineId === "line1") return t.metroLine1Name;
  if (lineId === "line2") return t.metroLine2Name;
  return t.metroLine3Name;
}

function getLabelPlacement(st) {
  switch (st.side) {
    case "left":
      return { x: st.x - 14, y: st.y + 4, anchor: "end" };
    case "top":
      return { x: st.x, y: st.y - 16, anchor: "middle" };
    case "bottom":
      return { x: st.x, y: st.y + 22, anchor: "middle" };
    case "top-right":
      return { x: st.x + 14, y: st.y - 14, anchor: "start" };
    case "right":
    default:
      return { x: st.x + 14, y: st.y + 4, anchor: "start" };
  }
}

export function MetroMap({ t }) {
  const [selectedLine, setSelectedLine] = useState("all");
  const [selectedStation, setSelectedStation] = useState({
    name: "District Court, Pune",
    lines: ["line1", "line2", "line3"],
  });

  return (
    <section className="bg-white rounded-2xl border border-slate-200 shadow-sm p-4 sm:p-6 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div
          className="flex flex-wrap gap-2"
          role="group"
          aria-label="Pune Metro Lines"
        >
          <button
            type="button"
            onClick={() => setSelectedLine("all")}
            className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold border transition-colors cursor-pointer ${
              selectedLine === "all"
                ? "bg-teal-800 text-white border-teal-800"
                : "bg-stone-50 text-slate-700 border-slate-200 hover:bg-stone-100"
            }`}
          >
            {t.metroAllLines}
          </button>

          {PUNE_LINES.map((line) => {
            const isActive = selectedLine === line.id;
            return (
              <button
                key={line.id}
                type="button"
                onClick={() => setSelectedLine(line.id)}
                className={`min-h-[44px] px-4 py-2 rounded-xl text-xs sm:text-sm font-bold border inline-flex items-center gap-2 transition-colors cursor-pointer ${
                  isActive
                    ? line.activeClass
                    : "bg-stone-50 text-slate-700 border-slate-200 hover:bg-stone-100"
                }`}
              >
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    isActive ? "bg-white" : line.dotClass
                  }`}
                />
                <span>{getLineLabel(line.id, t)}</span>
              </button>
            );
          })}
        </div>

        <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700">
          <span className="w-3 h-3 rounded-full bg-white border-2 border-slate-900 inline-block" />
          {t.metroInterchange}
        </span>
      </div>

      <div className="rounded-xl border border-slate-200 bg-stone-50/70 overflow-x-auto">
        <svg
          viewBox="0 0 1510 720"
          className="w-full min-w-[1050px] h-auto block select-none"
          role="img"
          aria-label={t.guideTitle}
        >
          <defs>
            <pattern
              id="metro-grid"
              width="40"
              height="40"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 40 0 L 0 0 0 40"
                fill="none"
                stroke="#e2e8f0"
                strokeWidth="0.7"
              />
            </pattern>
          </defs>
          <rect width="1510" height="720" fill="url(#metro-grid)" />

          {PUNE_LINES.map((line) => {
            const dimmed = selectedLine !== "all" && selectedLine !== line.id;
            const points = line.stations.map((s) => `${s.x},${s.y}`).join(" ");
            return (
              <polyline
                key={line.id}
                points={points}
                fill="none"
                stroke={line.color}
                strokeWidth={dimmed ? 4 : 7}
                strokeLinecap="round"
                strokeLinejoin="round"
                opacity={dimmed ? 0.18 : 0.92}
              />
            );
          })}

          {PUNE_LINES.map((line) => {
            const dimmed = selectedLine !== "all" && selectedLine !== line.id;
            return line.stations.map((st, idx) => {
              const isInterchange = Boolean(st.interchange);
              const isEndpoint = idx === 0 || idx === line.stations.length - 1;

              if (
                isInterchange &&
                line.id !== "line1" &&
                selectedLine === "all"
              ) {
                return null;
              }

              const { x: labelX, y: labelY, anchor } = getLabelPlacement(st);

              return (
                <g
                  key={`${line.id}-${st.name}`}
                  className="cursor-pointer"
                  opacity={dimmed ? 0.25 : 1}
                  onClick={() =>
                    setSelectedStation({
                      name: st.name,
                      lines: st.interchange || [line.id],
                    })
                  }
                >
                  <circle cx={st.x} cy={st.y} r={14} fill="transparent" />
                  {selectedStation.name === st.name && (
                    <circle
                      cx={st.x}
                      cy={st.y}
                      r={isInterchange ? 13 : 10}
                      fill="none"
                      stroke="#ea580c"
                      strokeWidth={3}
                    />
                  )}
                  <circle
                    cx={st.x}
                    cy={st.y}
                    r={isInterchange ? 9 : isEndpoint ? 7 : 5.5}
                    fill="#ffffff"
                    stroke={isInterchange ? "#0f172a" : line.color}
                    strokeWidth={isInterchange ? 3.5 : 3}
                  />

                  <text
                    x={labelX}
                    y={labelY}
                    textAnchor={anchor}
                    fontSize={isInterchange || isEndpoint ? 12 : 10.5}
                    fontWeight={isInterchange || selectedStation.name === st.name ? 800 : 600}
                    fill={selectedStation.name === st.name ? "#9a3412" : "#0f172a"}
                  >
                    {st.name}
                  </text>
                </g>
              );
            });
          })}
        </svg>
      </div>

      {/* Compact Platform Bar for Selected Map Station */}
      <div className="rounded-xl bg-stone-50 border border-slate-200 p-3 flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-extrabold text-slate-900">
          {selectedStation.name}
        </span>
        <div className="flex flex-wrap items-center gap-2">
          {selectedStation.lines.map((lid) =>
            (LINE_PLATFORMS[lid] || []).map((p) => (
              <span
                key={`${lid}-${p.id}`}
                className="px-2.5 py-1 rounded-lg bg-white border border-slate-200 font-semibold text-slate-700"
              >
                {getLineLabel(lid, t)}: {p.id} → {p.towards}
              </span>
            ))
          )}
        </div>
      </div>
    </section>
  );
}
