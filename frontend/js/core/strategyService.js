// js/core/strategyService.js
// MacroPhase Style Strategy & Phases Manager.
// Manages formal Cut, Bulk, and Maintenance phases, corridors, timelines, and macro distributions.

import { StateManager } from './stateManager.js';
import { SettingsService } from './settingsService.js';
import { AdaptiveMacroCoach } from './adaptiveMacroCoach.js';
import { GoalManager } from './goalManager.js';
import { CONFIG } from '../config.js';
import { Utils } from './utils.js';
import * as Selectors from './selectors.js';

const STRATEGY_STORAGE_KEY = 'weightInsiderStrategyV1';
const KCALS_PER_KG = CONFIG.KCALS_PER_KG || 7700;

function finiteOr(value, fallback) {
  const n = typeof value === 'number' ? value : parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
}

export const StrategyService = {
  /** Convert weekly rate (kg/wk) to daily calorie delta (kcal/day). */
  dailyDeltaFromRate(rateKgWeek) {
    if (!Number.isFinite(rateKgWeek)) return 0;
    return Math.round((rateKgWeek / 7) * KCALS_PER_KG);
  },

  /** Convert daily calorie delta (kcal/day) to weekly rate (kg/wk). */
  rateFromDailyDelta(dailyDeltaKcal) {
    if (!Number.isFinite(dailyDeltaKcal)) return 0;
    return Math.round((dailyDeltaKcal / KCALS_PER_KG) * 7 * 100) / 100;
  },

  /** Express weekly rate as % of current bodyweight per week. */
  ratePctPerWeek(rateKgWeek, weightKg) {
    if (!Number.isFinite(rateKgWeek) || !Number.isFinite(weightKg) || weightKg <= 0) return 0;
    return Math.round((rateKgWeek / weightKg) * 10000) / 100;
  },

  /** Convert % bodyweight per week into kg/week. */
  rateFromPctPerWeek(pctPerWeek, weightKg) {
    if (!Number.isFinite(pctPerWeek) || !Number.isFinite(weightKg) || weightKg <= 0) return 0;
    return Math.round(((pctPerWeek / 100) * weightKg) * 100) / 100;
  },

  /** Estimate days remaining & YYYY-MM-DD date from currentWeight, targetWeight and custom rate. */
  projectTimeline(currentWeight, targetWeight, rateKgWeek, asOfDate = new Date()) {
    if (!Number.isFinite(currentWeight) || !Number.isFinite(targetWeight) || !Number.isFinite(rateKgWeek) || Math.abs(rateKgWeek) < 0.01) {
      return { daysRemaining: null, projectedFinishDate: null };
    }
    const diff = targetWeight - currentWeight;
    if (Math.abs(diff) < 0.05) {
      return { daysRemaining: 0, projectedFinishDate: Utils.formatDate(asOfDate) };
    }
    // Only project a finish date when rate moves toward targetWeight.
    if (Math.sign(diff) !== Math.sign(rateKgWeek)) {
      return { daysRemaining: null, projectedFinishDate: null };
    }
    const weeksLeft = Math.abs(diff) / Math.abs(rateKgWeek);
    const daysRemaining = Math.max(1, Math.round(weeksLeft * 7));
    const finishD = new Date(asOfDate);
    finishD.setDate(finishD.getDate() + daysRemaining);
    return { daysRemaining, projectedFinishDate: Utils.formatDate(finishD) };
  },

  /** Calculate weekly rate (kg/wk) required to reach targetWeight by targetDate. */
  rateToReachTargetByDate({ currentWeight, targetWeight, targetDate, asOfDate = new Date() }) {
    const parsedDate = targetDate instanceof Date ? targetDate : Utils.parseDateInput(String(targetDate || ''));
    if (!Number.isFinite(currentWeight) || !Number.isFinite(targetWeight) || !(parsedDate instanceof Date) || isNaN(parsedDate.getTime())) {
      return null;
    }
    const msPerDay = 1000 * 60 * 60 * 24;
    const days = (parsedDate.getTime() - asOfDate.getTime()) / msPerDay;
    if (days <= 0) return null;
    return Math.round(((targetWeight - currentWeight) / (days / 7)) * 100) / 100;
  },

  /**
   * Loads saved strategy or returns default maintenance strategy.
   * @returns {object} Active strategy object
   */
  getStrategy() {
    const state = StateManager.getState();
    const stats = Selectors.selectDisplayStats(state) || {};
    const settings = state.settings || {};
    const goal = Selectors.selectGoal(state) || {};
    const currentWeight = stats.currentWeight || stats.currentSma || 70.9;

    let saved = null;
    try {
      const raw = localStorage.getItem(STRATEGY_STORAGE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch {
      saved = null;
    }

    const phase = saved?.phase || settings.dietPhase || 'maintenance';
    const defaultWeight = phase === 'maintenance' ? Math.round(currentWeight * 10) / 10 : 68.0;
    const targetWeight = saved?.targetWeight != null
      ? finiteOr(saved.targetWeight, defaultWeight)
      : (goal.weight != null ? finiteOr(goal.weight, defaultWeight) : defaultWeight);
    const corridor = saved?.corridor != null
      ? finiteOr(saved.corridor, finiteOr(settings.corridorKg, 0.75))
      : finiteOr(settings.corridorKg, 0.75);
    const defaultRate = phase === 'cut' ? -0.50 : phase === 'bulk' ? 0.25 : 0.0;
    const targetRate = saved?.targetRate != null
      ? finiteOr(saved.targetRate, defaultRate)
      : (phase === 'maintenance' ? 0.0 : finiteOr(goal.targetRate, defaultRate));
    const startDate = saved?.startDate || Utils.formatDate(new Date());
    const startWeight = saved?.startWeight != null ? finiteOr(saved.startWeight, currentWeight) : currentWeight;
    const proteinPerKg = saved?.proteinPerKg != null ? finiteOr(saved.proteinPerKg, finiteOr(settings.proteinPerKg, 2.0)) : finiteOr(settings.proteinPerKg, 2.0);
    const dietStyle = saved?.dietStyle || settings.dietStyle || 'balanced';
    const weekendSurplusKcal = saved?.weekendSurplusKcal != null
      ? Math.max(0, Math.min(600, Math.round(finiteOr(saved.weekendSurplusKcal, 0))))
      : Math.max(0, Math.min(600, Math.round(finiteOr(settings.weekendSurplusKcal, 0))));

    return {
      phase,
      targetWeight,
      corridor,
      targetRate,
      startDate,
      startWeight,
      proteinPerKg,
      dietStyle,
      weekendSurplusKcal,
    };
  },

  /**
   * Calculates progress and timelines for the active strategy.
   * @param {object} [strategyOverride]
   * @param {object} [stateSnapshot]
   * @returns {object} Strategy progress metrics
   */
  computeProgress(strategyOverride, stateSnapshot) {
    const state = stateSnapshot || StateManager.getState();
    const stats = Selectors.selectDisplayStats(state) || {};
    const strategy = strategyOverride || this.getStrategy();
    const currentWeight = stats.currentWeight || stats.currentSma || strategy.startWeight;
    const tdee = stats.avgTDEE_Adaptive || stats.avgTDEE_WgtChange || stats.avgExpenditureGFit || 2800;

    // Weeks in current phase
    let weeksInPhase = 1;
    if (strategy.startDate) {
      const startD = new Date(strategy.startDate);
      const now = new Date();
      const diffMs = now - startD;
      weeksInPhase = Math.max(0.1, Math.round((diffMs / (1000 * 60 * 60 * 24 * 7)) * 10) / 10);
    }

    const weightChange = Math.round((currentWeight - strategy.startWeight) * 10) / 10;

    // Phase-specific calculations
    let projectedFinishDate = null;
    let daysRemaining = null;
    let progressPct = 0;
    let statusText = '';
    let dailyCalorieTarget = Math.round(tdee);
    let dailyDeficitOrSurplus = 0;

    if (strategy.phase === 'maintenance') {
      const minBound = Math.round((strategy.targetWeight - strategy.corridor) * 10) / 10;
      const maxBound = Math.round((strategy.targetWeight + strategy.corridor) * 10) / 10;
      const inCorridor = currentWeight >= minBound && currentWeight <= maxBound;

      statusText = inCorridor
        ? `In Corridor (${minBound} – ${maxBound} kg)`
        : currentWeight < minBound
          ? `Below Corridor (${currentWeight} < ${minBound} kg)`
          : `Above Corridor (${currentWeight} > ${maxBound} kg)`;

      progressPct = inCorridor ? 100 : Math.max(0, 100 - Math.round(Math.abs(currentWeight - strategy.targetWeight) * 40));
      dailyCalorieTarget = Math.round(tdee);
      dailyDeficitOrSurplus = 0;
    } else if (strategy.phase === 'cut') {
      const totalToLose = strategy.startWeight - strategy.targetWeight;
      const lostSoFar = strategy.startWeight - currentWeight;
      progressPct = totalToLose > 0 ? Math.min(100, Math.max(0, Math.round((lostSoFar / totalToLose) * 100))) : 0;

      const remainingToLose = Math.max(0, currentWeight - strategy.targetWeight);
      const rateAbs = Math.max(0.01, Math.abs(finiteOr(strategy.targetRate, -0.5)));
      const effectiveRate = -rateAbs;
      const timeline = this.projectTimeline(currentWeight, Math.min(currentWeight, strategy.targetWeight), effectiveRate);
      daysRemaining = remainingToLose === 0 ? 0 : (timeline.daysRemaining ?? Math.round((remainingToLose / rateAbs) * 7));
      projectedFinishDate = timeline.projectedFinishDate || Utils.formatDate(new Date());

      dailyDeficitOrSurplus = this.dailyDeltaFromRate(effectiveRate);
      dailyCalorieTarget = Math.max(1200, Math.round(tdee + dailyDeficitOrSurplus));
      statusText = `${progressPct}% complete • ${remainingToLose.toFixed(1)} kg left`;
    } else if (strategy.phase === 'bulk') {
      const totalToGain = strategy.targetWeight - strategy.startWeight;
      const gainedSoFar = currentWeight - strategy.startWeight;
      progressPct = totalToGain > 0 ? Math.min(100, Math.max(0, Math.round((gainedSoFar / totalToGain) * 100))) : 0;

      const remainingToGain = Math.max(0, strategy.targetWeight - currentWeight);
      const rate = Math.max(0.01, Math.abs(finiteOr(strategy.targetRate, 0.25)));
      const timeline = this.projectTimeline(currentWeight, Math.max(currentWeight, strategy.targetWeight), rate);
      daysRemaining = remainingToGain === 0 ? 0 : (timeline.daysRemaining ?? Math.round((remainingToGain / rate) * 7));
      projectedFinishDate = timeline.projectedFinishDate || Utils.formatDate(new Date());

      dailyDeficitOrSurplus = this.dailyDeltaFromRate(rate);
      dailyCalorieTarget = Math.max(1200, Math.round(tdee + dailyDeficitOrSurplus));
      statusText = `${progressPct}% complete • ${remainingToGain.toFixed(1)} kg left`;
    }

    // Guardrail warning (non-blocking) for aggressive deficits or low floors
    const pctPerWeek = this.ratePctPerWeek(
      strategy.phase === 'cut' ? -Math.abs(finiteOr(strategy.targetRate, 0)) : finiteOr(strategy.targetRate, 0),
      currentWeight,
    );
    let guardrailWarning = null;
    if (strategy.phase === 'cut' && (pctPerWeek < -1.0 || dailyCalorieTarget <= 1350)) {
      guardrailWarning = `Aggressive pace (${pctPerWeek.toFixed(2)}% BW/wk, ${dailyCalorieTarget.toLocaleString()} kcal/d). Watch recovery and protein.`;
    } else if (strategy.phase === 'bulk' && pctPerWeek > 0.6) {
      guardrailWarning = `Fast surplus (+${pctPerWeek.toFixed(2)}% BW/wk) increases fat gain ratio.`;
    }

    // Macro targets for strategy
    const proteinGrams = Math.round(currentWeight * strategy.proteinPerKg);
    let fatRatio = 0.25;
    if (strategy.dietStyle === 'low_carb') fatRatio = 0.40;
    else if (strategy.dietStyle === 'low_fat' || strategy.dietStyle === 'athletic') fatRatio = 0.20;

    const fatGrams = Math.round((dailyCalorieTarget * fatRatio) / 9);
    const carbGrams = Math.max(25, Math.round((dailyCalorieTarget - (proteinGrams * 4) - (fatGrams * 9)) / 4));
    const fiberGrams = Math.max(25, Math.round((dailyCalorieTarget / 1000) * 14));
    const weekendSurplusKcal = Math.max(0, Math.min(600, Math.round(finiteOr(strategy.weekendSurplusKcal, 0))));
    const weekdayCalorieTarget = weekendSurplusKcal > 0
      ? Math.max(1200, Math.round(dailyCalorieTarget - (weekendSurplusKcal * 2) / 5))
      : dailyCalorieTarget;
    const weekendCalorieTarget = weekendSurplusKcal > 0
      ? Math.round(dailyCalorieTarget + weekendSurplusKcal)
      : dailyCalorieTarget;

    return {
      strategy,
      weeksInPhase,
      currentWeight,
      weightChange,
      progressPct,
      statusText,
      dailyCalorieTarget,
      weekdayCalorieTarget,
      weekendCalorieTarget,
      weekendSurplusKcal,
      dailyDeficitOrSurplus,
      pctPerWeek,
      guardrailWarning,
      projectedFinishDate,
      daysRemaining,
      macros: {
        protein: proteinGrams,
        fat: fatGrams,
        carbs: carbGrams,
        fiber: fiberGrams,
      },
    };
  },

  /**
   * Saves strategy, updates settings, synchronizes goal & localStorage, and refreshes coach targets.
   * @param {object} newStrategy
   */
  saveStrategy(newStrategy) {
    if (!newStrategy) return;
    const state = StateManager.getState();
    const fallbackWeight = Selectors.selectDisplayStats(state)?.currentWeight ?? 70.9;
    const phase = newStrategy.phase || 'maintenance';
    const rawRate = finiteOr(newStrategy.targetRate, phase === 'cut' ? -0.5 : phase === 'bulk' ? 0.25 : 0.0);
    const normalizedRate = phase === 'maintenance'
      ? 0.0
      : phase === 'cut'
        ? -Math.max(0.05, Math.min(2.5, Math.abs(rawRate)))
        : Math.max(0.05, Math.min(1.5, Math.abs(rawRate)));

    const sanitized = {
      phase,
      targetWeight: finiteOr(newStrategy.targetWeight, 71.0),
      corridor: Math.max(0.2, Math.min(3.0, finiteOr(newStrategy.corridor, 0.75))),
      targetRate: normalizedRate,
      startDate: newStrategy.startDate || Utils.formatDate(new Date()),
      startWeight: finiteOr(newStrategy.startWeight, fallbackWeight),
      proteinPerKg: Math.max(1.2, Math.min(3.5, finiteOr(newStrategy.proteinPerKg, 2.0))),
      dietStyle: newStrategy.dietStyle || 'balanced',
      weekendSurplusKcal: Math.max(0, Math.min(600, Math.round(finiteOr(newStrategy.weekendSurplusKcal, 0)))),
    };

    try {
      localStorage.setItem(STRATEGY_STORAGE_KEY, JSON.stringify(sanitized));
    } catch (err) {
      console.warn('[StrategyService] Failed to persist strategy', err);
    }

    // Synchronize settings
    SettingsService.save({
      dietPhase: sanitized.phase,
      proteinPerKg: sanitized.proteinPerKg,
      dietStyle: sanitized.dietStyle,
      corridorKg: sanitized.corridor,
      weekendSurplusKcal: sanitized.weekendSurplusKcal,
    });

    StateManager.dispatch({
      type: 'UPDATE_SETTINGS',
      payload: {
        dietPhase: sanitized.phase,
        proteinPerKg: sanitized.proteinPerKg,
        dietStyle: sanitized.dietStyle,
        corridorKg: sanitized.corridor,
        weekendSurplusKcal: sanitized.weekendSurplusKcal,
      },
    });

    // Synchronize Goal both in state and localStorage
    let goalDate = null;
    if (sanitized.phase !== 'maintenance') {
      if (newStrategy.targetDate instanceof Date && !isNaN(newStrategy.targetDate.getTime())) {
        goalDate = newStrategy.targetDate;
      } else {
        const progress = this.computeProgress(sanitized);
        if (progress.projectedFinishDate) {
          goalDate = new Date(progress.projectedFinishDate + 'T00:00:00');
        }
      }
    }

    StateManager.dispatch({
      type: 'LOAD_GOAL',
      payload: {
        weight: sanitized.targetWeight,
        date: goalDate,
        targetRate: sanitized.phase === 'maintenance' ? 0.0 : sanitized.targetRate,
      },
    });
    GoalManager.save();

    // Update MacroTargetService
    const plan = AdaptiveMacroCoach.calculatePlan();
    AdaptiveMacroCoach.applyPlan(plan, { silent: true });

    Utils.showStatusMessage(
      `Strategy updated (${sanitized.phase.toUpperCase()}): ${plan.avgDailyCalorieTarget.toLocaleString()} kcal/day.`,
      'success',
      4000
    );
  },

  /**
   * Synchronizes StrategyService & phase settings when the user edits Goal form directly.
   * Ensures a single source of truth across Strategy, Goal panel, Cockpit, and Check-In.
   */
  syncFromGoal({ weight, date, targetRate }) {
    const existing = this.getStrategy();
    const state = StateManager.getState();
    const stats = Selectors.selectDisplayStats(state) || {};
    const currentWeight = stats.currentSma ?? stats.currentWeight ?? existing.startWeight;

    let resolvedRate = Number.isFinite(targetRate) ? targetRate : null;
    if (resolvedRate == null && weight != null && date instanceof Date && !isNaN(date.getTime()) && currentWeight != null) {
      resolvedRate = this.rateToReachTargetByDate({ currentWeight, targetWeight: weight, targetDate: date });
    }

    let phase = existing.phase;
    if (resolvedRate != null) {
      if (resolvedRate < -0.05) phase = 'cut';
      else if (resolvedRate > 0.05) phase = 'bulk';
      else phase = 'maintenance';
    } else if (weight != null && currentWeight != null) {
      const diff = weight - currentWeight;
      if (diff < -0.3) phase = 'cut';
      else if (diff > 0.3) phase = 'bulk';
      else phase = 'maintenance';
    }

    const updated = {
      ...existing,
      phase,
      targetWeight: weight != null ? weight : existing.targetWeight,
      targetRate: phase === 'maintenance' ? 0.0 : (resolvedRate ?? (phase === 'cut' ? -0.5 : 0.25)),
      startDate: phase !== existing.phase ? Utils.formatDate(new Date()) : existing.startDate,
      startWeight: phase !== existing.phase ? (currentWeight ?? existing.startWeight) : existing.startWeight,
    };

    try {
      localStorage.setItem(STRATEGY_STORAGE_KEY, JSON.stringify(updated));
    } catch { /* ignore */ }

    SettingsService.save({ dietPhase: updated.phase });
    StateManager.dispatch({
      type: 'UPDATE_SETTINGS',
      payload: { dietPhase: updated.phase },
    });

    const plan = AdaptiveMacroCoach.calculatePlan();
    AdaptiveMacroCoach.applyPlan(plan, { silent: true });
    return updated;
  },
};
