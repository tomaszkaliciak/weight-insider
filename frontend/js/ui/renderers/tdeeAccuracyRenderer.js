// js/ui/renderers/tdeeAccuracyRenderer.js
// Compares logged calories vs Health Connect TDEE to show accuracy

import { StateManager } from '../../core/stateManager.js';
import * as Selectors from '../../core/selectors.js';
import { CONFIG } from '../../config.js';
import { Utils } from '../../core/utils.js';

/**
 * TDEE Accuracy Dashboard:
 * - Compare logged calories vs Health Connect expenditure
 * - Calculate "true" TDEE from actual weight change
 * - Show accuracy metrics
 */
export const TdeeAccuracyRenderer = {
  _container: null,

  init() {
    this._container = document.getElementById('tdee-accuracy-content');
    if (!this._container) {
      console.warn('[TdeeAccuracyRenderer] Container not found.');
      return;
    }

    StateManager.subscribeToSpecificEvent('state:displayStatsUpdated', () => this._analyze());
    StateManager.subscribeToSpecificEvent('state:filteredDataChanged', () => this._analyze());

    setTimeout(() => this._analyze(), 1200);
  },

  _analyze() {
    const state = StateManager.getState();
    const filteredData = Selectors.selectFilteredData(state);
    const displayStats = state.displayStats || {};

    if (!filteredData || filteredData.length < 7) {
      this._renderNoData();
      return;
    }

    const analysis = this._calculateAccuracy(filteredData, displayStats);
    this._render(analysis);
  },

  _calculateAccuracy(data, stats) {
    const KCALS_PER_KG = CONFIG.KCALS_PER_KG || 7700;

    // Get days with both calorie intake and Health Connect data
    const daysWithBoth = data.filter(d =>
      d.calorieIntake != null && d.googleFitTDEE != null
    );

    const daysWithCalories = data.filter(d => d.calorieIntake != null);
    const daysWithTdee = data.filter(d => d.googleFitTDEE != null);
    const lastWearableDate = daysWithTdee.length > 0 ? daysWithTdee[daysWithTdee.length - 1].date : null;

    if (daysWithCalories.length < 7) {
      return { insufficient: true, reason: 'Need at least 7 days with logged calorie intake' };
    }

    // Average logged calories
    const avgLoggedCalories = daysWithCalories.reduce((s, d) => s + d.calorieIntake, 0) / daysWithCalories.length;

    // Calculate "true" TDEE from actual weight change
    const weights = data.filter(d => d.value != null);
    const firstWeight = weights.length > 0 ? weights[0].value : null;
    const lastWeight = weights.length > 0 ? weights[weights.length - 1].value : null;
    const actualWeightChange = firstWeight != null && lastWeight != null ? lastWeight - firstWeight : null;

    // True TDEE = Avg Calories - (Weight Change in kg * KCALS_PER_KG / days)
    const daysSpan = data.length > 1
      ? Math.max(1, (data[data.length - 1].date - data[0].date) / (1000 * 60 * 60 * 24))
      : 1;
    const dailyCalorieBalance = actualWeightChange != null ? (actualWeightChange * KCALS_PER_KG) / daysSpan : 0;
    const trueTdee = avgLoggedCalories - dailyCalorieBalance;

    if (daysWithBoth.length < 7) {
      const adaptiveSamples = daysWithCalories
        .map(d => d.adaptiveTDEE ?? stats?.avgTDEE_Adaptive ?? null)
        .filter(v => v != null && isFinite(v));
      const fallbackTdee = adaptiveSamples.length > 0
        ? adaptiveSamples.reduce((s, v) => s + v, 0) / adaptiveSamples.length
        : (stats?.avgTDEE_Adaptive ?? trueTdee);
      const avgDailyDiff = avgLoggedCalories - fallbackTdee;
      return {
        insufficient: false,
        mode: 'adaptive_only',
        lastWearableDate,
        avgLoggedCalories: Math.round(avgLoggedCalories),
        avgHealthConnectTdee: Math.round(fallbackTdee),
        trueTdee: Math.round(trueTdee),
        tdeeError: Math.round(fallbackTdee - trueTdee),
        tdeeAccuracy: trueTdee > 0 ? 100 - Math.abs(((fallbackTdee - trueTdee) / trueTdee) * 100) : null,
        avgDailyDiff: Math.round(avgDailyDiff),
        daysAnalyzed: daysWithCalories.length,
        actualWeightChange,
        daysSpan: Math.round(daysSpan),
        isDeficit: avgDailyDiff < 0,
        isSurplus: avgDailyDiff > 0,
      };
    }

    // Average Health Connect TDEE
    const avgHealthConnectTdee = daysWithTdee.reduce((s, d) => s + d.googleFitTDEE, 0) / daysWithTdee.length;

    // Accuracy of Health Connect TDEE
    const tdeeError = avgHealthConnectTdee - trueTdee;
    const tdeeAccuracyPct = trueTdee > 0 ? 100 - Math.abs(tdeeError / trueTdee * 100) : null;

    // Daily comparison
    const dailyDiffs = daysWithBoth.map(d => ({
      date: d.date,
      logged: d.calorieIntake,
      healthConnect: d.googleFitTDEE,
      diff: d.calorieIntake - d.googleFitTDEE
    }));

    const avgDailyDiff = dailyDiffs.reduce((s, d) => s + d.diff, 0) / dailyDiffs.length;

    return {
      insufficient: false,
      mode: 'wearable',
      lastWearableDate,
      avgLoggedCalories: Math.round(avgLoggedCalories),
      avgHealthConnectTdee: Math.round(avgHealthConnectTdee),
      trueTdee: Math.round(trueTdee),
      tdeeError: Math.round(tdeeError),
      tdeeAccuracy: tdeeAccuracyPct,
      avgDailyDiff: Math.round(avgDailyDiff),
      daysAnalyzed: daysWithBoth.length,
      actualWeightChange,
      daysSpan: Math.round(daysSpan),
      isDeficit: avgDailyDiff < 0,
      isSurplus: avgDailyDiff > 0
    };
  },

  _render(analysis) {
    if (!this._container) return;

    if (analysis.insufficient) {
      this._container.innerHTML = `
        <div class="empty-state-message">
          <p>${analysis.reason || 'Insufficient data'}</p>
        </div>
      `;
      return;
    }

    const diffClass = analysis.avgDailyDiff > 100 ? 'surplus' :
      analysis.avgDailyDiff < -100 ? 'deficit' : 'balanced';
    const tdeeAccuracyClass = analysis.tdeeAccuracy >= 95 ? 'excellent' :
      analysis.tdeeAccuracy >= 90 ? 'good' :
        analysis.tdeeAccuracy >= 80 ? 'moderate' : 'poor';

    const isAdaptiveOnly = analysis.mode === 'adaptive_only';
    const refLabel = isAdaptiveOnly ? 'Adaptive TDEE' : 'Health Connect';
    const accuracyTitle = isAdaptiveOnly ? 'Model Agreement' : 'Device Accuracy';
    const noteText = isAdaptiveOnly
      ? `Wearable expenditure data paused${analysis.lastWearableDate ? ` (${Utils.formatDateShort(analysis.lastWearableDate)})` : ''} — comparing logged intake against Adaptive TDEE (${analysis.avgHealthConnectTdee} kcal).`
      : `Adaptive TDEE (${analysis.trueTdee} kcal) is derived from observed weight trend and logged intake rather than wearable estimates.`;

    this._container.innerHTML = `
      <div class="tdee-dashboard">
        <div class="tdee-main-stats">
          <div class="tdee-stat-card">
            <div class="stat-icon">IN</div>
            <div class="stat-label">Avg Logged</div>
            <div class="stat-value">${analysis.avgLoggedCalories}</div>
            <div class="stat-unit">kcal/day</div>
          </div>
          <div class="tdee-stat-card">
            <div class="stat-icon">${isAdaptiveOnly ? 'ADP' : 'DEV'}</div>
            <div class="stat-label">${refLabel}</div>
            <div class="stat-value">${analysis.avgHealthConnectTdee}</div>
            <div class="stat-unit">kcal/day</div>
          </div>
          <div class="tdee-stat-card highlight">
            <div class="stat-icon">TRUE</div>
            <div class="stat-label">True TDEE</div>
            <div class="stat-value">${analysis.trueTdee}</div>
            <div class="stat-unit">from weight change</div>
          </div>
        </div>

        <div class="tdee-analysis">
          <div class="analysis-card ${diffClass}">
            <div class="analysis-title">Daily Balance</div>
            <div class="analysis-value">${analysis.avgDailyDiff > 0 ? '+' : ''}${analysis.avgDailyDiff} kcal</div>
            <div class="analysis-desc">
              ${analysis.isDeficit ? 'In a calorie deficit' :
        analysis.isSurplus ? 'In a calorie surplus' : 'Near maintenance'}
            </div>
          </div>
          <div class="analysis-card ${tdeeAccuracyClass}">
            <div class="analysis-title">${accuracyTitle}
              <span class="info-tooltip" title="Measures how closely estimated expenditure matches actual weight change over the range.">?</span>
            </div>
            <div class="analysis-value">${analysis.tdeeAccuracy?.toFixed(0) || 'N/A'}%</div>
            <div class="analysis-desc">
              ${analysis.tdeeError > 0 ? `Overestimates by ~${analysis.tdeeError} kcal` :
        analysis.tdeeError < 0 ? `Underestimates by ~${Math.abs(analysis.tdeeError)} kcal` :
          'Highly accurate'}
            </div>
          </div>
        </div>

        <div class="tdee-details">
          <div class="detail-row">
            <span class="detail-label">Days Analyzed</span>
            <span class="detail-value">${analysis.daysAnalyzed} days</span>
          </div>
          <div class="detail-row">
            <span class="detail-label">Weight Change</span>
            <span class="detail-value">${analysis.actualWeightChange?.toFixed(2) || 'N/A'} kg over ${analysis.daysSpan} days</span>
          </div>
        </div>

        <div class="tdee-tip">
          <strong>Note:</strong> ${noteText}
        </div>
      </div>
    `;
  },

  _renderNoData() {
    if (!this._container) return;
    this._container.innerHTML = `
      <div class="empty-state-message">
        <p>Need more data</p>
        <small>Requires at least 2 weeks with calorie and Health Connect data</small>
      </div>
    `;
  }
};
