// js/ui/strategyModal.js
// Modal dialog for managing Diet Strategies & Phases (Maintenance, Cut, Bulk).

import { StrategyService } from "../core/strategyService.js";
import { StateManager } from "../core/stateManager.js";
import * as Selectors from "../core/selectors.js";

const CUT_PRESETS = [-0.25, -0.5, -0.75, -1.0];
const BULK_PRESETS = [0.15, 0.25, 0.35, 0.5];
const CORRIDOR_PRESETS = [0.5, 0.75, 1.0];
const WEEKEND_SURPLUS_PRESETS = [0, 200, 300, 400];

function roundTo(val, decimals = 2) {
  const factor = 10 ** decimals;
  return Math.round(val * factor) / factor;
}

export const StrategyModal = {
  _modal: null,
  _overlay: null,
  _contentContainer: null,
  _isOpen: false,
  _currentForm: null,

  init() {
    this._createDOM();
    this._bindEvents();
  },

  _createDOM() {
    if (document.getElementById("strategy-modal")) {
      this._modal = document.getElementById("strategy-modal");
      this._overlay = document.getElementById("modal-overlay");
      this._contentContainer = document.getElementById("strategy-modal-body");
      return;
    }

    const modal = document.createElement("div");
    modal.id = "strategy-modal";
    modal.className = "modal strategy-modal";
    modal.setAttribute("aria-hidden", "true");
    modal.setAttribute("role", "dialog");
    modal.setAttribute("aria-labelledby", "strategy-title");

    modal.innerHTML = `
      <div class="strategy-modal-content">
        <div class="strategy-modal-header">
          <h2 id="strategy-title">Diet Strategy &amp; Phase Setup</h2>
          <button type="button" class="close-modal" id="close-strategy-modal" aria-label="Close Modal">×</button>
        </div>
        <div class="strategy-modal-body" id="strategy-modal-body"></div>
        <div class="strategy-modal-footer">
          <button type="button" class="btn-checkin-cancel" id="strategy-cancel-btn">Cancel</button>
          <button type="button" class="btn-strategy-save" id="strategy-save-btn">Activate Strategy</button>
        </div>
      </div>
    `;

    document.body.appendChild(modal);
    this._modal = modal;
    this._overlay = document.getElementById("modal-overlay");
    this._contentContainer = document.getElementById("strategy-modal-body");
  },

  _bindEvents() {
    const closeBtn = document.getElementById("close-strategy-modal");
    const cancelBtn = document.getElementById("strategy-cancel-btn");
    const saveBtn = document.getElementById("strategy-save-btn");

    if (closeBtn) closeBtn.addEventListener("click", () => this.close());
    if (cancelBtn) cancelBtn.addEventListener("click", () => this.close());
    if (saveBtn) {
      saveBtn.addEventListener("click", () => {
        if (this._currentForm) {
          StrategyService.saveStrategy(this._currentForm);
          this.close();
        }
      });
    }

    if (this._overlay) {
      this._overlay.addEventListener("click", () => {
        if (this._isOpen) this.close();
      });
    }

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && this._isOpen) {
        this.close();
      }
    });
  },

  open() {
    const current = StrategyService.getStrategy();
    this._currentForm = { ...current };
    this._renderBody();

    if (this._modal) {
      this._modal.classList.add("open");
      this._modal.setAttribute("aria-hidden", "false");
    }
    if (this._overlay) {
      this._overlay.classList.add("visible");
      this._overlay.setAttribute("aria-hidden", "false");
    }
    this._isOpen = true;
  },

  close() {
    if (this._modal) {
      this._modal.classList.remove("open");
      this._modal.setAttribute("aria-hidden", "true");
    }
    if (this._overlay) {
      this._overlay.classList.remove("visible");
      this._overlay.setAttribute("aria-hidden", "true");
    }
    this._isOpen = false;
  },

  _getCurrentWeight() {
    const stats = Selectors.selectDisplayStats(StateManager.getState());
    return stats?.currentSma ?? stats?.currentWeight ?? 75;
  },

  _formatForecast(progress) {
    const {
      strategy,
      dailyCalorieTarget,
      weekdayCalorieTarget,
      weekendCalorieTarget,
      weekendSurplusKcal,
      dailyDeficitOrSurplus,
      projectedFinishDate,
      daysRemaining,
      pctPerWeek,
      macros,
      guardrailWarning,
    } = progress;

    let finishText = "Continuous (No End Date)";
    if (strategy.phase !== "maintenance" && projectedFinishDate) {
      finishText = `${projectedFinishDate} (~${daysRemaining} d)`;
    }

    let diffText = "Maintenance TDEE (0 kcal/d)";
    if (dailyDeficitOrSurplus < 0) {
      diffText = `${dailyDeficitOrSurplus} kcal/d deficit`;
    } else if (dailyDeficitOrSurplus > 0) {
      diffText = `+${dailyDeficitOrSurplus} kcal/d surplus`;
    }

    const pctSign = pctPerWeek > 0 ? "+" : "";
    const pctText =
      strategy.phase === "maintenance"
        ? "0.00% BW/wk"
        : `${pctSign}${pctPerWeek.toFixed(2)}% BW/wk`;

    return {
      dailyCalorieTarget,
      weekdayCalorieTarget,
      weekendCalorieTarget,
      weekendSurplusKcal: weekendSurplusKcal ?? 0,
      finishText,
      diffText,
      pctText,
      macros,
      guardrailWarning,
    };
  },

  _buildTargetDirectionHelper(strategy, currentWeight) {
    if (strategy.phase === "cut" && strategy.targetWeight >= currentWeight) {
      const suggested = Math.max(40, roundTo(currentWeight - 2, 1));
      return `<div class="strategy-quick-weight-hint">
        <span>Target weight must be below ${currentWeight.toFixed(1)} kg to project a Cut trajectory.</span>
        <button type="button" class="strategy-quick-weight-btn" data-quick-weight="${suggested}">Set ${suggested.toFixed(1)} kg</button>
      </div>`;
    }
    if (strategy.phase === "bulk" && strategy.targetWeight <= currentWeight) {
      const suggested = Math.min(250, roundTo(currentWeight + 2, 1));
      return `<div class="strategy-quick-weight-hint">
        <span>Target weight must be above ${currentWeight.toFixed(1)} kg to project a Bulk trajectory.</span>
        <button type="button" class="strategy-quick-weight-btn" data-quick-weight="${suggested}">Set ${suggested.toFixed(1)} kg</button>
      </div>`;
    }
    return "";
  },

  _renderBody() {
    if (!this._contentContainer) return;

    const progress = StrategyService.computeProgress(this._currentForm);
    const { strategy } = progress;
    const currentWeight = this._getCurrentWeight();
    const forecast = this._formatForecast(progress);
    const presets = strategy.phase === "cut" ? CUT_PRESETS : BULK_PRESETS;
    const dailyDelta = StrategyService.dailyDeltaFromRate(strategy.targetRate);
    const pctPerWeek = StrategyService.ratePctPerWeek(strategy.targetRate, currentWeight);

    this._contentContainer.innerHTML = `
      <div class="strategy-phase-tabs" role="tablist" aria-label="Diet Phase">
        <button type="button" class="strategy-tab-btn ${strategy.phase === "maintenance" ? "active" : ""}" data-phase="maintenance">
          Maintenance
        </button>
        <button type="button" class="strategy-tab-btn ${strategy.phase === "cut" ? "active" : ""}" data-phase="cut">
          Cut
        </button>
        <button type="button" class="strategy-tab-btn ${strategy.phase === "bulk" ? "active" : ""}" data-phase="bulk">
          Bulk
        </button>
      </div>

      <div class="strategy-section">
        <div class="strategy-section-title">1. Target &amp; Pace Parameters</div>
        <div class="strategy-row">
          <div class="strategy-field">
            <label for="strat-target-weight">Target Weight (kg)</label>
            <input type="number" id="strat-target-weight" step="0.1" min="30" max="300" value="${strategy.targetWeight}" />
            <small class="strategy-hint">Current weight: ${currentWeight.toFixed(1)} kg</small>
            <div id="strat-target-helper">${this._buildTargetDirectionHelper(strategy, currentWeight)}</div>
          </div>

          <div class="strategy-field">
            <label for="strat-corridor">${strategy.phase === "maintenance" ? "Tolerance Corridor (± kg)" : "Planned Water Corridor (± kg)"}</label>
            <div class="strategy-preset-row">
              <div class="strategy-preset-group">
                ${CORRIDOR_PRESETS.map(
                  (c) =>
                    `<button type="button" class="strategy-preset-btn ${Math.abs((strategy.corridor ?? 0.75) - c) < 0.01 ? "active" : ""}" data-corridor="${c}">±${c}</button>`,
                ).join("")}
              </div>
              <input type="number" id="strat-corridor" class="strategy-compact-input" step="0.05" min="0.2" max="3.0" value="${roundTo(strategy.corridor ?? 0.75, 2)}" />
            </div>
          </div>
        </div>

        ${
          strategy.phase !== "maintenance"
            ? `
          <div class="strategy-field">
            <label>Pace Presets</label>
            <div class="strategy-preset-group">
              ${presets
                .map(
                  (rate) =>
                    `<button type="button" class="strategy-preset-btn ${Math.abs(strategy.targetRate - rate) < 0.005 ? "active" : ""}" data-rate="${rate}">${rate > 0 ? "+" : ""}${rate.toFixed(2)} kg/wk</button>`,
                )
                .join("")}
            </div>
          </div>

          <div class="strategy-custom-grid">
            <div class="strategy-field">
              <label for="strat-rate-kg">Custom Rate (kg/wk)</label>
              <input type="number" id="strat-rate-kg" step="0.05" min="${strategy.phase === "cut" ? -2.5 : 0.05}" max="${strategy.phase === "cut" ? -0.05 : 1.5}" value="${roundTo(strategy.targetRate, 2)}" />
            </div>
            <div class="strategy-field">
              <label for="strat-rate-pct">% Body Weight / wk</label>
              <input type="number" id="strat-rate-pct" step="0.05" value="${roundTo(pctPerWeek, 2)}" />
            </div>
            <div class="strategy-field">
              <label for="strat-daily-delta">Daily Calorie Delta</label>
              <input type="number" id="strat-daily-delta" step="25" value="${dailyDelta}" />
            </div>
            <div class="strategy-field">
              <label for="strat-target-date">Target Finish Date</label>
              <input type="date" id="strat-target-date" value="${progress.projectedFinishDate || ""}" />
            </div>
          </div>
        `
            : ""
        }
      </div>

      <div class="strategy-section">
        <div class="strategy-section-title">2. Macronutrient &amp; Schedule Strategy</div>
        <div class="strategy-row">
          <div class="strategy-field">
            <label>Protein Target (g per kg)</label>
            <div class="strategy-preset-group">
              <button type="button" class="strategy-preset-btn ${strategy.proteinPerKg === 1.8 ? "active" : ""}" data-protein="1.8">1.8 g/kg</button>
              <button type="button" class="strategy-preset-btn ${strategy.proteinPerKg === 2.0 ? "active" : ""}" data-protein="2.0">2.0 g/kg (Standard)</button>
              <button type="button" class="strategy-preset-btn ${strategy.proteinPerKg === 2.2 ? "active" : ""}" data-protein="2.2">2.2 g/kg</button>
            </div>
          </div>

          <div class="strategy-field">
            <label>Diet Style Split</label>
            <div class="strategy-preset-group">
              <button type="button" class="strategy-preset-btn ${strategy.dietStyle === "balanced" ? "active" : ""}" data-style="balanced">Balanced (25% F)</button>
              <button type="button" class="strategy-preset-btn ${strategy.dietStyle === "low_carb" ? "active" : ""}" data-style="low_carb">Low Carb (40% F)</button>
              <button type="button" class="strategy-preset-btn ${strategy.dietStyle === "athletic" ? "active" : ""}" data-style="athletic">High Carb (20% F)</button>
            </div>
          </div>
        </div>

        <div class="strategy-field">
          <label for="strat-weekend-surplus">Weekly Calorie Distribution</label>
          <div class="strategy-preset-row">
            <div class="strategy-preset-group">
              ${WEEKEND_SURPLUS_PRESETS.map((kcal) => {
                const active = Math.abs(forecast.weekendSurplusKcal - kcal) < 1;
                const label = kcal === 0 ? "Flat Daily" : `+${kcal} Sat–Sun`;
                return `<button type="button" class="strategy-preset-btn ${active ? "active" : ""}" data-weekend-surplus="${kcal}">${label}</button>`;
              }).join("")}
            </div>
            <input type="number" id="strat-weekend-surplus" class="strategy-compact-input" step="50" min="0" max="600" value="${forecast.weekendSurplusKcal}" aria-label="Weekend calorie boost" />
          </div>
          <small class="strategy-hint" id="strat-schedule-hint">
            ${forecast.weekendSurplusKcal > 0
              ? `Mon–Fri: ${forecast.weekdayCalorieTarget.toLocaleString()} kcal · Sat–Sun: ${forecast.weekendCalorieTarget.toLocaleString()} kcal (same weekly average)`
              : "Flat calorie target every day (Mon–Sun)."}
          </small>
        </div>
      </div>

      <div id="strategy-guardrail-slot">
        ${
          forecast.guardrailWarning
            ? `<div class="strategy-guardrail-banner">${forecast.guardrailWarning}</div>`
            : ""
        }
      </div>

      <div class="strategy-preview-card">
        <div class="strategy-preview-header">
          <span>Strategy Forecast</span>
          <span id="strat-preview-diff" class="strategy-preview-delta">${forecast.diffText} · ${forecast.pctText}</span>
        </div>

        <div class="strategy-preview-metrics">
          <div class="strategy-preview-item">
            <div class="label">Daily Calorie Target</div>
            <div class="val" id="strat-preview-kcal">
              ${forecast.dailyCalorieTarget.toLocaleString()} <span class="unit">${forecast.weekendSurplusKcal > 0 ? "kcal avg" : "kcal"}</span>
              ${forecast.weekendSurplusKcal > 0 ? `<div class="strategy-preview-sub">M–F ${forecast.weekdayCalorieTarget.toLocaleString()} · S–S ${forecast.weekendCalorieTarget.toLocaleString()}</div>` : ""}
            </div>
          </div>

          <div class="strategy-preview-item">
            <div class="label">Estimated Timeline</div>
            <div class="val val-compact" id="strat-preview-finish">${forecast.finishText}</div>
          </div>

          <div class="strategy-preview-item">
            <div class="label">Macro Targets</div>
            <div class="val val-compact" id="strat-preview-macros">
              ${forecast.macros.protein}g P · ${forecast.macros.fat}g F · ${forecast.macros.carbs}g C
            </div>
          </div>
        </div>
      </div>
    `;

    this._bindFormEvents();
  },

  _refreshPreviewAndSyncedFields(sourceId) {
    if (!this._contentContainer || !this._currentForm) return;
    const currentWeight = this._getCurrentWeight();
    const progress = StrategyService.computeProgress(this._currentForm);
    const forecast = this._formatForecast(progress);
    const rate = progress.strategy.targetRate;

    const rateKgEl = document.getElementById("strat-rate-kg");
    const ratePctEl = document.getElementById("strat-rate-pct");
    const deltaEl = document.getElementById("strat-daily-delta");
    const dateEl = document.getElementById("strat-target-date");
    const corridorEl = document.getElementById("strat-corridor");
    const weekendEl = document.getElementById("strat-weekend-surplus");

    if (rateKgEl && sourceId !== "strat-rate-kg") {
      rateKgEl.value = String(roundTo(rate, 2));
    }
    if (ratePctEl && sourceId !== "strat-rate-pct") {
      ratePctEl.value = String(roundTo(StrategyService.ratePctPerWeek(rate, currentWeight), 2));
    }
    if (deltaEl && sourceId !== "strat-daily-delta") {
      deltaEl.value = String(StrategyService.dailyDeltaFromRate(rate));
    }
    if (dateEl && sourceId !== "strat-target-date") {
      dateEl.value = progress.projectedFinishDate || "";
    }
    if (corridorEl && sourceId !== "strat-corridor") {
      corridorEl.value = String(roundTo(progress.strategy.corridor ?? 0.75, 2));
    }
    if (weekendEl && sourceId !== "strat-weekend-surplus") {
      weekendEl.value = String(forecast.weekendSurplusKcal);
    }

    this._contentContainer.querySelectorAll("[data-rate]").forEach((btn) => {
      btn.classList.toggle("active", Math.abs(rate - parseFloat(btn.dataset.rate)) < 0.005);
    });
    this._contentContainer.querySelectorAll("[data-corridor]").forEach((btn) => {
      btn.classList.toggle(
        "active",
        Math.abs((progress.strategy.corridor ?? 0.75) - parseFloat(btn.dataset.corridor)) < 0.01,
      );
    });
    this._contentContainer.querySelectorAll("[data-weekend-surplus]").forEach((btn) => {
      btn.classList.toggle(
        "active",
        Math.abs(forecast.weekendSurplusKcal - parseFloat(btn.dataset.weekendSurplus)) < 1,
      );
    });

    const diffEl = document.getElementById("strat-preview-diff");
    const kcalEl = document.getElementById("strat-preview-kcal");
    const scheduleHintEl = document.getElementById("strat-schedule-hint");
    const finishEl = document.getElementById("strat-preview-finish");
    const macrosEl = document.getElementById("strat-preview-macros");
    const guardrailSlot = document.getElementById("strategy-guardrail-slot");
    const targetHelperEl = document.getElementById("strat-target-helper");

    if (diffEl) diffEl.textContent = `${forecast.diffText} · ${forecast.pctText}`;
    if (kcalEl) {
      kcalEl.innerHTML = `${forecast.dailyCalorieTarget.toLocaleString()} <span class="unit">${forecast.weekendSurplusKcal > 0 ? "kcal avg" : "kcal"}</span>${
        forecast.weekendSurplusKcal > 0
          ? `<div class="strategy-preview-sub">M–F ${forecast.weekdayCalorieTarget.toLocaleString()} · S–S ${forecast.weekendCalorieTarget.toLocaleString()}</div>`
          : ""
      }`;
    }
    if (scheduleHintEl) {
      scheduleHintEl.textContent =
        forecast.weekendSurplusKcal > 0
          ? `Mon–Fri: ${forecast.weekdayCalorieTarget.toLocaleString()} kcal · Sat–Sun: ${forecast.weekendCalorieTarget.toLocaleString()} kcal (same weekly average)`
          : "Flat calorie target every day (Mon–Sun).";
    }
    if (finishEl) finishEl.textContent = forecast.finishText;
    if (macrosEl) {
      macrosEl.textContent = `${forecast.macros.protein}g P · ${forecast.macros.fat}g F · ${forecast.macros.carbs}g C`;
    }
    if (guardrailSlot) {
      guardrailSlot.innerHTML = forecast.guardrailWarning
        ? `<div class="strategy-guardrail-banner">${forecast.guardrailWarning}</div>`
        : "";
    }
    if (targetHelperEl) {
      targetHelperEl.innerHTML = this._buildTargetDirectionHelper(progress.strategy, currentWeight);
      this._bindQuickWeightBtn();
    }
  },

  _bindQuickWeightBtn() {
    this._contentContainer?.querySelector("[data-quick-weight]")?.addEventListener("click", (e) => {
      const nextWeight = parseFloat(e.currentTarget.dataset.quickWeight);
      if (!Number.isFinite(nextWeight)) return;
      this._currentForm.targetWeight = nextWeight;
      const weightInput = document.getElementById("strat-target-weight");
      if (weightInput) weightInput.value = String(nextWeight);
      this._refreshPreviewAndSyncedFields("strat-quick-weight");
    });
  },

  _normalizeSignedRate(rawRate) {
    if (!Number.isFinite(rawRate) || rawRate === 0) return null;
    if (this._currentForm.phase === "cut") {
      return -Math.min(2.5, Math.max(0.05, Math.abs(rawRate)));
    }
    if (this._currentForm.phase === "bulk") {
      return Math.min(1.5, Math.max(0.05, Math.abs(rawRate)));
    }
    return 0;
  },

  _bindFormEvents() {
    this._contentContainer.querySelectorAll(".strategy-tab-btn").forEach((btn) => {
      btn.addEventListener("click", () => {
        const phase = btn.dataset.phase;
        this._currentForm.phase = phase;
        if (phase === "maintenance") {
          this._currentForm.targetRate = 0.0;
        } else if (phase === "cut") {
          this._currentForm.targetRate =
            this._currentForm.targetRate < 0 ? this._currentForm.targetRate : -0.5;
        } else if (phase === "bulk") {
          this._currentForm.targetRate =
            this._currentForm.targetRate > 0 ? this._currentForm.targetRate : 0.25;
        }
        this._renderBody();
      });
    });

    const weightInput = document.getElementById("strat-target-weight");
    weightInput?.addEventListener("input", (e) => {
      const val = parseFloat(e.target.value);
      if (Number.isFinite(val) && val > 0) {
        this._currentForm.targetWeight = val;
        this._refreshPreviewAndSyncedFields("strat-target-weight");
      }
    });

    const corridorInput = document.getElementById("strat-corridor");
    corridorInput?.addEventListener("input", (e) => {
      const val = parseFloat(e.target.value);
      if (Number.isFinite(val) && val >= 0.2 && val <= 3.0) {
        this._currentForm.corridor = roundTo(val, 2);
        this._refreshPreviewAndSyncedFields("strat-corridor");
      }
    });

    this._contentContainer.querySelectorAll("[data-corridor]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._currentForm.corridor = parseFloat(btn.dataset.corridor);
        this._refreshPreviewAndSyncedFields("preset-corridor");
      });
    });

    this._contentContainer.querySelectorAll("[data-rate]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._currentForm.targetRate = parseFloat(btn.dataset.rate);
        this._refreshPreviewAndSyncedFields("preset-rate");
      });
    });

    const rateKgInput = document.getElementById("strat-rate-kg");
    rateKgInput?.addEventListener("input", (e) => {
      const raw = parseFloat(e.target.value);
      const normalized = this._normalizeSignedRate(raw);
      if (normalized != null) {
        this._currentForm.targetRate = roundTo(normalized, 3);
        this._refreshPreviewAndSyncedFields("strat-rate-kg");
      }
    });
    rateKgInput?.addEventListener("change", (e) => {
      const raw = parseFloat(e.target.value);
      const normalized = this._normalizeSignedRate(raw);
      if (normalized != null) {
        this._currentForm.targetRate = roundTo(normalized, 2);
        e.target.value = String(this._currentForm.targetRate);
        this._refreshPreviewAndSyncedFields("strat-rate-kg");
      }
    });

    const ratePctInput = document.getElementById("strat-rate-pct");
    ratePctInput?.addEventListener("input", (e) => {
      const rawPct = parseFloat(e.target.value);
      if (!Number.isFinite(rawPct) || rawPct === 0) return;
      const rateFromPct = StrategyService.rateFromPctPerWeek(
        rawPct,
        this._getCurrentWeight(),
      );
      const normalized = this._normalizeSignedRate(rateFromPct);
      if (normalized != null) {
        this._currentForm.targetRate = roundTo(normalized, 3);
        this._refreshPreviewAndSyncedFields("strat-rate-pct");
      }
    });

    const deltaInput = document.getElementById("strat-daily-delta");
    deltaInput?.addEventListener("input", (e) => {
      const rawDelta = parseFloat(e.target.value);
      if (!Number.isFinite(rawDelta) || rawDelta === 0) return;
      const rateFromDelta = StrategyService.rateFromDailyDelta(rawDelta);
      const normalized = this._normalizeSignedRate(rateFromDelta);
      if (normalized != null) {
        this._currentForm.targetRate = roundTo(normalized, 3);
        this._refreshPreviewAndSyncedFields("strat-daily-delta");
      }
    });

    const targetDateInput = document.getElementById("strat-target-date");
    targetDateInput?.addEventListener("change", (e) => {
      const targetDate = e.target.value;
      if (!targetDate) return;
      const computedRate = StrategyService.rateToReachTargetByDate({
        currentWeight: this._getCurrentWeight(),
        targetWeight: this._currentForm.targetWeight,
        targetDate,
      });
      const normalized = this._normalizeSignedRate(computedRate);
      if (normalized != null) {
        this._currentForm.targetRate = roundTo(normalized, 2);
        this._refreshPreviewAndSyncedFields("strat-target-date");
      }
    });

    this._contentContainer.querySelectorAll("[data-protein]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._currentForm.proteinPerKg = parseFloat(btn.dataset.protein);
        this._renderBody();
      });
    });

    this._contentContainer.querySelectorAll("[data-style]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._currentForm.dietStyle = btn.dataset.style;
        this._renderBody();
      });
    });

    this._contentContainer.querySelectorAll("[data-weekend-surplus]").forEach((btn) => {
      btn.addEventListener("click", () => {
        this._currentForm.weekendSurplusKcal = parseInt(btn.dataset.weekendSurplus, 10) || 0;
        this._refreshPreviewAndSyncedFields("preset-weekend-surplus");
      });
    });

    const weekendInput = document.getElementById("strat-weekend-surplus");
    weekendInput?.addEventListener("input", (e) => {
      const val = parseInt(e.target.value, 10);
      if (Number.isFinite(val) && val >= 0 && val <= 600) {
        this._currentForm.weekendSurplusKcal = val;
        this._refreshPreviewAndSyncedFields("strat-weekend-surplus");
      }
    });

    this._bindQuickWeightBtn();
  },
};
