// js/ui/renderers/todayGlanceRenderer.js
// Unified top cockpit providing Today Weight & Corridor, Energy Target + Day Type + Weekly Flex Bank,
// and Live Fitatu Macros, without duplicated KPI cards elsewhere on the page.

import { StateManager } from "../../core/stateManager.js";
import { AdaptiveMacroCoach } from "../../core/adaptiveMacroCoach.js";
import { SyncController } from "../syncController.js";
import { SettingsService } from "../../core/settingsService.js";
import { Utils } from "../../core/utils.js";
import { WeeklyCheckinModal } from "../weeklyCheckinModal.js";
import { StrategyModal } from "../strategyModal.js";

const DAY_TYPES = [
  { id: "auto", label: "Auto" },
  { id: "normal", label: "Normal" },
  { id: "training", label: "Training" },
  { id: "rest", label: "Rest" },
];

const WEEK_MS = 7 * 86400000;

function isCheckinDue(settings) {
  const ts = settings?.lastCheckinTimestamp;
  if (!ts) return true;
  const parsed = new Date(ts).getTime();
  return !Number.isFinite(parsed) || Date.now() - parsed >= WEEK_MS;
}

export const TodayGlanceRenderer = {
  _container: null,
  _showSettingsPopover: false,

  init() {
    this._container = document.getElementById("today-glance-content");
    if (!this._container) {
      console.warn("[TodayGlanceRenderer] Container #today-glance-content not found.");
      return;
    }

    const render = () => this._render();
    StateManager.subscribeToSpecificEvent("state:displayStatsUpdated", render);
    StateManager.subscribeToSpecificEvent("state:filteredDataChanged", render);
    StateManager.subscribeToSpecificEvent("state:settingsChanged", render);
    StateManager.subscribeToSpecificEvent("state:initializationComplete", render);

    const s = StateManager.getState();
    if (s.isInitialized) {
      this._render();
    }
  },

  _formatNumber(val) {
    if (val == null || isNaN(val)) return "—";
    return Math.round(val).toLocaleString();
  },

  _render() {
    if (!this._container) return;

    const glance = AdaptiveMacroCoach.getTodayGlance();
    if (!glance || !glance.plan) return;

    const {
      plan,
      dayType = "normal",
      dayTypeSetting = "normal",
      dailyCalorieTarget,
      weeklyFlexBank,
      intake,
      remaining,
      percentages,
      corridorStatus,
      isToday,
      dateString,
    } = glance;
    const settings = StateManager.getState().settings || {};
    const lastSync = SyncController.getLastSync();
    const activeTargets = plan.activeTargets || plan.targets;
    const effectiveTarget = dailyCalorieTarget ?? plan.activeDailyCalorieTarget ?? plan.avgDailyCalorieTarget;
    const checkinDue = isCheckinDue(settings);

    let dateDisplay = "Today";
    if (dateString) {
      const parts = dateString.split("-");
      if (parts.length === 3) {
        const d = new Date(
          parseInt(parts[0], 10),
          parseInt(parts[1], 10) - 1,
          parseInt(parts[2], 10),
        );
        dateDisplay = isToday
          ? `Today, ${Utils.formatDateShort(d)}`
          : Utils.formatDateShort(d);
      }
    }

    const phaseLabels = {
      maintenance: "Maintenance",
      cut: "Cut",
      bulk: "Bulk",
    };
    const phaseLabel = phaseLabels[plan.phase] || "Maintenance";

    let corridorBadge = "";
    if (plan.phase === "maintenance" && plan.maintenanceCorridor) {
      const corridorText = `${plan.maintenanceCorridor.min} – ${plan.maintenanceCorridor.max} kg`;
      if (corridorStatus === "in_corridor") {
        corridorBadge = `<div class="glance-corridor-status in_corridor">In corridor (${corridorText})</div>`;
      } else if (corridorStatus === "below_corridor") {
        corridorBadge = `<div class="glance-corridor-status below_corridor">Below corridor (${corridorText})</div>`;
      } else {
        corridorBadge = `<div class="glance-corridor-status above_corridor">Above corridor (${corridorText})</div>`;
      }
    } else if (plan.phase === "cut") {
      corridorBadge = `<div class="glance-corridor-status below_corridor">Target pace: ${plan.targetRateKgWk.toFixed(2)} kg/wk</div>`;
    } else if (plan.phase === "bulk") {
      corridorBadge = `<div class="glance-corridor-status above_corridor">Target pace: +${plan.targetRateKgWk.toFixed(2)} kg/wk</div>`;
    }

    const remainingKcal = remaining.calories;
    const remainingPill =
      remainingKcal >= 0
        ? `<span class="glance-remaining-pill positive">Remaining: ${this._formatNumber(remainingKcal)} kcal</span>`
        : `<span class="glance-remaining-pill surplus">Surplus: +${this._formatNumber(Math.abs(remainingKcal))} kcal</span>`;

    let syncInfo = "";
    if (lastSync?.timestamp) {
      try {
        const syncDate = new Date(lastSync.timestamp);
        const timeStr = syncDate.toLocaleTimeString([], {
          hour: "2-digit",
          minute: "2-digit",
        });
        syncInfo = `Sync ${timeStr}`;
      } catch {
        syncInfo = "Synced";
      }
    }

    const currentWeightDisplay = glance.weight != null ? glance.weight.toFixed(1) : "—";
    const smaDisplay = glance.currentSma != null ? glance.currentSma.toFixed(1) : "—";
    const rateSign = glance.rate > 0 ? "+" : "";
    const rateDisplay = `${rateSign}${(glance.rate || 0).toFixed(2)} kg/wk`;

    let flexBankHtml = "";
    if (weeklyFlexBank && weeklyFlexBank.daysCount > 0) {
      const banked = weeklyFlexBank.bankedKcal;
      const bankSign = banked > 0 ? "+" : "";
      const bankTone = banked >= 0 ? "positive" : "surplus";
      flexBankHtml = `<span class="glance-flex-bank ${bankTone}" title="Cumulative budget margin across ${weeklyFlexBank.daysCount} completed day(s) this week">7d Flex: <strong>${bankSign}${banked.toLocaleString()} kcal</strong> (${weeklyFlexBank.daysCount}d)</span>`;
    }

    this._container.innerHTML = `
      <div class="today-glance-header">
        <div class="glance-title-wrap">
          <div class="glance-title">Today Cockpit</div>
          <button type="button" class="glance-badge glance-badge-phase" id="glance-phase-toggle" title="Quick macro & phase presets">
            ${phaseLabel}
          </button>
          <span class="glance-badge glance-badge-date">${dateDisplay}</span>
        </div>
        <div class="glance-meta">
          ${syncInfo ? `<span class="glance-badge glance-badge-date" title="Last sync timestamp">${syncInfo}</span>` : ""}
          <button type="button" class="glance-btn-secondary" id="glance-strategy-direct-btn" title="Configure diet phase, custom rate, and macros">
            Strategy
          </button>
          <button type="button" class="glance-btn-checkin" id="glance-checkin-btn" title="${checkinDue ? "Weekly Coach Check-In is due (7+ days)" : "Open Weekly Coach Check-In"}">
            Check-In${checkinDue ? `<span class="glance-checkin-due">Due</span>` : ""}
          </button>
          <button type="button" class="glance-btn-sync" id="glance-sync-btn" title="Sync latest Fitatu meals and Health Connect weight">
            Sync
          </button>
        </div>
      </div>

      ${this._showSettingsPopover ? this._renderPopoverHTML(settings) : ""}

      <div class="today-glance-grid">
        <div class="glance-col">
          <div class="glance-col-label">
            <span>Weight &amp; Corridor</span>
            <span>7d Trend</span>
          </div>
          <div>
            <div class="glance-weight-val">
              ${currentWeightDisplay} <span class="unit">kg</span>
            </div>
            ${corridorBadge}
          </div>
          <div class="glance-col-subtext">
            SMA <strong>${smaDisplay} kg</strong> · Rate <strong>${rateDisplay}</strong>
          </div>
        </div>

        <div class="glance-col">
          <div class="glance-col-label">
            <span>Energy Target${dayTypeSetting === "auto" ? ` · Auto (${dayType})` : ""}</span>
            <div class="glance-daytype-switch" id="glance-daytype-btns" role="group" aria-label="Day type target">
              ${DAY_TYPES.map(
                (dt) =>
                  `<button type="button" class="glance-daytype-btn ${dayTypeSetting === dt.id ? "active" : ""}" data-day-type="${dt.id}">${dt.label}</button>`,
              ).join("")}
            </div>
          </div>
          <div>
            <div class="glance-calories-header">
              <span class="glance-calories-consumed">${this._formatNumber(intake.calories)}</span>
              <span class="glance-calories-target">/ ${this._formatNumber(effectiveTarget)} kcal (${percentages.calories}%)</span>
            </div>
            ${remainingPill}
            <div class="glance-progress-track" title="${percentages.calories}% of daily target">
              <div class="glance-progress-fill ${percentages.calories > 110 ? "over" : ""}" style="width: ${Math.min(100, percentages.calories)}%"></div>
            </div>
          </div>
          <div class="glance-col-subtext glance-col-subtext-split">
            <span>TDEE <strong>${this._formatNumber(plan.tdee)} kcal</strong></span>
            ${flexBankHtml}
          </div>
        </div>

        <div class="glance-col">
          <div class="glance-col-label">
            <span>Macros (Fitatu)</span>
            <span>${plan.proteinPerKg} g/kg</span>
          </div>
          <div class="glance-macro-list">
            <div class="glance-macro-item">
              <div class="glance-macro-row">
                <span class="glance-macro-name">Protein</span>
                <span class="glance-macro-stats">
                  <strong>${this._formatNumber(intake.protein)}</strong> / ${activeTargets.protein} g (${percentages.protein}%)
                </span>
              </div>
              <div class="glance-macro-track">
                <div class="glance-macro-fill protein" style="width: ${Math.min(100, percentages.protein)}%"></div>
              </div>
            </div>

            <div class="glance-macro-item">
              <div class="glance-macro-row">
                <span class="glance-macro-name">Fat</span>
                <span class="glance-macro-stats">
                  <strong>${this._formatNumber(intake.fat)}</strong> / ${activeTargets.fat} g (${percentages.fat}%)
                </span>
              </div>
              <div class="glance-macro-track">
                <div class="glance-macro-fill fat" style="width: ${Math.min(100, percentages.fat)}%"></div>
              </div>
            </div>

            <div class="glance-macro-item">
              <div class="glance-macro-row">
                <span class="glance-macro-name">Carbs</span>
                <span class="glance-macro-stats">
                  <strong>${this._formatNumber(intake.carbs)}</strong> / ${activeTargets.carbs} g (${percentages.carbs}%)
                </span>
              </div>
              <div class="glance-macro-track">
                <div class="glance-macro-fill carbs" style="width: ${Math.min(100, percentages.carbs)}%"></div>
              </div>
            </div>

            ${
              intake.fiber != null && intake.fiber > 0
                ? `
            <div class="glance-macro-item">
              <div class="glance-macro-row">
                <span class="glance-macro-name">Fiber</span>
                <span class="glance-macro-stats">
                  <strong>${this._formatNumber(intake.fiber)}</strong> / ${activeTargets.fiber || 30} g
                </span>
              </div>
              <div class="glance-macro-track">
                <div class="glance-macro-fill fiber" style="width: ${Math.min(100, percentages.fiber)}%"></div>
              </div>
            </div>
            `
                : ""
            }
          </div>
          <div class="glance-col-subtext">
            Protein target <strong>${activeTargets.protein} g</strong> · Need <strong>${remaining.protein} g</strong>
          </div>
        </div>
      </div>
    `;

    this._bindEvents();
  },

  _renderPopoverHTML(settings) {
    const currentPhase = settings.dietPhase || "maintenance";
    const currentProtein = settings.proteinPerKg != null ? parseFloat(settings.proteinPerKg) : 2.0;
    const currentStyle = settings.dietStyle || "balanced";

    return `
      <div class="glance-popover" id="glance-settings-popover">
        <div class="glance-popover-title">Quick Coaching Presets</div>

        <div class="glance-popover-group">
          <label>Diet Phase</label>
          <div class="glance-btn-group">
            <button type="button" class="glance-btn-option ${currentPhase === "maintenance" ? "active" : ""}" data-setting="dietPhase" data-val="maintenance">Maintenance</button>
            <button type="button" class="glance-btn-option ${currentPhase === "cut" ? "active" : ""}" data-setting="dietPhase" data-val="cut">Cut</button>
            <button type="button" class="glance-btn-option ${currentPhase === "bulk" ? "active" : ""}" data-setting="dietPhase" data-val="bulk">Bulk</button>
          </div>
        </div>

        <div class="glance-popover-group">
          <label>Target Protein</label>
          <div class="glance-btn-group">
            <button type="button" class="glance-btn-option ${currentProtein === 1.8 ? "active" : ""}" data-setting="proteinPerKg" data-val="1.8">1.8 g/kg</button>
            <button type="button" class="glance-btn-option ${currentProtein === 2.0 ? "active" : ""}" data-setting="proteinPerKg" data-val="2.0">2.0 g/kg</button>
            <button type="button" class="glance-btn-option ${currentProtein === 2.2 ? "active" : ""}" data-setting="proteinPerKg" data-val="2.2">2.2 g/kg</button>
          </div>
        </div>

        <div class="glance-popover-group">
          <label>Macro Split</label>
          <div class="glance-btn-group">
            <button type="button" class="glance-btn-option ${currentStyle === "balanced" ? "active" : ""}" data-setting="dietStyle" data-val="balanced">Balanced</button>
            <button type="button" class="glance-btn-option ${currentStyle === "low_carb" ? "active" : ""}" data-setting="dietStyle" data-val="low_carb">Low Carb</button>
            <button type="button" class="glance-btn-option ${currentStyle === "athletic" ? "active" : ""}" data-setting="dietStyle" data-val="athletic">High Carb</button>
          </div>
        </div>

        <div class="glance-popover-footer">
          <button type="button" class="glance-btn-checkin glance-popover-strategy-btn" id="glance-open-strategy-btn">
            Open Full Strategy Setup
          </button>
        </div>
      </div>
    `;
  },

  _bindEvents() {
    const phaseBtn = document.getElementById("glance-phase-toggle");
    phaseBtn?.addEventListener("click", (e) => {
      e.stopPropagation();
      this._showSettingsPopover = !this._showSettingsPopover;
      this._render();
    });

    const openStrategy = (e) => {
      e.stopPropagation();
      this._showSettingsPopover = false;
      this._render();
      StrategyModal.open();
    };
    document.getElementById("glance-open-strategy-btn")?.addEventListener("click", openStrategy);
    document.getElementById("glance-strategy-direct-btn")?.addEventListener("click", openStrategy);

    document.getElementById("glance-sync-btn")?.addEventListener("click", () => {
      SyncController.triggerSync();
    });

    document.getElementById("glance-checkin-btn")?.addEventListener("click", () => {
      WeeklyCheckinModal.open();
    });

    this._container.querySelectorAll("[data-day-type]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const dayType = btn.dataset.dayType;
        SettingsService.save({ dayType });
        StateManager.dispatch({
          type: "UPDATE_SETTINGS",
          payload: { dayType },
        });
        const newPlan = AdaptiveMacroCoach.calculatePlan();
        AdaptiveMacroCoach.applyPlan(newPlan, { silent: true });
        this._render();
      });
    });

    this._container.querySelectorAll(".glance-btn-option").forEach((btn) => {
      btn.addEventListener("click", (e) => {
        e.stopPropagation();
        const settingKey = btn.dataset.setting;
        let val = btn.dataset.val;
        if (settingKey === "proteinPerKg") val = parseFloat(val);

        SettingsService.save({ [settingKey]: val });
        StateManager.dispatch({
          type: "UPDATE_SETTINGS",
          payload: { [settingKey]: val },
        });

        const newPlan = AdaptiveMacroCoach.calculatePlan();
        AdaptiveMacroCoach.applyPlan(newPlan);

        this._showSettingsPopover = false;
        this._render();
      });
    });

    const closeListener = (e) => {
      if (
        this._showSettingsPopover &&
        !e.target.closest("#glance-settings-popover") &&
        !e.target.closest("#glance-phase-toggle")
      ) {
        this._showSettingsPopover = false;
        this._render();
        document.removeEventListener("click", closeListener);
      }
    };
    if (this._showSettingsPopover) {
      setTimeout(() => document.addEventListener("click", closeListener), 10);
    }
  },
};
