// js/ui/masterUpdater.js
// Orchestrates updates to all chart visuals based on state changes.

import { StateManager } from "../core/stateManager.js";
import { scales, brushes, zoom, initializeChartSetup } from "./chartSetup.js";
import { ui } from "./uiCache.js";
import { Utils } from "../core/utils.js";
import { DomainManager } from "../core/domainManager.js";
import {
  FocusChartUpdater,
  ContextChartUpdater,
  BalanceChartUpdater,
  RateChartUpdater,
  TDEEDiffChartUpdater,
  ScatterPlotUpdater,
  setTransitionStateRef,
} from "./chartUpdaters.js";
import { CONFIG } from "../config.js";
import { ChartInteractions } from "../interactions/chartInteractions.js";
import * as Selectors from "../core/selectors.js";
import { DataService } from "../core/dataService.js";
import { VisibilityManager } from "./visibilityManager.js";

/**
 * Gets the calculated width and height for a specific chart's drawing area.
 * Reads directly from the scales object.
 * @param {'focus'|'balance'|'rate'|'tdeeDiff'|'scatter'|'context'} chartKey - The key for the chart.
 * @returns {{width: number, height: number}}
 */
function _getChartDimensionsFromScales(chartKey) {
  let width = 0,
    height = 0;
  try {
    let xScale, yScale;
    switch (chartKey) {
      case "focus":
        xScale = scales.x;
        yScale = scales.y;
        break;
      case "context":
        xScale = scales.xContext;
        yScale = scales.yContext;
        break;
      case "balance":
        xScale = scales.xBalance;
        yScale = scales.yBalance;
        break;
      case "rate":
        xScale = scales.xRate;
        yScale = scales.yRate;
        break;
      case "tdeeDiff":
        xScale = scales.xTdeeDiff;
        yScale = scales.yTdeeDiff;
        break;
      case "scatter":
        xScale = scales.xScatter;
        yScale = scales.yScatter;
        break;
      default:
        return { width: 0, height: 0 };
    }
    // Check if scales and their ranges exist before accessing them
    if (xScale?.range && yScale?.range) {
      const xRange = xScale.range();
      const yRange = yScale.range();
      if (xRange && xRange.length === 2 && yRange && yRange.length === 2) {
        width = Math.abs(xRange[1] - xRange[0]);
        height = Math.abs(yRange[0] - yRange[1]);
      }
    }
  } catch (e) {
    console.warn(
      `MasterUpdater Helper: Error getting dimensions for ${chartKey}`,
      e,
    );
  }
  width = Math.max(0, width);
  height = Math.max(0, height);
  return { width, height };
}

/** Updates the analysis range date input fields to match the current FOCUS CHART view */
function _updateAnalysisRangeInputsFromFocusScale() {
  const focusXDomain = scales.x?.domain(); // Read from scales
  if (
    focusXDomain &&
    focusXDomain.length === 2 &&
    focusXDomain[0] instanceof Date &&
    !isNaN(focusXDomain[0]) &&
    focusXDomain[1] instanceof Date &&
    !isNaN(focusXDomain[1])
  ) {
    const startNode = ui.analysisStartDateInput?.node?.();
    const endNode = ui.analysisEndDateInput?.node?.();
    const startDateStr = startNode?.type === "date"
      ? Utils.formatDate(focusXDomain[0])
      : Utils.formatDateDMY(focusXDomain[0]);
    const endDateStr = endNode?.type === "date"
      ? Utils.formatDate(focusXDomain[1])
      : Utils.formatDateDMY(focusXDomain[1]);
    ui.analysisStartDateInput?.property("value", startDateStr);
    ui.analysisEndDateInput?.property("value", endDateStr);
  } else {
    ui.analysisStartDateInput?.property("value", "");
    ui.analysisEndDateInput?.property("value", "");
  }
}

// --- MasterUpdater Object ---
function syncMetricLegend(chartMode) {
  const el = document.getElementById("chart-metric-legend");
  if (!el) return;
  if (chartMode === "calories") {
    el.hidden = false;
    el.innerHTML = `
      <span class="chart-legend-swatch chart-legend-swatch--intake"></span> Intake
      <span class="chart-legend-swatch chart-legend-swatch--wearable"></span> Wearable
      <span class="chart-legend-ring"></span> Ring = large disagreement
    `;
  } else if (chartMode === "tdee") {
    el.hidden = false;
    el.innerHTML = `
      <span class="chart-legend-swatch chart-legend-swatch--tdee"></span> Adaptive TDEE
      <span class="chart-legend-swatch chart-legend-swatch--wearable"></span> Wearable
      <span class="chart-legend-ring"></span> Ring = large disagreement
    `;
  } else {
    el.hidden = true;
    el.innerHTML = "";
  }
}

export const MasterUpdater = {
  _isUpdating: false, // Re-entry guard flag
  _pendingUpdate: false, // Flag to coalesce rapid updates

  /**
   * Updates all chart visuals based on the current state.
   * Reads data using selectors and calls ChartUpdaters.
   * @param {object} [options={}] - Options object.
   * @param {boolean} [options.isInteractive=false] - Flag indicating if update is during interaction (zoom/brush).
   */
  updateAllCharts(options = {}) {
    if (MasterUpdater._isUpdating) {
      MasterUpdater._pendingUpdate = true;
      return;
    }
    MasterUpdater._isUpdating = true;
    MasterUpdater._pendingUpdate = false;

    // Use requestAnimationFrame for smoother rendering, especially during interactions
    requestAnimationFrame(() => {
      try {
        const stateSnapshot = StateManager.getState(); // Get current state once
        setTransitionStateRef(stateSnapshot); // C4: feed settings to transition helper

        // --- Initialization Guard ---
        if (
          !Selectors.selectIsInitialized(stateSnapshot) ||
          !scales.x?.domain() ||
          !scales.y?.domain()
        ) {
          MasterUpdater._isUpdating = false; // Reset flag
          if (MasterUpdater._pendingUpdate) {
            setTimeout(() => MasterUpdater.updateAllCharts(options), 0);
          }
          return;
        }

        // --- Remove Loading Spinner ---
        const spinner = document.getElementById("loading-spinner");
        if (spinner) spinner.style.display = "none";

        // Performance Check: Visibility
        const isMainVisible = VisibilityManager.isVisible(ui.chartContainer?.node());
        if (!isMainVisible && options.isInteractive) {
          // Skip interactive updates if hidden
          MasterUpdater._isUpdating = false;
          return;
        }

        // --- Domain Updates (if not during interaction) ---
        if (!options.isInteractive) {
          DomainManager.updateDomainsOnInteraction();
        }

        // --- Get Necessary Data Using Selectors ---
        const filteredData = Selectors.selectFilteredData(stateSnapshot);
        const processedData = Selectors.selectProcessedData(stateSnapshot);
        const regressionResult = stateSnapshot.regressionResult;
        const activeHoverData = Selectors.selectActiveHoverData(stateSnapshot);
        const highlightedDate = Selectors.selectHighlightedDate(stateSnapshot);
        const pinnedTooltipData = Selectors.selectPinnedTooltipData(stateSnapshot);
        const annotations = Selectors.selectAnnotations(stateSnapshot);
        const plateaus = Selectors.selectPlateaus(stateSnapshot);
        const trendChangePoints = Selectors.selectTrendChangePoints(stateSnapshot);
        const goal = Selectors.selectGoal(stateSnapshot);
        const goalAchievedDate = Selectors.selectGoalAchievedDate(stateSnapshot);
        const visibility = Selectors.selectSeriesVisibility(stateSnapshot);
        const chartMode = Selectors.selectChartMode(stateSnapshot);

        const visibleValidSmaData = filteredData.filter((d) => d.sma != null);
        const visibleValidEmaData = filteredData.filter((d) => d.ema != null);
        const visibleRawWeightData = filteredData.filter((d) => d.value != null);

        // --- Get Pre-Calculated Line Data from State ---
        const goalLineData = Selectors.selectGoalLinePoints(stateSnapshot);
        const trendLine1Data = Selectors.selectTrendLine1Points(stateSnapshot);
        const trendLine2Data = Selectors.selectTrendLine2Points(stateSnapshot);

        // --- Dimension Recalculation & SVG Resizing ---
        const { width: focusWidth, height: focusHeight } = _getChartDimensionsFromScales("focus");
        const { width: contextWidth, height: contextHeight } = _getChartDimensionsFromScales("context");

        if (focusWidth <= 0 || focusHeight <= 0) {
          MasterUpdater._isUpdating = false;
          if (MasterUpdater._pendingUpdate) MasterUpdater.updateAllCharts(options);
          return;
        }

        // SVG resizing logic
        if (ui.svg) {
          ui.svg
            .attr("width", focusWidth + CONFIG.margins.focus.left + CONFIG.margins.focus.right)
            .attr("height", focusHeight + CONFIG.margins.focus.top + CONFIG.margins.focus.bottom);
          ui.svg.select("#clip-focus rect").attr("width", focusWidth).attr("height", focusHeight);
          ui.zoomCaptureRect?.attr("width", focusWidth).attr("height", focusHeight);
          zoom?.extent([[0, 0], [focusWidth, focusHeight]]);
          brushes.regression?.extent([[0, 0], [focusWidth, focusHeight]]);
          if (ui.regressionBrushGroup && !ui.regressionBrushGroup.empty() && brushes.regression) {
            ui.regressionBrushGroup.call(brushes.regression);
          }
        }

        if (ui.contextSvg && contextWidth > 0 && contextHeight > 0) {
          ui.contextSvg
            .attr("width", contextWidth + CONFIG.margins.context.left + CONFIG.margins.context.right)
            .attr("height", contextHeight + CONFIG.margins.context.top + CONFIG.margins.context.bottom);
          brushes.context?.extent([[0, 0], [contextWidth, contextHeight]]);
          if (ui.brushGroup && !ui.brushGroup.empty() && brushes.context) {
            ui.brushGroup.call(brushes.context);
          }
        }

        // --- Update Visual Components ---
        if (isMainVisible) {
          FocusChartUpdater.updateAxes(focusWidth, focusHeight, options);
          ContextChartUpdater.updateAxes();
          ui.svg?.select(".y-axis-label").text(
            chartMode === "calories" ? "Calories (kcal)" :
              chartMode === "tdee" ? "TDEE (kcal)" :
                "Weight (kg)",
          );

          if (chartMode !== "weight") {
            const metricData = filteredData
              .map((d) => ({
                ...d,
                value: chartMode === "calories"
                  ? d.calorieIntake
                  : (d.adaptiveTDEE ?? d.googleFitTDEE ?? d.trendTDEE),
                _metricMode: chartMode,
                _metricLabel: chartMode === "calories" ? "Calories" : "TDEE",
                _metricUnit: "kcal",
              }))
              .filter((d) => d.value != null);
            FocusChartUpdater.updateMetricMode(metricData, chartMode, options);
            ui.annotationsGroup?.style("display", "none");
            ui.plateauGroup?.style("display", "none");
            ui.phaseBandGroup?.style("display", "none");
            ui.trendChangeGroup?.style("display", "none");
            ui.goalAchievedGroup?.style("display", "none");
            ui.goalZoneRect?.style("display", "none");
            syncMetricLegend(chartMode);
            FocusChartUpdater.updateHighlightMarker(null, []);
            FocusChartUpdater.updateCrosshair(null, focusWidth, focusHeight);
            ContextChartUpdater.updateChart(processedData);
          } else {
            ui.smaLine?.style("stroke", null).style("filter", null);
            ui.metricOverlayLine?.style("display", "none").attr("d", "");
            ui.phaseBandGroup?.style("display", null);
            syncMetricLegend("weight");

            // Visibility Styles
            Object.keys(visibility).forEach((key) => {
              const isVisible = visibility[key];
              switch (key) {
                case "smaLine": ui.smaLine?.style("display", isVisible ? null : "none"); break;
                case "emaLine": ui.emaLine?.style("display", isVisible ? null : "none"); break;
                case "smaBand": ui.bandArea?.style("display", isVisible ? null : "none"); break;
                case "regression": ui.regressionLine?.style("display", isVisible ? null : "none"); break;
                case "trend1": ui.trendLine1?.style("display", isVisible ? null : "none"); break;
                case "trend2": ui.trendLine2?.style("display", isVisible ? null : "none"); break;
                case "goal":
                  ui.goalLine?.style("display", isVisible ? null : "none");
                  ui.goalZoneRect?.style("display", isVisible ? null : "none");
                  ui.goalAchievedGroup?.style("display", isVisible ? null : "none");
                  ui.corridorBand?.style("display", isVisible ? null : "none");
                  ui.corridorUpperLine?.style("display", isVisible ? null : "none");
                  ui.corridorLowerLine?.style("display", isVisible ? null : "none");
                  break;
                case "raw": ui.rawDotsGroup?.style("display", isVisible ? null : "none"); break;
                case "annotations": ui.annotationsGroup?.style("display", isVisible ? null : "none"); break;
                case "plateaus": ui.plateauGroup?.style("display", isVisible ? null : "none"); break;
                case "trendChanges": ui.trendChangeGroup?.style("display", isVisible ? null : "none"); break;
                case "rateMA": ui.rateMALine?.style("display", isVisible ? null : "none"); break;
              }
            });

          FocusChartUpdater.updatePaths(
            visibleValidSmaData,
            visibleValidEmaData,
            regressionResult,
            trendLine1Data,
            trendLine2Data,
            goalLineData,
            options,
          );
          FocusChartUpdater.updateDots(visibleRawWeightData, pinnedTooltipData, activeHoverData, options);
          FocusChartUpdater.updateHighlightMarker(highlightedDate, visibleRawWeightData);
          FocusChartUpdater.updateCrosshair(activeHoverData, focusWidth, focusHeight);
          FocusChartUpdater.updateAnnotations(annotations, processedData, options);
          FocusChartUpdater.updatePlateauRegions(plateaus, focusHeight, options);
          FocusChartUpdater.updatePhaseBands(
            Selectors.selectPeriodizationPhases(stateSnapshot),
            focusHeight,
            options,
          );
          FocusChartUpdater.updateTrendChangeMarkers(trendChangePoints, processedData, options);
          FocusChartUpdater.updateGoalVisuals(goal, goalAchievedDate, focusWidth, focusHeight, options);
          FocusChartUpdater.updateRegressionBrushDisplay(stateSnapshot.interactiveRegressionRange, focusWidth);

            ContextChartUpdater.updateChart(processedData);
          }
        }

        // Update Secondary Charts (only if visible)
        const isBalanceVisible = VisibilityManager.isVisible(ui.balanceChartContainer?.node());
        if (isBalanceVisible) {
          const { width: balWidth } = _getChartDimensionsFromScales("balance");
          BalanceChartUpdater.updateAxes(balWidth);
          BalanceChartUpdater.updateChart(filteredData, balWidth, options);
        }

        const isRateVisible = VisibilityManager.isVisible(ui.rateChartContainer?.node());
        if (isRateVisible) {
          const { width: rateWidth } = _getChartDimensionsFromScales("rate");
          RateChartUpdater.updateAxes(rateWidth);
          RateChartUpdater.updateChart(filteredData, rateWidth, options);
          RateChartUpdater.addHoverDots(filteredData);
        }

        const isTdeeDiffVisible = VisibilityManager.isVisible(ui.tdeeDiffContainer?.node());
        if (isTdeeDiffVisible) {
          const { width: tdeeWidth } = _getChartDimensionsFromScales("tdeeDiff");
          TDEEDiffChartUpdater.updateAxes(tdeeWidth);
          TDEEDiffChartUpdater.updateChart(filteredData, options);
          TDEEDiffChartUpdater.addHoverDots(filteredData);
        }

        // Update Correlation Scatter Plot (if visible)
        const isScatterVisible = VisibilityManager.isVisible(ui.correlationScatterContainer?.node());
        if (isScatterVisible) {
          const scatterData = Selectors.selectCorrelationScatterData(stateSnapshot) || [];
          ui.correlationScatterContainer?.select(".scatter-empty-state").remove();
          if (scatterData.length > 0 && scales.xScatter && scales.yScatter) {
            ui.correlationScatterSvg?.style("display", null);
            DomainManager._setScatterPlotDomains(stateSnapshot);
            ScatterPlotUpdater.updateAxes();
            ScatterPlotUpdater.updateChart(scatterData, options);
          } else {
            ui.correlationScatterSvg?.style("display", "none");
            ui.correlationScatterContainer
              ?.append("div")
              .attr("class", "scatter-empty-state chart-empty-state")
              .text("Need at least 2 overlapping weeks of net calorie balance and weight rate data in this range.");
          }
        }

        // Sync & UI Helpers
        if (!options.isInteractive) {
          ChartInteractions.syncBrushAndZoomToFocus();
        }
        _updateAnalysisRangeInputsFromFocusScale();
      } catch (error) {
        console.error("MasterUpdater: Error during updateAllCharts:", error);
      } finally {
        MasterUpdater._isUpdating = false;
        if (MasterUpdater._pendingUpdate) {
          setTimeout(() => MasterUpdater.updateAllCharts(options), 0);
        }
      }
    }); // End requestAnimationFrame
  },

  /**
   * Initializes the MasterUpdater by subscribing to relevant state changes.
   */
  init() {
    VisibilityManager.init();

    // Start observing main containers to trigger updates when they come into view
    const observerCallback = () => MasterUpdater.updateAllCharts();
    if (ui.chartContainer) VisibilityManager.observe(ui.chartContainer.node(), observerCallback);
    if (ui.balanceChartContainer) VisibilityManager.observe(ui.balanceChartContainer.node(), observerCallback);
    if (ui.rateChartContainer) VisibilityManager.observe(ui.rateChartContainer.node(), observerCallback);
    if (ui.tdeeDiffContainer) VisibilityManager.observe(ui.tdeeDiffContainer.node(), observerCallback);
    if (ui.correlationScatterContainer) VisibilityManager.observe(ui.correlationScatterContainer.node(), observerCallback);

    const directUpdateEvents = [
      "state:displayStatsUpdated",
      "state:visibilityChanged",
      "state:themeUpdated",
      "state:chartModeChanged",
      "state:highlightedDateChanged",
      "state:pinnedTooltipDataChanged",
      "state:activeHoverDataChanged",
      "state:interactiveRegressionRangeChanged",
      "state:trendConfigChanged",
      "state:goalChanged",
      "state:annotationsChanged",
      "state:periodizationPhasesChanged",
      "state:settingsChanged",
    ];

    directUpdateEvents.forEach((eventName) => {
      StateManager.subscribeToSpecificEvent(eventName, () => {
        MasterUpdater.updateAllCharts({ isInteractive: false });
      });
    });

    StateManager.subscribeToSpecificEvent("state:correlationDataUpdated", (payload) => {
      const isScatterVisible = VisibilityManager.isVisible(ui.correlationScatterContainer?.node());
      if (!isScatterVisible) return;

      try {
        const stateSnapshot = StateManager.getState();
        if (payload.data && scales.xScatter && scales.yScatter) {
          DomainManager._setScatterPlotDomains(stateSnapshot);
          ScatterPlotUpdater.updateAxes();
          ScatterPlotUpdater.updateChart(payload.data);
        }
      } catch (error) {
        console.error("[MasterUpdater] Error updating scatter plot:", error);
      }
    },
    );

    StateManager.subscribeToSpecificEvent("state:initializationComplete", () => {
      setTimeout(() => MasterUpdater.updateAllCharts({ isInteractive: false }), 50);
    },
    );
  },
};
