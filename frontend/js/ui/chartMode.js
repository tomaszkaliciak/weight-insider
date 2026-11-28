import { StateManager, ActionTypes } from "../core/stateManager.js";

export const PRESET_CHART_MODE = {
  "morning-checkin": "weight",
  "nutrition-focus": "calories",
};

export function syncChartModeButtons(mode) {
  if (typeof document === "undefined") return;
  document.querySelectorAll(".chart-mode-btn[data-chart-mode]").forEach((btn) => {
    const isActive = btn.getAttribute("data-chart-mode") === mode;
    btn.classList.toggle("active", isActive);
    btn.setAttribute("aria-pressed", String(isActive));
  });
}

export function syncMetricLegend(chartMode) {
  if (typeof document === "undefined") return;
  const el = document.getElementById("chart-metric-legend");
  if (!el) return;
  if (chartMode === "calories") {
    el.hidden = false;
    el.removeAttribute("hidden");
    el.innerHTML = `
      <span class="chart-legend-swatch chart-legend-swatch--intake"></span> 7d Avg Intake
      <span class="chart-legend-swatch chart-legend-swatch--target"></span> Strategy Target
      <span class="chart-legend-swatch chart-legend-swatch--wearable"></span> Wearable
      <span class="chart-legend-ring"></span> Ring = large disagreement
    `;
  } else if (chartMode === "tdee") {
    el.hidden = false;
    el.removeAttribute("hidden");
    el.innerHTML = `
      <span class="chart-legend-swatch chart-legend-swatch--tdee"></span> Adaptive TDEE
      <span class="chart-legend-swatch chart-legend-swatch--wearable"></span> Wearable
      <span class="chart-legend-ring"></span> Ring = large disagreement
    `;
  } else if (chartMode === "rate") {
    el.hidden = false;
    el.removeAttribute("hidden");
    el.innerHTML = `
      <span class="chart-legend-swatch chart-legend-swatch--rate"></span> Weekly Rate (kg/wk)
      <span class="chart-legend-swatch chart-legend-swatch--wearable"></span> Moving Avg
      <span class="chart-legend-swatch chart-legend-swatch--target"></span> Strategy Target
    `;
  } else {
    el.hidden = true;
    el.setAttribute("hidden", "");
    el.innerHTML = "";
  }
}

export function setChartMode(mode) {
  const next = ["weight", "calories", "tdee", "rate"].includes(mode) ? mode : "weight";
  syncChartModeButtons(next);
  syncMetricLegend(next);
  StateManager.dispatch({ type: ActionTypes.SET_CHART_MODE, payload: next });
  return next;
}

export function chartModeForPreset(presetKey) {
  return PRESET_CHART_MODE[presetKey] || null;
}
