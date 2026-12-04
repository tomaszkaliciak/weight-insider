# Weight Insider

Personal weight, calorie, and TDEE tracking dashboard. Runs as a static Vite app in `frontend/` and reads `frontend/data.json` (plus manual entries and goals saved in `localStorage`).

![Dashboard overview](assets/dashboard_overview.png)

## Running locally

```bash
cd frontend
npm install
npm run dev
```

Vite serves the app at `http://localhost:8080`. For a production build:

```bash
npm run build
npm run preview
```

## Overview

The UI is split into three tabs (`Overview`, `Nutrition`, `Lab`) with a top cockpit showing current weight against your target corridor, daily calorie/macro progress, and summary stats for the selected date range.

- **Overview**: D3 trend chart (`Weight`, `Calories`, `TDEE`, `Rate` modes) with SMA/EMA, regression, goal projection, brush zoom, and a `What-If` calorie slider, followed by `Goal & Trajectory` and `Weekly Review`.
- **Nutrition**: editable 14-day log table with context tags (`Sodium`, `Refeed`, `Travel`), monthly calorie heatmap, and macro/TDEE audit.
- **Lab**: metabolic adaptation breakdown (mass effect vs. NEAT/adaptive shift), data health checks, and detected Cut/Bulk/Maintenance phases.
- **Day Inspector & Strategy**: `+ Log` drawer for quick daily entries and a modal for setting Cut/Bulk/Maintenance phases, pace, and calorie targets.
- **Themes & Offline**: Light, Dark, and Gruvbox themes, sticky bottom nav on mobile, and service worker caching (`frontend/public/sw.js`).

## Screenshots

### Master Trend Analysis
![Master trend analysis](assets/chart_master_trend.png)

### Goal & Trajectory + Weekly Review
![Goals and weekly review](assets/overview_goals_review.png)

### Calories Mode
![Calories chart mode](assets/chart_calories_mode.png)

### Nutrition Tab
![Nutrition tab](assets/nutrition_tab.png)

### Lab Tab
![Lab tab](assets/lab_metabolic.png)

### Day Inspector
![Day inspector drawer](assets/day_inspector.png)

### Strategy & Phase Setup
![Strategy and phase setup](assets/strategy_setup.png)

### Alternate Theme
![Alternate theme](assets/theme_alternate.png)

## Data format

`frontend/data.json` uses date-keyed maps:

```jsonc
{
  "weights":        { "YYYY-MM-DD": kg },
  "calorieIntake":  { "YYYY-MM-DD": kcal },
  "expenditure":    { "YYYY-MM-DD": kcal },
  "macroProtein":   { "YYYY-MM-DD": grams },
  "macroCarbs":     { "YYYY-MM-DD": grams },
  "macroFat":       { "YYYY-MM-DD": grams },
  "macroFiber":     { "YYYY-MM-DD": grams }
}
```

Bare `protein` / `carbs` / `fat` / `fiber` keys are also supported. Manual edits, goals, and annotations live in `localStorage` and can be exported or imported from Settings.

## More docs

- [User Guide](frontend/docs/user_guide.md)
- [Features Reference](frontend/docs/features_reference.md)
- [Program Flow](frontend/docs/program_flow.md)
- [Frontend layout](frontend/docs/README.md)

```text
.
├── README.md
├── assets/        # Screenshots
├── backend/       # Data exporters
├── docs/          # Extra docs
└── frontend/      # Vite app
```
