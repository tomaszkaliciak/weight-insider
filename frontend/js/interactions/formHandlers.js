// js/interactions/formHandlers.js
// Handles interactions with form elements like goal setting, trendlines, date ranges, etc.

import { StateManager, ActionTypes } from "../core/stateManager.js";
import { ui } from "../ui/uiCache.js";
import { scales } from "../ui/chartSetup.js";
import { CONFIG } from "../config.js";
import { Utils } from "../core/utils.js";
import * as Selectors from "../core/selectors.js";
import { ChartInteractions } from "./chartInteractions.js";
import { MasterUpdater } from "../ui/masterUpdater.js";

// Debounced handler for analysis range date inputs
const debouncedRangeInputChange = Utils.debounce(() => {
  const startVal = ui.analysisStartDateInput?.property("value");
  const endVal = ui.analysisEndDateInput?.property("value");
  const startDate = Utils.parseDateInput(startVal);
  const endDate = Utils.parseDateInput(endVal);

  if (
    startDate instanceof Date &&
    !isNaN(startDate) &&
    endDate instanceof Date &&
    !isNaN(endDate) &&
    startDate <= endDate
  ) {
    const newStart = new Date(startDate.setHours(0, 0, 0, 0));
    const newEnd = new Date(endDate.setHours(23, 59, 59, 999));
    const currentRange = Selectors.selectAnalysisRange(StateManager.getState());

    if (
      currentRange.start?.getTime() !== newStart.getTime() ||
      currentRange.end?.getTime() !== newEnd.getTime()
    ) {
      StateManager.dispatch({ type: ActionTypes.SET_ANALYSIS_RANGE, payload: { start: newStart, end: newEnd } });
      StateManager.dispatch({ type: ActionTypes.SET_PINNED_TOOLTIP, payload: null });
      StateManager.dispatch({ type: ActionTypes.SET_HIGHLIGHTED_DATE, payload: null });
      StateManager.dispatch({ type: ActionTypes.SET_INTERACTIVE_REGRESSION_RANGE, payload: { start: null, end: null } });

      if (scales.x) scales.x.domain([newStart, newEnd]);
      ChartInteractions.syncBrushAndZoomToFocus(); // Sync chart view
      MasterUpdater.updateAllCharts({ isInteractive: false }); // Redraw charts

      Utils.showStatusMessage("Analysis range updated from input.", "info", 1500);
    } else {
    }
  } else if (startVal || endVal) {
    Utils.showStatusMessage("Invalid date range. Use DD-MM-YYYY.", "error");
  }
}, 400); // Debounce for 400ms


export const FormHandlers = {
  handleTrendlineInputChange() {
    const startDateVal = ui.trendStartDateInput?.property("value");
    const initialWeightVal = ui.trendInitialWeightInput?.property("value");
    const weeklyIncrease1Val = ui.trendWeeklyIncrease1Input?.property("value");
    const weeklyIncrease2Val = ui.trendWeeklyIncrease2Input?.property("value");

    const parsedStartDate = startDateVal ? Utils.parseDateInput(startDateVal) : null;
    StateManager.dispatch({
      type: ActionTypes.UPDATE_TREND_CONFIG, // Use ActionTypes
      payload: {
        startDate: parsedStartDate,
        initialWeight: initialWeightVal,
        weeklyIncrease1: weeklyIncrease1Val,
        weeklyIncrease2: weeklyIncrease2Val,
      },
    });
  },

  handleGoalSubmit(event) {
    event.preventDefault();
    const weightVal = ui.goalWeightInput?.property("value");
    const dateVal = ui.goalDateInput?.property("value");
    const rateVal = ui.goalTargetRateInput?.property("value");

    // Parse values to proper types (weight and rate as numbers, date as Date object)
    const parsedWeight = weightVal ? parseFloat(weightVal) : null;
    const parsedRate = rateVal ? parseFloat(rateVal) : null;
    const parsedDate = dateVal ? Utils.parseDateInput(dateVal) : null;

    if (parsedWeight == null || isNaN(parsedWeight) || !(parsedDate instanceof Date) || isNaN(parsedDate.getTime())) {
      Utils.showStatusMessage("Set a target weight and target date to activate goal tracking.", "warn", 3500);
      return;
    }

    StateManager.dispatch({
      type: ActionTypes.LOAD_GOAL, // Use ActionTypes
      payload: {
        weight: parsedWeight,
        date: parsedDate,
        targetRate: parsedRate != null && !isNaN(parsedRate) ? parsedRate : null,
      },
    });
    Promise.all([
      import("../core/goalManager.js"),
      import("../core/strategyService.js"),
    ])
      .then(([{ GoalManager }, { StrategyService }]) => {
        GoalManager.save();
        StrategyService.syncFromGoal({
          weight: parsedWeight,
          date: parsedDate,
          targetRate: parsedRate != null && !isNaN(parsedRate) ? parsedRate : null,
        });
        Utils.showStatusMessage("Goal & strategy saved. Daily calorie target updated.", "success", 3200);
      })
      .catch((err) => console.error("Failed to save goal / sync strategy", err));
  },

  handleAnalysisRangeUpdate() {
    debouncedRangeInputChange.flush(); // Use internal debounced function
  },

  handleAnalysisRangeInputChange() {
    debouncedRangeInputChange(); // Use internal debounced function
  },

  handleWhatIfSubmit(event) {
    event.preventDefault();
    const futureIntake = parseFloat(ui.whatIfIntakeInput.property("value"));
    const durationDays = parseInt(ui.whatIfDurationInput.property("value"), 10);
    const resultDisplay = ui.whatIfResultDisplay;

    resultDisplay.classed("error", false).text("Calculating...");
    if (isNaN(futureIntake) || isNaN(durationDays) || durationDays <= 0) {
      resultDisplay.classed("error", true).text("Please enter valid intake and duration > 0.");
      return;
    }
    const stateSnapshot = StateManager.getState();
    const currentDisplayStats = Selectors.selectDisplayStats(stateSnapshot);
    const tdeeEstimate =
      currentDisplayStats.avgTDEE_Adaptive ??
      currentDisplayStats.avgTDEE_WgtChange ??
      currentDisplayStats.avgExpenditureGFit;
    const tdeeSource =
      tdeeEstimate === currentDisplayStats.avgTDEE_Adaptive ? "Adaptive" :
        tdeeEstimate === currentDisplayStats.avgTDEE_WgtChange ? "Trend" : "GFit";

    if (tdeeEstimate == null || isNaN(tdeeEstimate)) {
      resultDisplay.classed("error", true).text(`Cannot project: TDEE estimate unavailable.`);
      return;
    }
    const dailyNetBalance = futureIntake - tdeeEstimate;
    const dailyWeightChangeKg = dailyNetBalance / CONFIG.KCALS_PER_KG;
    const totalWeightChangeKg = dailyWeightChangeKg * durationDays;
    const startWeight = currentDisplayStats.currentSma ?? currentDisplayStats.currentWeight;
    if (startWeight == null || isNaN(startWeight)) {
      resultDisplay.classed("error", true).text("Cannot project: Current weight unknown.");
      return;
    }
    const projectedWeight = startWeight + totalWeightChangeKg;
    const fv = Utils.formatValue;
    resultDisplay.html(
      `Based on ${tdeeSource} TDEE ≈ ${fv(tdeeEstimate, 0)} kcal:<br> Est. change: ${fv(totalWeightChangeKg, 1)} kg in ${durationDays} days. (${fv((totalWeightChangeKg / durationDays) * 7, 1)} kg/wk)<br> Projected Weight: <strong>${fv(projectedWeight, 1)} kg</strong>.`
    );
  },

  // Add a setup function if needed to attach listeners managed by this module
  // setup() { ... }
};
