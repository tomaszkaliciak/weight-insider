// js/interactions/chartInteractions.js
// Handles chart-specific user interactions like hover, click, brush, zoom.

import * as d3 from 'd3';
import { StateManager, ActionTypes } from "../core/stateManager.js";
import { ui } from "../ui/uiCache.js";
import { scales, brushes, zoom } from "../ui/chartSetup.js";
import { CONFIG } from "../config.js";
import { Utils } from "../core/utils.js";
import { MasterUpdater } from "../ui/masterUpdater.js";
import * as Selectors from "../core/selectors.js";
import { TooltipManager } from "./tooltipManager.js";
import { explainOutlier } from "../core/outlierExplainer.js";
import { hasTdeeDisagreement, tdeeDisagreementKcal } from "../core/tdeeDisagreement.js";


// Internal flags (not exported)
let isZooming = false;
let isBrushing = false;
let isDraggingRegressionBrush = false;

// Debounced function for handling the end of brush/zoom interactions
const debouncedInteractionEnd = Utils.debounce(
  () => {
    const state = StateManager.getState(); // Get current state

    // --- Final State Updates After Interaction ---
    // 1. Set final analysis range based on the *current* scales.x domain
    const finalXDomain = scales.x?.domain();
    if (
      finalXDomain &&
      finalXDomain[0] instanceof Date &&
      finalXDomain[1] instanceof Date
    ) {
      const finalAnalysisRange = {
        start: new Date(new Date(finalXDomain[0]).setHours(0, 0, 0, 0)), // Clone
        end: new Date(new Date(finalXDomain[1]).setHours(23, 59, 59, 999)), // Clone
      };
      // Avoid redundant dispatch if range hasn't actually changed from state
      const currentRange = Selectors.selectAnalysisRange(state);
      if (
        currentRange.start?.getTime() !== finalAnalysisRange.start.getTime() ||
        currentRange.end?.getTime() !== finalAnalysisRange.end.getTime()
      ) {
        StateManager.dispatch({
          type: ActionTypes.SET_ANALYSIS_RANGE, // Use ActionTypes
          payload: finalAnalysisRange,
        });
      }
    }

    // 2. Clear transient interaction states (like hover)
    if (Selectors.selectActiveHoverData(state)) {
      StateManager.dispatch({ type: ActionTypes.SET_ACTIVE_HOVER_DATA, payload: null }); // Use ActionTypes
    }

    // Reset interaction flags
    isZooming = false;
    isBrushing = false;
  },
  300, // Delay in ms after last interaction event (zoom/brush)
);

// Helper to get chart dimensions (consider moving to utils or chartSetup if used elsewhere)
function getChartDimensions(chartKey) {
  let width = 0, height = 0;
  try {
    if (chartKey === 'focus' && scales.x && scales.y) {
      const xRange = scales.x.range();
      const yRange = scales.y.range();
      width = Math.abs(xRange[1] - xRange[0]);
      height = Math.abs(yRange[0] - yRange[1]);
    }
    // Add cases for other charts if needed
  } catch (e) {
    console.warn(`ChartInteractions: Error getting dimensions for ${chartKey}`, e);
  }
  return { width, height };
}


export const ChartInteractions = {
  // --- Chart Hover Events ---
  dotMouseOver(event, d) {
    if (!d || !d.date) return;
    StateManager.dispatch({ type: ActionTypes.SET_ACTIVE_HOVER_DATA, payload: d }); // Use ActionTypes

    let tt = `<strong>${Utils.formatDateLong(d.date)}</strong>`;
    if (d._metricMode) {
      const decimals = d._metricMode === "rate" ? 2 : 0;
      tt += `<div style="margin-top: 4px;">${d._metricLabel}: ${Utils.formatValue(d.value, decimals)} ${d._metricUnit}</div>`;
      if (d._metricMode === "rate" && d.rateMovingAverage != null) {
        tt += `<div>Moving Avg: ${Utils.formatValue(d.rateMovingAverage, 2)} kg/wk</div>`;
      }
      tt += `<hr class="tooltip-hr"><div class="note pinned-note">Click to inspect this day.</div>`;
      TooltipManager.show(tt, event);
      return;
    }
    tt += `<div style="margin-top: 4px;">Weight: ${Utils.formatValue(d.value, 1)} KG</div>`;
    if (d.sma != null)
      tt += `<div>SMA (${CONFIG.movingAverageWindow}d): ${Utils.formatValue(d.sma, 1)} KG</div>`;
    if (d.value != null && d.sma != null) {
      const dev = d.value - d.sma;
      tt += `<div>Deviation: <span class="${dev >= 0 ? "positive" : "negative"}">${dev >= 0 ? "+" : ""}${Utils.formatValue(dev, 1)} KG</span></div>`;
    }
    if (d.isOutlier || d.isWaterSpike) {
      const processedData = Selectors.selectProcessedData(StateManager.getState()) || [];
      const recentCalories = processedData
        .slice(-30)
        .filter((p) => p.calorieIntake != null && p.calorieIntake > 0)
        .map((p) => p.calorieIntake);
      const avgCalories = recentCalories.length
        ? recentCalories.reduce((sum, value) => sum + value, 0) / recentCalories.length
        : null;
      const explanation = explainOutlier(d, avgCalories);
      const heading = d.isWaterSpike ? "Likely Water Spike" : "Potential Outlier";
      tt += `<div class="note outlier-note" style="margin-top: 4px;"><strong>${heading}</strong><br>${explanation.narrative}</div>`;
      if (d.outlierThresholdKg != null || d.anomalyScore != null) {
        tt += `<div style="margin-top:4px;">`;
        if (d.outlierThresholdKg != null) {
          tt += `Threshold: ${Utils.formatValue(d.outlierThresholdKg, 2)} kg<br>`;
        }
        if (d.anomalyScore != null) {
          tt += `Anomaly score: ${Utils.formatValue(d.anomalyScore, 2)}x`;
        }
        tt += `</div>`;
      }
    }

    const secondaryDataLines = [];
    if (d.netBalance != null) secondaryDataLines.push(`Balance: ${Utils.formatValue(d.netBalance, 0)} kcal`);
    if (d.smoothedWeeklyRate != null) secondaryDataLines.push(`Smoothed Rate: ${Utils.formatValue(d.smoothedWeeklyRate, 2)} kg/wk`);
    if (d.avgTdeeDifference != null) secondaryDataLines.push(`Avg TDEE Diff: ${Utils.formatValue(d.avgTdeeDifference, 0)} kcal`);
    const disagreeKcal = tdeeDisagreementKcal(d);
    if (hasTdeeDisagreement(d) && disagreeKcal != null) {
      const sign = disagreeKcal > 0 ? "+" : "";
      secondaryDataLines.push(`Wearable vs adaptive: ${sign}${Utils.formatValue(disagreeKcal, 0)} kcal`);
    }
    if (secondaryDataLines.length > 0) tt += `<hr class="tooltip-hr">${secondaryDataLines.join("<br>")}`;

    tt += `<hr class="tooltip-hr"><div class="note pinned-note">Click to inspect this day.</div>`;

    TooltipManager.show(tt, event);
  },

  dotMouseOut(event, d) {
    if (!d || !d.date) return;
    const currentHoverData = Selectors.selectActiveHoverData(StateManager.getState());
    if (currentHoverData?.date?.getTime() === d.date?.getTime()) {
      StateManager.dispatch({ type: ActionTypes.SET_ACTIVE_HOVER_DATA, payload: null }); // Use ActionTypes
    }
    TooltipManager.hide();
  },

  dotClick(event, d) {
    if (!d || !d.date) return;
    event.stopPropagation();
    StateManager.dispatch({ type: ActionTypes.SET_HIGHLIGHTED_DATE, payload: d.date });
    import("../ui/dayInspector.js").then(({ DayInspector }) => {
      DayInspector.open(d);
    });
  },

  balanceMouseOver(event, d) {
    if (!d || !d.date) return;
    const tt = `<strong>${Utils.formatDateLong(d.date)}</strong><br>Balance: ${Utils.formatValue(d.netBalance, 0)} kcal`;
    TooltipManager.show(tt, event);
  },
  balanceMouseOut(event, d) {
    TooltipManager.hide();
  },

  scatterMouseOver(event, d) {
    if (!d || !d.weekStartDate) return;
    const xLabel = d.xLabel || "Avg Net";
    const yLabel = d.yLabel || "Rate";
    const xUnit = d.xUnit || "";
    const yUnit = d.yUnit || "";
    const xValue = d.xValue ?? d.avgNetCal;
    const yValue = d.yValue ?? d.weeklyRate;
    const tt = `<strong>Week: ${Utils.formatDateShort(d.weekStartDate)}</strong><br>${xLabel}: <b>${Utils.formatValue(xValue, xUnit === "%" ? 0 : 2)}</b> ${xUnit}<br>${yLabel}: <b>${Utils.formatValue(yValue, yUnit === "kg/wk" ? 2 : yUnit === "%" ? 0 : 2)}</b> ${yUnit}`;
    TooltipManager.show(tt, event);
  },
  scatterMouseOut(event, d) {
    TooltipManager.hide();
  },

  annotationMouseOver(event, d) {
    if (!d) return;
    const tt = `<strong>Annotation (${Utils.formatDateShort(new Date(d.date))})</strong><br>${d.text}`;
    TooltipManager.show(tt, event);
  },
  annotationMouseOut(event, d) {
    TooltipManager.hide();
  },

  trendChangeMouseOver(event, d) {
    if (!d) return;
    const direction = d.magnitude > 0 ? "acceleration" : "deceleration";
    const rateChange = Math.abs(d.magnitude * 7);
    const tt = `<strong>Trend Change (${Utils.formatDateShort(d.date)})</strong><br>Significant ${direction} detected.<br>Rate Δ ≈ ${Utils.formatValue(rateChange, 2)} kg/wk`;
    TooltipManager.show(tt, event);
  },
  trendChangeMouseOut(event, d) {
    TooltipManager.hide();
  },

  // --- Goal Line Drag Interaction ---
  setupGoalDrag() {
    if (!ui.goalLineHit || ui.goalLineHit.empty()) return;

    // Import FormHandlers dynamically to avoid circular dependency if needed, 
    // OR direct import if safe (ChartInteractions <-> FormHandlers cycle is risk).
    // Better: Helper function or dispatch custom event.
    // Assuming FormHandlers imported via window or accessible.
    // Since FormHandlers imports ChartInteractions, importing FormHandlers here creates cycle.
    // Solution: Use UI inputs and Button click or window event.
    // OR just use StateManager directly if just updating state?
    // FormHandlers adds validation and persistence logic.
    // I will trigger the specific button click or duplicate logic (safer: button click).

    const dragBehavior = d3.drag()
      .on("start", function (event) {
        d3.select(this).classed("dragging", true);
        d3.select("body").style("cursor", "ns-resize");

        // Capture starting Y based on CURRENT input value (source of truth for line)
        const currentWeight = parseFloat(ui.goalWeightInput.property("value"));
        if (!isNaN(currentWeight) && scales.y) {
          this.startLineY = scales.y(currentWeight);
        } else {
          this.startLineY = event.y;
        }
      })
      .on("drag", function (event) {
        if (!scales.y || this.startLineY == null) return;

        const currentY = event.y;
        const dy = currentY - this.startLineY;

        // Visual Translation
        ui.goalLine.attr("transform", `translate(0, ${dy})`);
        ui.goalLineHit.attr("transform", `translate(0, ${dy})`);

        // Update Input
        const newWeight = scales.y.invert(currentY);
        ui.goalWeightInput.property("value", newWeight.toFixed(1));
      })
      .on("end", function (event) {
        d3.select(this).classed("dragging", false);
        d3.select("body").style("cursor", null);

        // Reset visual transform (State update will redraw correctly)
        ui.goalLine.attr("transform", null);
        ui.goalLineHit.attr("transform", null);

        // Trigger Update
        const form = Utils.getElementByIdSafe("goal-form");
        if (form) {
          form.dispatchEvent(new Event("submit"));
        }
      });

    ui.goalLineHit.call(dragBehavior);
  },

  // --- Brush and Zoom Handlers ---
  contextBrushed(event) {
    if (!event || !event.sourceEvent || event.sourceEvent.type === "zoom" || isBrushing) return;
    if (!event.selection && event.type !== "end") return;

    isBrushing = true;

    const selection = event.selection;
    if (!scales.xContext || !scales.x || !zoom) {
      console.warn("Context brush: scales or zoom not ready.");
      isBrushing = false;
      return;
    }

    const newXDomain = selection ? selection.map(scales.xContext.invert) : scales.xContext.domain();
    scales.x.domain(newXDomain); // Update focus scale

    // Sync zoom transform
    if (ui.zoomCaptureRect && !ui.zoomCaptureRect.empty()) {
      const [x0Pixel, x1Pixel] = selection || scales.xContext.range();
      const { width: focusW } = getChartDimensions("focus");
      if (!isNaN(x0Pixel) && !isNaN(x1Pixel) && focusW && x1Pixel > x0Pixel) {
        const k = focusW / (x1Pixel - x0Pixel);
        const tx = -x0Pixel * k;
        const newTransform = d3.zoomIdentity.translate(tx, 0).scale(k);
        StateManager.dispatch({ type: ActionTypes.SET_LAST_ZOOM_TRANSFORM, payload: { k: newTransform.k, x: newTransform.x, y: newTransform.y } }); // Use ActionTypes
        ui.zoomCaptureRect.on("zoom", null);
        ui.zoomCaptureRect.call(zoom.transform, newTransform);
        ui.zoomCaptureRect.on("zoom", ChartInteractions.zoomed); // Point to exported handler
      }
    }

    // Trigger lightweight update
    const allProcessedData = Selectors.selectProcessedData(StateManager.getState());
    const newFilteredData = allProcessedData.filter(d => d.date instanceof Date && d.date >= newXDomain[0] && d.date <= newXDomain[1]);
    StateManager.dispatch({ type: ActionTypes.SET_FILTERED_DATA, payload: newFilteredData }); // Use ActionTypes
    MasterUpdater.updateAllCharts({ isInteractive: true });

    if (event.type === "end") {
      debouncedInteractionEnd();
    }
    setTimeout(() => { isBrushing = false; }, 50);
  },

  zoomed(event) {
    if (!event || !event.sourceEvent || event.sourceEvent.type === "brush" || isZooming) return;

    isZooming = true;

    StateManager.dispatch({ type: ActionTypes.SET_LAST_ZOOM_TRANSFORM, payload: { k: event.transform.k, x: event.transform.x, y: event.transform.y } }); // Use ActionTypes

    if (!scales.xContext || !scales.x || !brushes.context) {
      console.warn("Zoom handler: scales or context brush not ready.");
      isZooming = false;
      return;
    }

    const newXDomain = event.transform.rescaleX(scales.xContext).domain();
    scales.x.domain(newXDomain); // Update focus scale

    // Sync context brush
    if (ui.brushGroup?.node()) {
      const newBrushSelection = newXDomain.map(scales.xContext);
      ui.brushGroup.on("brush.handler", null).on("end.handler", null);
      if (newBrushSelection.every((v) => !isNaN(v))) {
        ui.brushGroup.call(brushes.context.move, newBrushSelection);
      }
      ui.brushGroup.on("brush.handler end.handler", ChartInteractions.contextBrushed); // Point to exported handler
    }

    // Trigger lightweight update
    const allProcessedData = Selectors.selectProcessedData(StateManager.getState());
    const newFilteredData = allProcessedData.filter(d => d.date instanceof Date && d.date >= newXDomain[0] && d.date <= newXDomain[1]);
    StateManager.dispatch({ type: ActionTypes.SET_FILTERED_DATA, payload: newFilteredData }); // Use ActionTypes
    MasterUpdater.updateAllCharts({ isInteractive: true });

    debouncedInteractionEnd();

    setTimeout(() => { isZooming = false; }, 50);
  },

  regressionBrushed(event) {
    if (!event || event.type !== "end" || !event.sourceEvent || isDraggingRegressionBrush) return;

    isDraggingRegressionBrush = true;

    const selection = event.selection;
    let newRange = { start: null, end: null };
    let rangeUpdated = false;
    const currentRange = Selectors.selectInteractiveRegressionRange(StateManager.getState());

    if (selection && selection[0] !== selection[1]) {
      if (!scales.x) { isDraggingRegressionBrush = false; return; }
      const startDate = scales.x.invert(selection[0]);
      const endDate = scales.x.invert(selection[1]);
      if (!(startDate instanceof Date) || !(endDate instanceof Date) || isNaN(startDate) || isNaN(endDate)) {
        isDraggingRegressionBrush = false; return;
      }
      newRange = { start: startDate, end: endDate };
      const toleranceMs = 86400000 / 4;
      if (Math.abs((currentRange.start?.getTime() ?? -Infinity) - startDate.getTime()) > toleranceMs ||
        Math.abs((currentRange.end?.getTime() ?? -Infinity) - endDate.getTime()) > toleranceMs) {
        rangeUpdated = true;
      }
    } else {
      if (currentRange.start || currentRange.end) { rangeUpdated = true; }
    }

    if (rangeUpdated) {
      StateManager.dispatch({ type: ActionTypes.SET_INTERACTIVE_REGRESSION_RANGE, payload: newRange }); // Use ActionTypes
      StateManager.dispatch({ type: ActionTypes.SET_PINNED_TOOLTIP, payload: null }); // Use ActionTypes
      Utils.showStatusMessage(newRange.start ? "Regression range updated." : "Regression range reset.", "info", 1500);
    } else {
      MasterUpdater.updateAllCharts({ isInteractive: false });
    }
    setTimeout(() => { isDraggingRegressionBrush = false; }, 50);
  },

  // --- Other Chart Interactions ---
  handleBackgroundClick(event) {
    const targetNode = event.target;
    const isInteractive = targetNode.closest(".raw-dot, .phase-band, .annotation-marker-group, .trend-change-marker-group, .legend-item, .handle, .selection, .overlay, .highlightable");
    const isBackground = targetNode === ui.zoomCaptureRect?.node() || targetNode === ui.svg?.node() || targetNode === ui.focus?.node() || targetNode === ui.chartArea?.node();

    if (isBackground && !isInteractive) {
      const currentState = StateManager.getState();
      if (Selectors.selectHighlightedDate(currentState)) {
        StateManager.dispatch({ type: ActionTypes.SET_HIGHLIGHTED_DATE, payload: null }); // Use ActionTypes
      }
      if (Selectors.selectPinnedTooltipData(currentState)) {
        StateManager.dispatch({ type: ActionTypes.SET_PINNED_TOOLTIP, payload: null }); // Use ActionTypes
        TooltipManager.hide(); // Use TooltipManager
      }
      const currentRegRange = Selectors.selectInteractiveRegressionRange(currentState);
      if (currentRegRange.start || currentRegRange.end) {
        StateManager.dispatch({ type: ActionTypes.SET_INTERACTIVE_REGRESSION_RANGE, payload: { start: null, end: null } }); // Use ActionTypes
        if (brushes.regression && ui.regressionBrushGroup && !ui.regressionBrushGroup.empty()) {
          ui.regressionBrushGroup.on(".brush", null).on(".end", null);
          ui.regressionBrushGroup.call(brushes.regression.move, null);
          ui.regressionBrushGroup.on("end.handler", ChartInteractions.regressionBrushed); // Point to exported handler
        }
      }
    }
  },

  statDateClickWrapper(event) {
    if (event.currentTarget && event.currentTarget.__highlightDate) {
      ChartInteractions.statDateClick(event.currentTarget.__highlightDate); // Point to exported handler
    }
  },

  statDateClick(date) {
    if (!(date instanceof Date) || isNaN(date.getTime())) return;
    const dateMs = date.getTime();
    const stateSnapshot = StateManager.getState();
    const processedData = Selectors.selectProcessedData(stateSnapshot);
    if (!processedData || processedData.length === 0) return;

    let closestPoint = null;
    let minDiff = Infinity;
    processedData.forEach((p) => {
      if (p.date instanceof Date && !isNaN(p.date)) {
        const diff = Math.abs(p.date.getTime() - dateMs);
        if (diff < minDiff) { minDiff = diff; closestPoint = p; }
      }
    });
    if (!closestPoint) return;

    const currentHighlight = Selectors.selectHighlightedDate(stateSnapshot);
    if (currentHighlight?.getTime() === closestPoint.date.getTime()) {
      StateManager.dispatch({ type: ActionTypes.SET_HIGHLIGHTED_DATE, payload: null }); // Use ActionTypes
      StateManager.dispatch({ type: ActionTypes.SET_PINNED_TOOLTIP, payload: null }); // Use ActionTypes
    } else {
      StateManager.dispatch({ type: ActionTypes.SET_HIGHLIGHTED_DATE, payload: closestPoint.date }); // Use ActionTypes
    }

    if (!scales.x || !scales.xContext || !zoom || !brushes.context) return;
    const { width: focusW } = getChartDimensions("focus");
    if (!focusW) return;
    const xDomain = scales.x.domain();
    if (!xDomain.every((d) => d instanceof Date && !isNaN(d))) return;

    const viewWidthMs = xDomain[1].getTime() - xDomain[0].getTime();
    const halfViewMs = viewWidthMs / 2;
    const targetStartTime = closestPoint.date.getTime() - halfViewMs;
    const [minDate, maxDate] = scales.xContext.domain();
    if (!(minDate instanceof Date) || !(maxDate instanceof Date) || isNaN(minDate) || isNaN(maxDate)) return;
    const minTime = minDate.getTime();
    const maxTime = maxDate.getTime();
    let clampedStartTime = Math.max(minTime, targetStartTime);
    let clampedEndTime = clampedStartTime + viewWidthMs;
    if (clampedEndTime > maxTime) {
      clampedEndTime = maxTime;
      clampedStartTime = Math.max(minTime, clampedEndTime - viewWidthMs);
    }
    if (clampedEndTime < clampedStartTime) clampedEndTime = clampedStartTime;

    const finalDomain = [new Date(clampedStartTime), new Date(clampedEndTime)];
    scales.x.domain(finalDomain);

    const finalAnalysisRange = {
      start: new Date(new Date(finalDomain[0]).setHours(0, 0, 0, 0)),
      end: new Date(new Date(finalDomain[1]).setHours(23, 59, 59, 999)),
    };
    StateManager.dispatch({ type: ActionTypes.SET_ANALYSIS_RANGE, payload: finalAnalysisRange }); // Use ActionTypes

    ChartInteractions.syncBrushAndZoomToFocus(); // Point to exported handler
    TooltipManager.hide(); // Use TooltipManager
  },

  resetToFullRange() {
    if (!scales.x || !scales.xContext) return;
    const fullDomain = scales.xContext.domain();
    if (!fullDomain?.every((d) => d instanceof Date && !isNaN(d))) return;
    scales.x.domain(fullDomain);
    StateManager.dispatch({
      type: ActionTypes.SET_ANALYSIS_RANGE,
      payload: {
        start: new Date(new Date(fullDomain[0]).setHours(0, 0, 0, 0)),
        end: new Date(new Date(fullDomain[1]).setHours(23, 59, 59, 999)),
      },
    });
    StateManager.dispatch({ type: ActionTypes.SET_PINNED_TOOLTIP, payload: null });
    StateManager.dispatch({ type: ActionTypes.SET_HIGHLIGHTED_DATE, payload: null });
    ChartInteractions.syncBrushAndZoomToFocus();
    MasterUpdater.updateAllCharts({ isInteractive: false, kind: "discrete" });
    Utils.showStatusMessage("Chart reset to all available data.", "info", 1800);
  },

  syncBrushAndZoomToFocus() {
    if (!scales.x || !scales.xContext || !brushes.context || !zoom) return;
    const { width: focusW } = getChartDimensions("focus");
    if (!focusW) return;
    const currentFocusDomain = scales.x.domain();
    if (!currentFocusDomain.every((d) => d instanceof Date && !isNaN(d))) return;

    const [x0Pixel, x1Pixel] = currentFocusDomain.map(scales.xContext);
    if (isNaN(x0Pixel) || isNaN(x1Pixel) || x1Pixel - x0Pixel <= 0) return;
    const k = focusW / (x1Pixel - x0Pixel);
    const tx = -x0Pixel * k;
    const newTransform = d3.zoomIdentity.translate(tx, 0).scale(k);

    StateManager.dispatch({ type: ActionTypes.SET_LAST_ZOOM_TRANSFORM, payload: { k: newTransform.k, x: newTransform.x, y: newTransform.y } }); // Use ActionTypes

    if (ui.zoomCaptureRect && !ui.zoomCaptureRect.empty()) {
      ui.zoomCaptureRect.on("zoom", null);
      ui.zoomCaptureRect.call(zoom.transform, newTransform);
      ui.zoomCaptureRect.on("zoom", ChartInteractions.zoomed); // Point to exported handler
    }
    if (ui.brushGroup?.node()) {
      const newBrushSelection = currentFocusDomain.map(scales.xContext);
      if (newBrushSelection.every((v) => !isNaN(v))) {
        ui.brushGroup.on("brush.handler", null).on("end.handler", null);
        ui.brushGroup.call(brushes.context.move, newBrushSelection);
        ui.brushGroup.on("brush.handler end.handler", ChartInteractions.contextBrushed); // Point to exported handler
      }
    }
  },

};
