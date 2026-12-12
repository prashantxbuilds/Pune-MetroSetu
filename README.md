# 🚇 Pune MetroSetu

**Smart Pune Metro Route Planner, Live GPS Navigation & Multilingual Voice Commute Assistant**

Pune MetroSetu helps commuters across **Pune Metro (Line 1 Purple, Line 2 Aqua & Line 3 Pink)** pick the right boarding/alighting platform, numbered exit gate (`Gate 1`–`Gate 4`), live crowd delay, last-mile auto/bus/walk options, and turn-by-turn GPS navigation—with an interactive OpenStreetMap view, full network schematic map, WhatsApp ticket booking shortcut, and a multilingual Voice Assistant (`EN` / `हिंदी` / `मराठी`).

---

## ✨ Key Features

| Feature | Description |
| :--- | :--- |
| 🗺️ **Route Planner & Line-Grouped Picker** | Searchable `From` / `To` station dropdowns grouped into **Line 1 & 2 (Purple & Aqua)** and **Line 3 (Pink)** with platform directions (`P1` / `P2`) and optional destination place matching. |
| 📍 **Interactive Pune Map** | Pins both `From` and `To` metro stations with estimated metro travel time & distance, plus Google-Maps-style place search and click-to-pin via OpenStreetMap. |
| 🧭 **Live GPS Navigation Mode** | Press **Start** on any planned route for live blue-dot GPS tracking, Screen Wake Lock, Turf.js route snapping (grey passed vs. teal remaining path), follow-me zoom, off-route rerouting, and `en-IN` voice guidance. |
| 🚪 **Numbered Exit Gates & Disruptions** | Recommends the exact Pune Metro gate number (`Gate 1`–`Gate 4`) with lift availability, and lets you test `No Auto Available` or `Exit Closed` reroutes. |
| 🎙️ **Multilingual Voice Assistant** | Ask questions by voice or text in **English**, **हिंदी**, or **मराठी** about any of the 46 stations, exits, lifts, live IST crowd levels, or your active planned route. |
| 🗺️ **Pune Metro Network Map** | Interactive schematic map covering all 3 lines and interchanges with line filters and tap-to-inspect platform directions. |
| 💬 **Direct WhatsApp Ticket Booking** | One-tap floating WhatsApp button that opens the official Pune Metro ticket booking chat (`+91 9420101990`). |

---

## 🚆 Supported Pune Metro Network (46 Stations)

| Line | Corridor | Stations | Interchange Hub |
| :--- | :--- | :---: | :--- |
| 🟣 **Line 1 (Purple Line)** | `Pcmc` ↔ `Swargate` | 12 | `District Court, Pune` |
| 🔵 **Line 2 (Aqua Line)** | `Vanaz` ↔ `Ramwadi` | 15 | `District Court, Pune` |
| 🌸 **Line 3 (Pink Line)** | `Maan` ↔ `District Court Pune Line 3` | 19 | `District Court Pune Line 3` |

---

## 🛠️ Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | React 19, Vite 6, Tailwind CSS 4, Leaflet (OpenStreetMap + Nominatim), Turf.js (`@turf/nearest-point-on-line`, `@turf/helpers`), Lucide React, Web Speech API |
| **Backend** | Python, Django, `django-cors-headers`, `google-genai` (optional; falls back cleanly to deterministic rule engine) |
| **Data** | Stateless JSON catalog ([`backend/data/transit.json`](backend/data/transit.json)) — no database or login required |

---

## 🔌 API Endpoints

| Method | Endpoint | Purpose |
| :--- | :--- | :--- |
| `GET` | `/api/stations` | Returns metro lines, time bands, and all 46 stations with platforms, numbered gates, landmarks, transport, and crowd bands. |
| `POST` | `/api/recommend` | Computes exact stop count, platform direction, best exit gate, crowd delay, ranked last-mile options, total transfer time, disruption reroutes, and summary. |
| `POST` | `/api/resolve-place` | Resolves keyword or nearby-place queries into selectable OpenStreetMap suggestions. |
| `POST` | `/api/assistant` | Multilingual (`en` / `hi` / `mr`) voice & chat Q&A grounded in station data, live IST time, and active planned routes. |

---

## 📁 Project Structure

```text
MetroSetu/
├── backend/
│   ├── commute/
│   │   ├── assistant.py       # Multilingual Q&A & place resolution
│   │   ├── data_loader.py     # Reads transit.json
│   │   ├── gemini_client.py   # Optional Gemini integration with 5s timeout
│   │   ├── recommender.py     # Corridor stop count, platform, gate & mode ranking
│   │   ├── tests.py           # Django API & recommender unit tests (15 tests)
│   │   └── views.py           # REST JSON endpoints
│   ├── data/transit.json      # Pune Metro 46-station transit dataset
│   └── manage.py
├── frontend/
│   ├── public/logo.jpg        # Pune MetroSetu logo & favicon
│   └── src/
│       ├── components/
│       │   ├── MapPicker.jsx            # OpenStreetMap + Start/End live navigation
│       │   ├── MetroMap.jsx             # Interactive 3-line Pune Metro schematic map
│       │   ├── NavigationBanner.jsx     # Live top turn/distance banner
│       │   ├── NavigationBottomBar.jsx  # Live ETA/distance & End bar
│       │   ├── ResultCards.jsx          # Platform, Gate, Rides, Time & Voice Summary
│       │   ├── StationDropdown.jsx      # Searchable 2-tab line-grouped station picker
│       │   └── VoiceAssistant.jsx       # Multilingual mic + text assistant
│       ├── data/metroLines.js           # METRO_TABS & ALL_STATIONS single source of truth
│       ├── hooks/
│       │   ├── useLiveLocation.js       # GPS watchPosition + Screen Wake Lock
│       │   └── useNavigation.js         # Turf.js route snapping, steps & voice alerts
│       ├── i18n.js                      # EN / हिंदी / मराठी translations
│       └── App.jsx
└── render.yaml
```

---

## 🚀 Local Setup

### 1. Backend (Django)

```bash
cd backend
python -m venv .venv
# Windows:
.venv\Scripts\activate
# macOS/Linux:
# source .venv/bin/activate

pip install -r requirements.txt
cp .env.example .env
# Optional: add GEMINI_API_KEY in .env (works cleanly without it)

python manage.py runserver 127.0.0.1:8000
```

Run backend unit tests:
```bash
python manage.py test commute -v 2
```

### 2. Frontend (React + Vite)

```bash
cd frontend
npm install
npm run dev
```

Open **`http://127.0.0.1:5173/`** in your browser.

---

## ☁️ Deployment

| Target | Configuration |
| :--- | :--- |
| **Frontend (GitHub Pages)** | Automated via [`.github/workflows/deploy-pages.yml`](.github/workflows/deploy-pages.yml) (runs backend tests, builds Vite bundle, and deploys). Set `VITE_API_BASE_URL` in repository variables to point to your live backend. |
| **Backend (Render / Python Host)** | Configured via [`render.yaml`](render.yaml) and [`backend/Procfile`](backend/Procfile) (`gunicorn`). Add `GEMINI_API_KEY` as an environment variable on your host if desired. |
