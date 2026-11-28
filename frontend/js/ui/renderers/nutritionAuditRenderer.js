// js/ui/renderers/nutritionAuditRenderer.js
// Unified Nutrition & Energy Audit card combining Energy/TDEE reconciliation,
// Protein adequacy & Macro targets, and Weekday vs Weekend split.

import { StateManager } from "../../core/stateManager.js";
import * as Selectors from "../../core/selectors.js";
import { Utils } from "../../core/utils.js";
import { CONFIG } from "../../config.js";
import { MacroTargetService } from "../../core/macroTargetService.js";
import { AdaptiveMacroCoach } from "../../core/adaptiveMacroCoach.js";

export const NutritionAuditRenderer = {
  _container: null,
  _showMacroForm: false,

  init() {
    this._container = document.getElementById("nutrition-audit-content");
    if (!this._container) return;

    const render = () => this._render();
    StateManager.subscribeToSpecificEvent("state:displayStatsUpdated", render);
    StateManager.subscribeToSpecificEvent("state:filteredDataChanged", render);
    StateManager.subscribeToSpecificEvent("state:settingsChanged", render);
    StateManager.subscribeToSpecificEvent("state:initializationComplete", render);

    if (StateManager.getState().isInitialized) {
      this._render();
    }
  },

  _computeMetrics(data, stats) {
    const kcalsPerKg = CONFIG.KCALS_PER_KG || 7700;
    const calDays = data.filter((d) => d.calorieIntake != null && d.calorieIntake > 0);
    const gfitDays = data.filter((d) => d.googleFitTDEE != null);
    const bothDays = data.filter((d) => d.calorieIntake != null && d.googleFitTDEE != null);

    const avgIntake = calDays.length
      ? Math.round(calDays.reduce((s, d) => s + d.calorieIntake, 0) / calDays.length)
      : null;

    const useWearable = bothDays.length >= 7;
    const refTdeeRaw = useWearable
      ? gfitDays.reduce((s, d) => s + d.googleFitTDEE, 0) / gfitDays.length
      : (stats.avgTDEE_Adaptive ?? Selectors.selectBaselineTdee(stats, null));
    const refTdee = refTdeeRaw != null ? Math.round(refTdeeRaw) : null;
    const refSource = useWearable ? "Health Connect" : "Adaptive TDEE";
    const lastWearableDate = gfitDays.length ? gfitDays[gfitDays.length - 1].date : null;

    const weights = data.filter((d) => d.value != null);
    const spanDays = data.length > 1
      ? Math.max(1, (data[data.length - 1].date - data[0].date) / 86400000)
      : 1;
    const weightChange = weights.length >= 2
      ? weights[weights.length - 1].value - weights[0].value
      : null;
    const trueTdee = avgIntake != null && weightChange != null
      ? Math.round(avgIntake - (weightChange * kcalsPerKg) / spanDays)
      : null;

    const agreementPct = refTdee && trueTdee > 0
      ? Math.round(100 - Math.abs(((refTdee - trueTdee) / trueTdee) * 100))
      : null;
    const dailyBalance = avgIntake != null && refTdee != null ? avgIntake - refTdee : null;

    // Weekday vs Weekend pattern
    const weekdayCals = [];
    const weekendCals = [];
    calDays.forEach((d) => {
      const dow = d.date.getDay();
      if (dow === 0 || dow === 6) weekendCals.push(d.calorieIntake);
      else weekdayCals.push(d.calorieIntake);
    });
    const avgWeekday = weekdayCals.length
      ? Math.round(weekdayCals.reduce((a, b) => a + b, 0) / weekdayCals.length)
      : null;
    const avgWeekend = weekendCals.length
      ? Math.round(weekendCals.reduce((a, b) => a + b, 0) / weekendCals.length)
      : null;

    return {
      calDaysCount: calDays.length,
      avgIntake,
      refTdee,
      refSource,
      useWearable,
      lastWearableDate,
      trueTdee,
      agreementPct,
      dailyBalance,
      avgWeekday,
      avgWeekend,
    };
  },

  _render() {
    if (!this._container) return;
    const state = StateManager.getState();
    const data = Selectors.selectFilteredData(state) || [];
    const stats = Selectors.selectDisplayStats(state) || {};

    if (data.length < 7 || !data.some((d) => d.calorieIntake > 0)) {
      Utils.renderEmptyState(this._container, {
        title: "Not enough calorie logs",
        detail: "Need at least 7 days in range with calorie data to run the nutrition audit.",
        icon: "--",
      });
      return;
    }

    const m = this._computeMetrics(data, stats);
    const targets = MacroTargetService.load();
    const coachPlan = AdaptiveMacroCoach.calculatePlan(state);
    const proteinPerKg = stats.avgProteinPerKg;
    const proteinStatus =
      proteinPerKg == null ? "—"
      : proteinPerKg >= 2.0 ? "Optimal"
      : proteinPerKg >= 1.6 ? "Sufficient"
      : "Low";

    const balSign = m.dailyBalance > 0 ? "+" : "";
    const weekendDiff = m.avgWeekend != null && m.avgWeekday != null ? m.avgWeekend - m.avgWeekday : null;
    const weekendSign = weekendDiff > 0 ? "+" : "";

    this._container.innerHTML = `
      <div class="na-grid">
        <section class="na-block">
          <div class="na-block-title">Energy &amp; TDEE Audit</div>
          <div class="na-kv-list">
            <div class="na-kv"><span>Avg Logged</span><strong>${m.avgIntake != null ? `${m.avgIntake.toLocaleString()} kcal` : "—"}</strong></div>
            <div class="na-kv"><span>${m.refSource}</span><strong>${m.refTdee != null ? `${m.refTdee.toLocaleString()} kcal` : "—"}</strong></div>
            <div class="na-kv"><span>True TDEE (from Δweight)</span><strong>${m.trueTdee != null ? `${m.trueTdee.toLocaleString()} kcal` : "—"}</strong></div>
            <div class="na-kv"><span>Daily Balance</span><strong>${m.dailyBalance != null ? `${balSign}${m.dailyBalance} kcal` : "—"}</strong></div>
            <div class="na-kv"><span>${m.useWearable ? "Device Accuracy" : "Model Agreement"}</span><strong>${m.agreementPct != null ? `${m.agreementPct}%` : "—"}</strong></div>
          </div>
          ${!m.useWearable
            ? `<p class="na-note">Wearable paused${m.lastWearableDate ? ` (${Utils.formatDateShort(m.lastWearableDate)})` : ""} — using Adaptive TDEE from logged intake and weight trend.</p>`
            : ""}
        </section>

        <section class="na-block">
          <div class="na-block-head">
            <span class="na-block-title">Macros &amp; Protein</span>
            <button type="button" class="btn-secondary na-edit-targets-btn" id="na-toggle-targets">${this._showMacroForm ? "Close" : "Targets"}</button>
          </div>
          <div class="na-kv-list">
            <div class="na-kv"><span>Protein Intake</span><strong>${stats.avgDailyProtein != null ? `${Math.round(stats.avgDailyProtein)} g/d` : "—"}${proteinPerKg != null ? ` (${proteinPerKg} g/kg · ${proteinStatus})` : ""}</strong></div>
            <div class="na-kv"><span>Carbs / Fat / Fiber</span><strong>${stats.avgDailyCarbs != null ? `${Math.round(stats.avgDailyCarbs)}g C` : "—"} · ${stats.avgDailyFat != null ? `${Math.round(stats.avgDailyFat)}g F` : "—"} · ${stats.avgDailyFiber != null ? `${Math.round(stats.avgDailyFiber)}g Fib` : "—"}</strong></div>
            <div class="na-kv"><span>Coach Target</span><strong>${coachPlan?.targets?.protein ?? "—"}P / ${coachPlan?.targets?.carbs ?? "—"}C / ${coachPlan?.targets?.fat ?? "—"}F</strong></div>
          </div>
          ${this._showMacroForm ? `
            <form id="na-macro-form" class="na-macro-form">
              <label>P <input type="number" id="na-t-protein" value="${targets.protein ?? ""}" placeholder="g"></label>
              <label>C <input type="number" id="na-t-carbs" value="${targets.carbs ?? ""}" placeholder="g"></label>
              <label>F <input type="number" id="na-t-fat" value="${targets.fat ?? ""}" placeholder="g"></label>
              <button type="submit" class="btn-primary">Save</button>
            </form>
          ` : ""}
        </section>

        <section class="na-block">
          <div class="na-block-title">Weekday vs Weekend</div>
          <div class="na-kv-list">
            <div class="na-kv"><span>Mon–Fri Avg</span><strong>${m.avgWeekday != null ? `${m.avgWeekday.toLocaleString()} kcal` : "—"}</strong></div>
            <div class="na-kv"><span>Sat–Sun Avg</span><strong>${m.avgWeekend != null ? `${m.avgWeekend.toLocaleString()} kcal` : "—"}</strong></div>
            <div class="na-kv"><span>Weekend Delta</span><strong>${weekendDiff != null ? `${weekendSign}${weekendDiff} kcal/d` : "—"}</strong></div>
          </div>
        </section>
      </div>
    `;

    this._container.querySelector("#na-toggle-targets")?.addEventListener("click", () => {
      this._showMacroForm = !this._showMacroForm;
      this._render();
    });

    this._container.querySelector("#na-macro-form")?.addEventListener("submit", (e) => {
      e.preventDefault();
      const numOrNull = (id) => {
        const v = parseInt(this._container.querySelector(id)?.value, 10);
        return !isNaN(v) && v > 0 ? v : null;
      };
      MacroTargetService.save({
        protein: numOrNull("#na-t-protein"),
        carbs: numOrNull("#na-t-carbs"),
        fat: numOrNull("#na-t-fat"),
        fiber: targets.fiber ?? null,
      });
      this._showMacroForm = false;
      this._render();
      Utils.showStatusMessage("Macro targets updated.", "success", 2000);
    });
  },
};
