export const METRO_TABS = [
  {
    id: "line12",
    label: "Line 1 & 2",
    theme: "#6B3A8A",
    lines: [
      {
        id: "purple",
        name: "Purple Line",
        color: "#8B2F7F",
        stations: [
          "Pcmc",
          "Sant Tukaram Nagar",
          "Nashik Phata",
          "Kasarwadi",
          "Dapodi",
          "Bopodi",
          "Khadki",
          "Shivaji Nagar",
          "District Court, Pune",
          "Kasba Peth",
          "Mahatma Phule Mandai",
          "Swargate",
        ],
      },
      {
        id: "aqua",
        name: "Aqua Line",
        color: "#0E8FB5",
        stations: [
          "Vanaz",
          "Anand Nagar",
          "Paud Phata",
          "S.N.D.T. College",
          "Garware College",
          "Deccan Gymkhana",
          "Chhatrapati Sambhaji Udyan",
          "Pmc",
          "R.T.O., Pune",
          "Pune Railway Station",
          "Ruby Hall Clinic",
          "Bund Garden",
          "Yerwada",
          "Kalyani Nagar",
          "Ramwadi",
        ],
      },
    ],
  },
  {
    id: "line3",
    label: "Line 3",
    theme: "#E0489B",
    lines: [
      {
        id: "line3",
        name: "Line 3",
        color: "#E0489B",
        stations: [
          "Maan",
          "Maan - MIDC Circle Phase II",
          "Maan Bus Depot",
          "Hinjawadi Phase-II Circle-II",
          "Hinjawadi Phase-II Circle-I",
          "Padmabhushan Chowk",
          "Shree Shiv Chhatrapati Shivaji Maharaj Chowk Hinjawadi",
          "Hinjawadi Phase 1",
          "Wakad Chowk",
          "Shree Shiv Chhatrapati Sports Complex Mahalunge",
          "Mitcon Balewadi",
          "R K Laxman Museum Balewadi",
          "Balewadi Highstreet",
          "Balewadi Phata",
          "Aundh",
          "SakalNagar",
          "Savitribai Phule Pune University",
          "Agriculture College",
          "District Court Pune Line 3",
        ],
      },
    ],
  },
];

export const METRO_LINES = METRO_TABS.flatMap((t) => t.lines);

export function slugifyStation(name) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

export const ALL_STATIONS = METRO_TABS.flatMap((t) =>
  t.lines.flatMap((l) =>
    l.stations.map((name) => ({
      id: `${l.id}:${slugifyStation(name)}`,
      name,
      lineId: l.id,
      tabId: t.id,
    }))
  )
);

const STATION_LABEL_ALIASES = {
  "shivaji nagar": "shivajinagar",
  "district court, pune": "civil court",
};

export function buildMetroTabs(backendStations = []) {
  const byLabel = new Map();
  for (const st of backendStations) {
    if (st.display_name) byLabel.set(st.display_name.toLowerCase(), st);
    if (st.name) byLabel.set(st.name.toLowerCase(), st);
  }

  return METRO_TABS.map((tab) => ({
    ...tab,
    lines: tab.lines.map((line) => ({
      ...line,
      stations: line.stations.map((stationName) => {
        const key = stationName.toLowerCase();
        const aliasKey = STATION_LABEL_ALIASES[key];
        const backendMatch =
          byLabel.get(key) || (aliasKey ? byLabel.get(aliasKey) : null) || null;
        return {
          uid: `${line.id}:${slugifyStation(stationName)}`,
          name: stationName,
          lineId: line.id,
          lineName: line.name,
          lineColor: line.color,
          tabId: tab.id,
          backendId: backendMatch?.id || stationName,
          backendStation: backendMatch,
        };
      }),
    })),
  }));
}

export function flattenMetroTabs(tabs = buildMetroTabs()) {
  return tabs.flatMap((t) => t.lines.flatMap((l) => l.stations));
}
