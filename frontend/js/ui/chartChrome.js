import { StateManager, ActionTypes } from "../core/stateManager.js";
import * as Selectors from "../core/selectors.js";
import { Utils } from "../core/utils.js";
import { CONFIG } from "../config.js";
import { buildFilmstripCaption } from "../core/filmstripCaption.js";
import { lastWeighInDate, staleWeighInStatus } from "../core/staleWeighIn.js";
import { startOfDay } from "../core/timelineNav.js";
import { DayInspector } from "./dayInspector.js";

const DAY_MS = 86400000;
let _caption;
let _logBtn;
let _wiSlider;
let _wiVal;
let _wiPreview;
let _wiClear;

function syncWhatIf() {
  if (!_wiSlider || !_wiVal || !_wiPreview) return;
  const delta = parseInt(_wiSlider.value, 10) || 0;
  const sign = delta > 0 ? "+" : "";
  _wiVal.textContent = `${sign}${delta} kcal/d`;
  if (_wiClear) _wiClear.hidden = delta === 0;

  if (delta === 0) {
    _wiPreview.textContent = "Slide to project 90d curve on chart";
    return;
  }

  const state = StateManager.getState();
  const stats = Selectors.selectDisplayStats(state) || {};
  const goal = Selectors.selectGoal(state) || {};
  const processed = Selectors.selectProcessedData(state) || [];
  const lastPt = [...processed].reverse().find((d) => (d.sma ?? d.value) != null && d.date instanceof Date);
  const startWeight = stats.currentSma ?? stats.currentWeight ?? lastPt?.sma ?? lastPt?.value;
  const startDate = lastPt?.date || new Date();
  const tdee = Selectors.selectBaselineTdee(stats, 2300);
  const kcalsPerKg = CONFIG.KCALS_PER_KG || 7700;
  const projectedIntake = Math.round(tdee + delta);
  const rateKgWk = (delta * 7) / kcalsPerKg;

  if (startWeight == null) return;
  const points = [];
  for (let i = 0; i <= 90; i += 7) {
    points.push({
      date: new Date(startDate.getTime() + i * DAY_MS),
      weight: startWeight + (rateKgWk / 7) * i,
    });
  }
  const endWeight = startWeight + (rateKgWk / 7) * 90;
  let etaPart = "";
  if (goal.weight != null && Math.abs(rateKgWk) >= 0.05) {
    const diff = goal.weight - startWeight;
    if ((diff < 0 && rateKgWk < 0) || (diff > 0 && rateKgWk > 0)) {
      const daysToGoal = Math.round((diff / rateKgWk) * 7);
      const etaDate = new Date(startDate.getTime() + daysToGoal * DAY_MS);
      etaPart = ` · ETA ${Utils.formatDateShort(etaDate)}`;
    }
  }
  const rateSign = rateKgWk > 0 ? "+" : "";
  _wiPreview.textContent = `${projectedIntake.toLocaleString()} kcal/d · ${rateSign}${rateKgWk.toFixed(2)} kg/wk -> ${endWeight.toFixed(1)} kg in 90d${etaPart}`;

  StateManager.dispatch({
    type: ActionTypes.SET_SIMULATION_OVERLAY,
    payload: { points, rateKgWeek: rateKgWk },
  });
}

function processedDays() {
  return (Selectors.selectProcessedData(StateManager.getState()) || [])
    .filter((d) => d.date instanceof Date && !isNaN(d.date))
    .sort((a, b) => a.date - b.date);
}

function findDay(date) {
  const t = startOfDay(date)?.getTime();
  if (t == null) return null;
  return processedDays().find((d) => startOfDay(d.date)?.getTime() === t) || null;
}

function syncCaption() {
  if (!_caption) return;
  const state = StateManager.getState();
  const highlighted = Selectors.selectHighlightedDate(state);
  if (!highlighted) {
    _caption.hidden = true;
    _caption.textContent = "";
    return;
  }
  const days = processedDays();
  const day = findDay(highlighted);
  const idx = days.findIndex((d) => startOfDay(d.date)?.getTime() === startOfDay(highlighted)?.getTime());
  const prev = idx > 0 ? days[idx - 1] : null;
  const text = buildFilmstripCaption({
    day: day || { date: highlighted, _skeleton: true },
    prev,
    formatDate: (d) => Utils.formatDateShort(d),
  });
  _caption.textContent = text;
  _caption.hidden = !text;
}

function syncLogToday() {
  if (!_logBtn) return;
  const last = lastWeighInDate(Selectors.selectProcessedData(StateManager.getState()));
  const status = staleWeighInStatus(last, new Date());
  _logBtn.hidden = !status.stale;
  if (status.stale) {
    _logBtn.textContent = status.label;
    _logBtn.title = status.label;
  }
}

function sync() {
  syncCaption();
  syncLogToday();
  const wiBar = document.getElementById("chart-whatif-bar");
  if (wiBar) {
    wiBar.hidden = Selectors.selectChartMode(StateManager.getState()) !== "weight";
  }
}

export const ChartChrome = {
  init() {
    _caption = document.getElementById("chart-filmstrip-caption");
    _logBtn = document.getElementById("chart-log-today");
    _wiSlider = document.getElementById("wi-cal-slider");
    _wiVal = document.getElementById("wi-cal-val");
    _wiPreview = document.getElementById("wi-preview-text");
    _wiClear = document.getElementById("wi-clear-btn");

    _logBtn?.addEventListener("click", () => DayInspector.openToday());
    _wiSlider?.addEventListener("input", syncWhatIf);
    _wiClear?.addEventListener("click", () => {
      if (_wiSlider) _wiSlider.value = "0";
      StateManager.dispatch({ type: ActionTypes.SET_SIMULATION_OVERLAY, payload: null });
      syncWhatIf();
    });

    StateManager.subscribeToSpecificEvent("state:highlightedDateChanged", sync);
    StateManager.subscribeToSpecificEvent("state:chartModeChanged", sync);
    StateManager.subscribeToSpecificEvent("state:displayStatsUpdated", () => { sync(); syncWhatIf(); });
    StateManager.subscribeToSpecificEvent("state:initializationComplete", () => { sync(); syncWhatIf(); });
    StateManager.subscribeToSpecificEvent("state:settingsChanged", sync);
    sync();
    syncWhatIf();
  },
};
