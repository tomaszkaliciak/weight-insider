// js/main.js
// Main application entry point and initialization sequence.

import { ui, cacheSelectors } from "./ui/uiCache.js";
import { initializeChartSetup } from "./ui/chartSetup.js";
import { EventHandlers } from "./interactions/eventHandlers.js";
import { DataService } from "./core/dataService.js";
import { StateManager, ActionTypes } from "./core/stateManager.js";
import { DomainManager } from "./core/domainManager.js";
import { StatsManager } from "./core/statsManager.js";
import { ThemeManager } from "./core/themeManager.js";
import { GoalManager } from "./core/goalManager.js";
import { AnnotationManager } from "./core/annotationManager.js";
import { MasterUpdater } from "./ui/masterUpdater.js";
import { StatsDisplayRenderer } from "./ui/renderers/statsDisplayRenderer.js";
import { AnnotationListRenderer } from "./ui/renderers/annotationListRenderer.js";
import { PeriodizationRenderer } from "./ui/renderers/periodizationRenderer.js";
import { GoalAlertRenderer } from "./ui/renderers/goalAlertRenderer.js";
import { GoalInlineStatusRenderer } from "./ui/renderers/goalInlineStatusRenderer.js";
import { GoalHistoryRenderer } from "./ui/renderers/goalHistoryRenderer.js";
import { DataHealthRenderer } from "./ui/renderers/dataHealthRenderer.js";
import { CalorieHeatmapRenderer } from "./ui/renderers/calorieHeatmapRenderer.js";
import { RecentLogTableRenderer } from "./ui/renderers/recentLogTableRenderer.js";
import { NutritionAuditRenderer } from "./ui/renderers/nutritionAuditRenderer.js";
import { Utils } from "./core/utils.js";
import { CONFIG } from "./config.js";
import * as Selectors from "./core/selectors.js";
import { ResizeHandler } from "./interactions/resizeHandler.js";
import { ProgressRing } from "./ui/components/progressRing.js";
import { KeyboardNav } from "./interactions/keyboardNav.js";
import { WeeklyReviewRenderer } from "./ui/renderers/weeklyReviewRenderer.js";
import { TodayGlanceRenderer } from "./ui/renderers/todayGlanceRenderer.js";
import { MetabolicAdaptationRenderer } from "./ui/renderers/metabolicAdaptationRenderer.js";
import { GoalSimulatorRenderer } from "./ui/renderers/goalSimulatorRenderer.js";
import { DataTableModal } from "./ui/dataTableModal.js";
import { WeeklyCheckinModal } from "./ui/weeklyCheckinModal.js";
import { StrategyModal } from "./ui/strategyModal.js";
import { ChartControls } from "./ui/chartControls.js";
import { WidgetVisibility } from "./ui/widgetVisibility.js";
import { WorkspaceTabs } from "./ui/workspaceTabs.js";
import { MobileNav } from "./ui/mobileNav.js";
import { ManualEntryService } from "./core/manualEntryService.js";
import { DateInputUX } from "./interactions/dateInputUX.js";
import { SettingsService } from "./core/settingsService.js";
import { SettingsPanel } from "./ui/settingsPanel.js";
import { CalorieBudgetChip } from "./ui/calorieBudgetChip.js";
import { WhatIfOverlayRenderer } from "./ui/renderers/whatIfOverlayRenderer.js";
import { QuickMode } from "./ui/quickMode.js";
import { CommandPalette } from "./ui/components/commandPalette.js";
import { DayInspector } from "./ui/dayInspector.js";
import { StatsExplainer } from "./ui/statsExplainer.js";
import { ChartChrome } from "./ui/chartChrome.js";
import { WidgetEmptiness } from "./ui/widgetEmptinessSync.js";
import { SyncController } from "./ui/syncController.js";

/**
 * Defers renderer.init() until the element with anchorId enters the viewport.
 * Falls back to eager init if the element does not exist or IntersectionObserver
 * is unavailable.
 * @param {{ init: Function }} renderer
 * @param {string} anchorId - ID of the bento widget to observe.
 */
function lazyInit(renderer, anchorId) {
  const el = document.getElementById(anchorId);
  if (!el) {
    console.warn(`[LazyInit] Container #${anchorId} not found, skipping ${renderer.name || 'renderer'}`);
    return; // Don't initialize if element doesn't exist
  }
  if (typeof IntersectionObserver === 'undefined') {
    renderer.init();
    return;
  }
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries[0].isIntersecting) {
        observer.disconnect();
        renderer.init();
      }
    },
    { rootMargin: '300px' }, // start loading 300 px before widget is visible
  );
  observer.observe(el);
}

// --- Helper to safely initialize renderers only if their containers exist ---
function safeInit(renderer, containerId) {
  if (!containerId || document.getElementById(containerId)) {
    renderer.init();
  } else {
    console.warn(`[Main Init] Container #${containerId} not found, skipping ${renderer.name || 'renderer'}`);
  }
}

/**
 * Initializes the application step-by-step.
 */
async function initialize() {
  try {
    if (QuickMode.isActive()) {
      ThemeManager.init();
      await QuickMode.mount();
      return;
    }

    // 1. Cache UI Elements
    cacheSelectors();
    if (!ui.body || !ui.chartContainer) {
      throw new Error(
        "Essential UI elements (body, chartContainer) not found.",
      );
    }

    // Initialize Chart Controls, Workspace Tabs & Mobile Navigation
    ChartControls.init();
    WidgetVisibility.init();
    WorkspaceTabs.init();
    MobileNav.init();

    DateInputUX.init();

    // 1g. Settings panel + calorie budget chip + command palette
    SettingsPanel.init();
    CalorieBudgetChip.init();
    CommandPalette.init();
    DayInspector.init();
    StatsExplainer.init();
    ChartChrome.init();
    WidgetEmptiness.init();
    SyncController.init();

    document.getElementById("goal-open-strategy-btn")?.addEventListener("click", () => {
      StrategyModal.open();
    });



    // 2. Load Settings (persistent user settings, with schemaVersion + migrations)
    const loadedSettings = SettingsService.load();
    StateManager.dispatch({ type: "LOAD_SETTINGS", payload: loadedSettings });

    // Apply motion preference class to body so CSS can disable transitions globally.
    if (loadedSettings.animationsEnabled === false) {
      document.body.classList.add("motion-reduced");
    }
    // Expose animation speed as a CSS variable so component-level transitions can respect it.
    document.documentElement.style.setProperty("--motion-speed", String(loadedSettings.animationSpeed ?? 1));

    // 3. Initialize Theme (Reads localStorage, dispatches initial theme)
    ThemeManager.init(); // Sets up subscription and applies initial theme

    // 4. Initialize Persistence Managers (Load saved state, dispatch updates)
    GoalManager.init(); // Loads saved goal, dispatches LOAD_GOAL
    AnnotationManager.init(); // Loads saved annotations, dispatches LOAD_ANNOTATIONS

    // 5. Setup Event Handlers (Attaches listeners to UI elements)
    EventHandlers.setupAll();

    // 6. Initialize UI Modules that Subscribe to State
    // Critical renderers (above-the-fold or non-visual) are initialized immediately.
    // Below-the-fold bento widgets are deferred via lazyInit (IntersectionObserver)
    // so they only subscribe to state and build DOM once they are about to scroll
    // into view — reducing startup CPU and memory cost.

    // --- Critical: always initialize immediately ---
    MasterUpdater.init();
    TodayGlanceRenderer.init();
    AnnotationListRenderer.init();
    StatsDisplayRenderer.init();
    GoalAlertRenderer.init();
    GoalInlineStatusRenderer.init();
    GoalHistoryRenderer.init();
    ProgressRing.init();
    KeyboardNav.init();
    DataTableModal.init();
    WeeklyCheckinModal.init();
    StrategyModal.init();

    // Renderers across tabs
    PeriodizationRenderer.init();
    DataHealthRenderer.init();
    MetabolicAdaptationRenderer.init();
    GoalSimulatorRenderer.init();

    // --- Deferred: workspace tab modules ---
    lazyInit(RecentLogTableRenderer,   'recent-log-card');
    lazyInit(NutritionAuditRenderer,   'nutrition-audit-card');
    lazyInit(WeeklyReviewRenderer,     'weekly-review-card');
    lazyInit(CalorieHeatmapRenderer,   'calorie-heatmap-card');

    // What-If overlay: subscribes to state, draws on main chart when pinned.
    WhatIfOverlayRenderer.init();

    // 7. Fetch and Process Data
    await ManualEntryService.syncFromServer();
    const fetchedRaw = await DataService.fetchData();
    // Overlay any manually-entered records (localStorage) onto the fetched data.
    const rawDataObjects = ManualEntryService.mergeInto(fetchedRaw);
    const mergedData = DataService.mergeRawData(rawDataObjects);
    // Cache merged data so the settings panel can re-run the pipeline if analysis windows change.
    SettingsPanel.setCachedData(mergedData);
    // Apply processing steps sequentially using the new DataService methods.
    // Pass user-configured window values so they take effect from first load.
    const _s = loadedSettings;
    let processedData = DataService.calculateBodyComposition(mergedData);
    processedData = DataService.calculateSMAAndStdDev(processedData, _s.smaWindow);
    processedData = DataService.calculateEMA(processedData, _s.emaWindow);
    processedData = DataService.identifyOutliers(processedData);
    processedData = DataService.calculateRollingVolatility(processedData, _s.rollingVolatilityWindow);
    processedData = DataService.calculateDailyRatesAndTDEETrend(processedData);
    processedData = DataService.calculateAdaptiveTDEE(processedData); // Uses default window from CONFIG
    processedData = DataService.smoothRatesAndTDEEDifference(processedData);
    processedData = DataService.calculateRateMovingAverage(processedData);

    // 8. Set Initial Data in State
    StateManager.dispatch({
      type: "SET_INITIAL_DATA",
      payload: { rawData: mergedData, processedData: processedData, rawDataObjects: rawDataObjects },
    });
    if (fetchedRaw?.lastSync) {
      SyncController.setLastSync(fetchedRaw.lastSync);
    }

    // 9. Initialize Trend Config State from UI Defaults (after caching selectors)
    const initialStartDateVal = ui.trendStartDateInput?.property("value");

    StateManager.dispatch({
      type: "UPDATE_TREND_CONFIG",
      payload: {
        startDate: initialStartDateVal ? Utils.parseDateInput(initialStartDateVal) : null,
        initialWeight: ui.trendInitialWeightInput?.property("value"),
        weeklyIncrease1: ui.trendWeeklyIncrease1Input?.property("value"),
        weeklyIncrease2: ui.trendWeeklyIncrease2Input?.property("value"),
      },
    });

    // 10. Initialize Resize Handler (Binds window resize and fullscreen events)
    ResizeHandler.init();

    // 11. Initialize StatsManager (Sets up subscriptions for derived data calc)
    StatsManager.init(); // Sets up subscriptions, initial calc triggered by INITIALIZATION_COMPLETE

    // 11. Initialize Chart Setup (Creates SVGs, scales, axes - BEFORE domain setup)
    // If the chart widget was persisted as collapsed, its .widget-body has display:none
    // and getBoundingClientRect returns 0. Temporarily expand it for measurement only.
    const _chartSection = document.getElementById('chart-section');
    const _chartBody = _chartSection?.querySelector('.widget-body');
    const _chartWasCollapsed = _chartSection?.classList.contains('widget-collapsed');
  let _chartSetupOk = false;
  try {
    if (_chartWasCollapsed && _chartBody) {
      _chartSection.classList.remove('widget-collapsed');
      _chartBody.style.display = '';
    }
    _chartSetupOk = initializeChartSetup();
  } finally {
    // Always restore collapsed state, whether setup succeeds or throws
    if (_chartWasCollapsed && _chartBody) {
      _chartSection.classList.add('widget-collapsed');
      _chartBody.style.display = 'none';
    }
  }

    if (!_chartSetupOk) {
      throw new Error('Chart SVG/scale/axis setup failed.');
    }

    // 12. Initialize Domains (Reads state, sets scale domains, dispatches initial range/filter)
    const stateAfterData = StateManager.getState(); // Get state including processed data
    if (Selectors.selectProcessedData(stateAfterData)?.length > 0) {
      DomainManager.initializeDomains(stateAfterData); // Pass snapshot
    } else {
      console.warn(
        "[Main Init] No processed data available. Setting empty domains.",
      );
      DomainManager.setEmptyDomains();
      StateManager.dispatch({ type: "SET_FILTERED_DATA", payload: [] });
      StateManager.dispatch({ type: "SET_WEEKLY_SUMMARY", payload: [] });
      StateManager.dispatch({ type: "SET_CORRELATION_DATA", payload: [] });
      StateManager.dispatch({
        type: "SET_REGRESSION_RESULT",
        payload: { slope: null, intercept: null, points: [] },
      });
      StateManager.dispatch({ type: ActionTypes.SET_DISPLAY_STATS, payload: {} });
    }

    // 13. Restore Initial Viewport (if applicable)
    // Get the analysis range *after* domains have been initialized
    const stateAfterDomains = StateManager.getState();
    const initialAnalysisRange = Selectors.selectAnalysisRange(stateAfterDomains);
    ResizeHandler.restoreViewAfterResize(initialAnalysisRange); // Use ResizeHandler and pass range

    // 14. Final Signal: Initialization Complete -> Triggers initial calculations/renders
    StateManager.dispatch({ type: "INITIALIZATION_COMPLETE" });
  } catch (error) {
    console.error(`[Main Init] Initialization failed"`, error);
    StateManager.dispatch({ type: "INITIALIZATION_FAILED" });
    Utils.showCriticalErrorMessage(
      error.message || `An unknown error occurred`,
    );
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", initialize);
} else {
  setTimeout(initialize, 0);
}

// Register service worker and listen for data-update messages from the SW.
if ("serviceWorker" in navigator) {
  navigator.serviceWorker
    .register("/sw.js")
    .catch((err) => console.warn("[SW] Registration failed:", err));

  navigator.serviceWorker.addEventListener("message", (event) => {
    const { type } = event.data || {};
    if (type === "DATA_UPDATED") {
      Utils.showStatusMessage(
        "New data available — reload the page to apply.",
        "info",
        8000,
      );
    } else if (type === "SERVING_CACHED_DATA") {
      Utils.showStatusMessage(
        "You appear to be offline. Showing cached data.",
        "warn",
        5000,
      );
    }
  });
}
