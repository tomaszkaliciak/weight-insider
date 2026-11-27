// js/ui/dashboardPresets.js
// Dashboard view presets — predefined visibility profiles for streamlined telemetry cards.

import { WidgetCollapser } from "./widgetCollapser.js";
import { WidgetVisibility } from "./widgetVisibility.js";
import { chartModeForPreset, setChartMode } from "./chartMode.js";
import { WorkspaceTabs } from "./workspaceTabs.js";

const STORAGE_KEY = "weightInsiderDashboardPresetV1";

const ALL_WIDGET_IDS = [
  "chart-section",
  "goal-widget",
  "weekly-review-card",
  "rate-change-card",
  "energy-balance-card",
  "calorie-audit-card",
  "tdee-reconcile-card",
  "tdee-accuracy-card",
  "macro-summary-card",
  "protein-adequacy-card",
  "calorie-heatmap-card",
  "weekend-analysis-card",
  "periodization-card",
  "period-comparison-card",
  "metabolic-adaptation-card",
  "data-health-card",
  "correlation-matrix-card",
  "scatter-card",
  "refeed-recommender-card",
  "monthly-report-card",
];

export { ALL_WIDGET_IDS };

const PRESET_EXPANDED = {
  "morning-checkin": new Set([
    "chart-section",
    "goal-widget",
    "weekly-review-card",
    "rate-change-card",
  ]),
  "deep-dive": new Set(ALL_WIDGET_IDS),
  "nutrition-focus": new Set([
    "chart-section",
    "goal-widget",
    "energy-balance-card",
    "calorie-audit-card",
    "tdee-reconcile-card",
    "tdee-accuracy-card",
    "macro-summary-card",
    "protein-adequacy-card",
    "calorie-heatmap-card",
    "weekend-analysis-card",
  ]),
};

export const PRESET_LABELS = {
  "morning-checkin": "Morning Check-in",
  "deep-dive": "Deep Dive",
  "nutrition-focus": "Nutrition Focus",
};

function buildPresetHidden(presetKey) {
  const expanded = PRESET_EXPANDED[presetKey];
  if (!expanded || presetKey === "deep-dive") return [];
  return ALL_WIDGET_IDS.filter((id) => !expanded.has(id));
}

export const DashboardPresets = {
  _currentPreset: null,

  init() {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved && PRESET_LABELS[saved]) {
      this._currentPreset = saved;
      this._apply(saved);
    }
    this._renderUI();
  },

  applyPreset(presetKey) {
    if (!PRESET_LABELS[presetKey]) return;
    this._currentPreset = presetKey;
    localStorage.setItem(STORAGE_KEY, presetKey);
    this._apply(presetKey);
    if (presetKey === "nutrition-focus") {
      WorkspaceTabs.setTab("nutrition");
    } else if (presetKey === "morning-checkin") {
      WorkspaceTabs.setTab("overview");
    }
    const mode = chartModeForPreset(presetKey);
    if (mode) setChartMode(mode);
    this._updateActiveButton();
  },

  _apply(presetKey) {
    const hidden = buildPresetHidden(presetKey);
    WidgetVisibility.setPresetHidden(hidden);
    WidgetCollapser.expandAll();
  },

  _renderUI() {
    const container = document.getElementById("dashboard-preset-container");
    if (!container) return;

    container.innerHTML = Object.entries(PRESET_LABELS)
      .map(
        ([key, label]) => `
        <button type="button"
                class="preset-pill-btn ${this._currentPreset === key ? "active" : ""}"
                data-preset="${key}"
                title="Switch view to ${label}">
          ${label}
        </button>
      `,
      )
      .join("");

    container.querySelectorAll(".preset-pill-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        this.applyPreset(btn.dataset.preset);
      });
    });
  },

  _updateActiveButton() {
    const container = document.getElementById("dashboard-preset-container");
    if (!container) return;
    container.querySelectorAll(".preset-pill-btn").forEach((btn) => {
      btn.classList.toggle("active", btn.dataset.preset === this._currentPreset);
    });
  },
};
