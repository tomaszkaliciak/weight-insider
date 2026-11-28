// js/interactions/eventHandlers.js
// Handles user interactions, focusing on dispatching actions to StateManager.

import * as d3 from 'd3';
import { StateManager, ActionTypes } from "../core/stateManager.js";
import { ui } from "../ui/uiCache.js";
import {
  scales,
  brushes,
  zoom,
  initializeChartSetup,
} from "../ui/chartSetup.js";
import { CONFIG } from "../config.js";
import { Utils } from "../core/utils.js";
import { DomainManager } from "../core/domainManager.js";
import { MasterUpdater } from "../ui/masterUpdater.js";
import { FocusChartUpdater } from "../ui/chartUpdaters.js";
import * as Selectors from "../core/selectors.js";
import { TooltipManager } from "./tooltipManager.js";
import { ChartInteractions } from "./chartInteractions.js";
import { FormHandlers } from "./formHandlers.js";
import { UIInteractions } from "./uiInteractions.js";
import { ResizeHandler } from "./resizeHandler.js";
import { resolveThisPhase, phaseLabel } from "../core/phaseHelpers.js";
import { setChartMode } from "../ui/chartMode.js";

export const EventHandlers = {
  // --- Setup ---
  setupAll() {
    // Use ResizeObserver monitoring the Fullscreen Element (.chart-section)
    // This is more reliable as it is the element that actually changes state
    const chartSection = document.querySelector('.chart-section');
    if (chartSection) {
      const ro = new ResizeObserver((entries) => {
        // Trigger resize handler whenever specific layout element changes
        ResizeHandler.handleResize();
      });
      ro.observe(chartSection);
    } else if (ui.chartContainer && ui.chartContainer.node()) {
      // Fallback to container if section is missing
      const ro = new ResizeObserver(() => ResizeHandler.handleResize());
      ro.observe(ui.chartContainer.node());
    }

    // Backup listener for window resize
    window.addEventListener("resize", ResizeHandler.handleResize);
    ui.themeToggle?.on("click", UIInteractions.handleThemeToggle);
    d3.select("#goal-setting-form").on(
      "submit",
      FormHandlers.handleGoalSubmit,
    );
    ui.annotationForm?.on("submit", (event) => {
      import("../core/annotationManager.js")
        .then(({ AnnotationManager }) => {
          AnnotationManager.handleSubmit(event);
        })
        .catch((err) => console.error("Failed to load AnnotationManager", err));
    });
    ui.updateAnalysisRangeBtn?.on(
      "click",
      FormHandlers.handleAnalysisRangeUpdate,
    );
    ui.analysisStartDateInput?.on(
      "change.range",
      FormHandlers.handleAnalysisRangeInputChange,
    );
    ui.analysisEndDateInput?.on(
      "change.range",
      FormHandlers.handleAnalysisRangeInputChange,
    );
    // Analysis range preset buttons (7D, 30D, 90D, All, This phase)
    d3.selectAll('.preset-btn[data-range]').on('click', function () {
      const spinner = document.getElementById('loading-spinner');
      if (spinner) spinner.style.display = 'block';

      const range = this.getAttribute('data-range');
      const stateSnapshot = StateManager.getState();
      const processedData = Selectors.selectProcessedData(stateSnapshot);
      if (!processedData || processedData.length === 0) {
        if (spinner) spinner.style.display = 'none';
        return;
      }

      const lastDate = processedData[processedData.length - 1]?.date;
      const firstDate = processedData[0]?.date;
      if (!(lastDate instanceof Date) || !(firstDate instanceof Date)) {
        if (spinner) spinner.style.display = 'none';
        return;
      }

      let newStart, newEnd;
      newEnd = new Date(new Date(lastDate).setHours(23, 59, 59, 999));

      if (range === 'all') {
        newStart = new Date(new Date(firstDate).setHours(0, 0, 0, 0));
      } else if (range === 'phase') {
        const phase = resolveThisPhase(
          Selectors.selectPeriodizationPhases(stateSnapshot),
          lastDate,
        );
        if (!phase?.startDate || !phase?.endDate) {
          if (spinner) spinner.style.display = 'none';
          Utils.showStatusMessage("No phase detected yet.", "warn", 2000);
          return;
        }
        newStart = new Date(new Date(phase.startDate).setHours(0, 0, 0, 0));
        newEnd = new Date(new Date(phase.endDate).setHours(23, 59, 59, 999));
      } else {
        const days = parseInt(range, 10);
        if (isNaN(days) || days <= 0) {
          if (spinner) spinner.style.display = 'none';
          return;
        }
        newStart = new Date(lastDate);
        newStart.setDate(newStart.getDate() - days);
        newStart.setHours(0, 0, 0, 0);
      }

      const startNode = ui.analysisStartDateInput?.node?.();
      const endNode = ui.analysisEndDateInput?.node?.();
      const startStr = startNode?.type === "date"
        ? Utils.formatDate(newStart) : Utils.formatDateDMY(newStart);
      const endStr = endNode?.type === "date"
        ? Utils.formatDate(newEnd) : Utils.formatDateDMY(newEnd);
      ui.analysisStartDateInput?.property("value", startStr);
      ui.analysisEndDateInput?.property("value", endStr);

      document.querySelectorAll('.preset-btn[data-range]').forEach((btn) => {
        btn.classList.toggle('active', btn === this);
      });

      StateManager.dispatch({ type: ActionTypes.SET_ANALYSIS_RANGE, payload: { start: newStart, end: newEnd } });
      StateManager.dispatch({ type: ActionTypes.SET_PINNED_TOOLTIP, payload: null });
      StateManager.dispatch({ type: ActionTypes.SET_HIGHLIGHTED_DATE, payload: null });
      StateManager.dispatch({ type: ActionTypes.SET_INTERACTIVE_REGRESSION_RANGE, payload: { start: null, end: null } });

      if (scales.x) scales.x.domain([newStart, newEnd]);
      ChartInteractions.syncBrushAndZoomToFocus();
      MasterUpdater.updateAllCharts({ isInteractive: false });
      const phase = range === 'phase'
        ? resolveThisPhase(Selectors.selectPeriodizationPhases(stateSnapshot), lastDate)
        : null;
      Utils.showStatusMessage(
        range === 'all' ? 'Range set to all data.'
          : range === 'phase' ? `Range set to this ${phaseLabel(phase?.type)} phase.`
          : `Range set to ${range} days.`,
        "info",
        1500,
      );
    });

    const customRangeToggle = document.getElementById("chart-custom-range-toggle");
    const customRangePanel = document.getElementById("chart-custom-range-panel");
    const trendToggle = document.getElementById("chart-trendlines-toggle");
    const trendPanel = document.getElementById("chart-trendlines-panel");

    customRangeToggle?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!customRangePanel) return;
      const open = customRangePanel.hidden;
      customRangePanel.hidden = !open;
      customRangeToggle.setAttribute("aria-expanded", String(open));
      if (open && trendPanel && !trendPanel.hidden) {
        trendPanel.hidden = true;
        trendToggle?.setAttribute("aria-expanded", "false");
      }
    });

    trendToggle?.addEventListener("click", (e) => {
      e.stopPropagation();
      if (!trendPanel) return;
      const open = trendPanel.hidden;
      trendPanel.hidden = !open;
      trendToggle.setAttribute("aria-expanded", String(open));
      if (open && customRangePanel && !customRangePanel.hidden) {
        customRangePanel.hidden = true;
        customRangeToggle?.setAttribute("aria-expanded", "false");
      }
    });

    document.getElementById("updateAnalysisRange")?.addEventListener("click", () => {
      if (customRangePanel) {
        customRangePanel.hidden = true;
        customRangeToggle?.setAttribute("aria-expanded", "false");
      }
    });

    document.addEventListener("click", (e) => {
      if (customRangePanel && !customRangePanel.hidden && !e.target.closest(".chart-custom-range-wrap")) {
        customRangePanel.hidden = true;
        customRangeToggle?.setAttribute("aria-expanded", "false");
      }
      if (trendPanel && !trendPanel.hidden && !e.target.closest(".chart-trendlines-wrap")) {
        trendPanel.hidden = true;
        trendToggle?.setAttribute("aria-expanded", "false");
      }
    });
    d3.selectAll('.chart-mode-btn[data-chart-mode]').on('click', function () {
      const chartMode = setChartMode(this.getAttribute('data-chart-mode') || 'weight');
      const labels = {
        weight: 'Showing weight trend.',
        calories: 'Showing calories over time.',
        tdee: 'Showing TDEE over time.',
        rate: 'Showing weekly rate of change.',
      };
      Utils.showStatusMessage(
        labels[chartMode] || 'Showing weight trend.',
        "info",
        1800,
      );
    });
    d3.select("#chart-reset-btn").on("click", () => {
      ChartInteractions.resetToFullRange();
    });
    ui.whatIfSubmitBtn?.on("click", FormHandlers.handleWhatIfSubmit);
    ui.whatIfIntakeInput?.on("keydown", (event) => {
      if (event.key === "Enter") FormHandlers.handleWhatIfSubmit(event);
    });
    ui.whatIfDurationInput?.on("keydown", (event) => {
      if (event.key === "Enter") FormHandlers.handleWhatIfSubmit(event);
    });
    const trendInputs = [
      ui.trendStartDateInput,
      ui.trendInitialWeightInput,
      ui.trendWeeklyIncrease1Input,
      ui.trendWeeklyIncrease2Input,
    ];
    trendInputs.forEach((input) =>
      input?.on("input.trend", FormHandlers.handleTrendlineInputChange),
    );

    // Remove redundant brush/zoom listener attachments - they are now set in chartSetup.js
    // if (brushes.context && ui.brushGroup) {
    //   ui.brushGroup.on(
    //     "brush.handler end.handler",
    //     ChartInteractions.contextBrushed,
    //   );
    // }
    // if (zoom && ui.zoomCaptureRect) {
    //   ui.zoomCaptureRect.on("zoom", ChartInteractions.zoomed);
    // }
    // if (brushes.regression && ui.regressionBrushGroup) {
    //   ui.regressionBrushGroup.on(
    //     "end.handler",
    //     ChartInteractions.regressionBrushed,
    //   );
    // }

    ui.svg?.on("click", ChartInteractions.handleBackgroundClick); // Use ChartInteractions

    d3.select("body").on("click.cardToggle", (event) => {
      const toggleButton = event.target.closest(".card-toggle-btn");
      const heading = event.target.closest("h2");
      if (toggleButton && toggleButton.closest(".card.collapsible")) {
        UIInteractions.handleCardToggle(toggleButton);
      } else if (
        heading &&
        !toggleButton &&
        heading.closest(".card.collapsible")
      ) {
        const cardSection = heading.closest(".card.collapsible");
        const btn = cardSection?.querySelector(".card-toggle-btn");
        if (btn) {
          event.preventDefault();
          UIInteractions.handleCardToggle(btn);
        }
      }
    });

  },
};
