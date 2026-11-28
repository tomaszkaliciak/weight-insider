// js/core/adaptiveMacroCoach.js
// MacroFactor / Carbon Style Adaptive Macro & Calorie Coach.
// Calculates optimal weekly targets and split for Training vs Rest Days based on Adaptive TDEE,
// current body weight, and rate of change goals. Supports Cut, Bulk, and Maintenance phases.

import { StateManager } from './stateManager.js';
import { MacroTargetService } from './macroTargetService.js';
import { CONFIG } from '../config.js';
import { Utils } from './utils.js';
import * as Selectors from './selectors.js';

export const AdaptiveMacroCoach = {
  /**
   * Calculates adaptive calorie and macro targets for the user.
   * @param {object} [stateSnapshot]
   * @returns {object} Coaching plan object.
   */
  calculatePlan(stateSnapshot) {
    const state = stateSnapshot || StateManager.getState();
    const stats = Selectors.selectDisplayStats(state) || {};
    const goal = Selectors.selectGoal(state) || {};
    const settings = state.settings || {};

    const tdee = stats.avgTDEE_Adaptive || stats.avgTDEE_WgtChange || stats.avgExpenditureGFit || 2200;
    const currentWeightKg = stats.currentWeight || stats.currentSma || 70.9;

    // Detect or resolve active diet phase: 'maintenance' | 'cut' | 'bulk'
    let phase = settings.dietPhase;
    if (!phase) {
      if (goal.targetRate === 0 || (goal.weight != null && Math.abs(goal.weight - currentWeightKg) < 0.2)) {
        phase = 'maintenance';
      } else if (goal.targetRate != null) {
        phase = goal.targetRate < 0 ? 'cut' : 'bulk';
      } else {
        phase = 'maintenance';
      }
    }

    // Weekly rate of change based on phase
    let targetRateKgWk = 0;
    if (phase === 'maintenance') {
      targetRateKgWk = 0;
    } else if (phase === 'cut') {
      targetRateKgWk = goal.targetRate != null && goal.targetRate < 0 ? goal.targetRate : -0.5;
    } else if (phase === 'bulk') {
      targetRateKgWk = goal.targetRate != null && goal.targetRate > 0 ? goal.targetRate : 0.25;
    }

    // Daily deficit/surplus based on target weekly rate
    const dailyAdjustment = (targetRateKgWk / 7) * CONFIG.KCALS_PER_KG;
    const avgDailyCalorieTarget = Math.max(1200, Math.round(tdee + dailyAdjustment));

    // Protein requirement: configurable g/kg bodyweight (default 2.0g / kg)
    const proteinPerKg = settings.proteinPerKg != null ? parseFloat(settings.proteinPerKg) : 2.0;
    const proteinGrams = Math.round(currentWeightKg * proteinPerKg);
    const proteinKcals = proteinGrams * 4;

    // Fat requirement based on diet style
    const dietStyle = settings.dietStyle || 'balanced';
    let fatRatio = 0.25;
    if (dietStyle === 'low_carb') fatRatio = 0.40;
    else if (dietStyle === 'low_fat' || dietStyle === 'athletic') fatRatio = 0.20;

    const fatKcals = avgDailyCalorieTarget * fatRatio;
    const fatGrams = Math.round(fatKcals / 9);

    // Remaining calories for carbs
    const carbKcals = Math.max(100, avgDailyCalorieTarget - proteinKcals - fatKcals);
    const carbGrams = Math.round(carbKcals / 4);

    // Recommended daily fiber (14g per 1000 kcal)
    const fiberGrams = Math.max(25, Math.round((avgDailyCalorieTarget / 1000) * 14));

    // Maintenance corridor (e.g. ±corridorKg around target or current SMA)
    const corridorHalfWidth = settings.corridorKg != null && Number.isFinite(parseFloat(settings.corridorKg))
      ? parseFloat(settings.corridorKg)
      : 0.75;
    const corridorCenter = (phase === 'maintenance' && goal.weight != null)
      ? goal.weight
      : (stats.currentSma || currentWeightKg);
    const maintenanceCorridor = {
      center: Math.round(corridorCenter * 10) / 10,
      min: Math.round((corridorCenter - corridorHalfWidth) * 10) / 10,
      max: Math.round((corridorCenter + corridorHalfWidth) * 10) / 10,
    };

    // Training vs Rest day split (4 training, 3 rest days)
    const trainingDayBonusKcal = 150;
    const restDayReductionKcal = Math.round((trainingDayBonusKcal * 4) / 3);

    const trainingTargetKcal = Math.max(1200, avgDailyCalorieTarget + trainingDayBonusKcal);
    const trainingCarbGrams = Math.max(25, Math.round(carbGrams + (trainingDayBonusKcal / 4)));

    const restTargetKcal = Math.max(1200, avgDailyCalorieTarget - restDayReductionKcal);
    const restCarbGrams = Math.max(25, Math.round(carbGrams - (restDayReductionKcal / 4)));

    const dayTypeSetting = ['auto', 'normal', 'training', 'rest'].includes(settings.dayType)
      ? settings.dayType
      : 'normal';
    const dayType = dayTypeSetting === 'auto'
      ? this._resolveAutoDayType(Selectors.selectProcessedData(state) || [])
      : dayTypeSetting;

    const weekendSurplusKcal = Math.max(0, Math.min(600, Math.round(parseFloat(settings.weekendSurplusKcal) || 0)));
    const scheduleMode = weekendSurplusKcal > 0 ? 'weekend_split' : 'flat';
    const weekdayCalorieTarget = scheduleMode === 'weekend_split'
      ? Math.max(1200, Math.round(avgDailyCalorieTarget - (weekendSurplusKcal * 2) / 5))
      : avgDailyCalorieTarget;
    const weekendCalorieTarget = scheduleMode === 'weekend_split'
      ? Math.round(avgDailyCalorieTarget + weekendSurplusKcal)
      : avgDailyCalorieTarget;
    const refDay = (state.asOfDate instanceof Date ? state.asOfDate : new Date()).getDay();
    const isWeekendToday = refDay === 0 || refDay === 6;

    let activeDailyCalorieTarget = avgDailyCalorieTarget;
    if (dayType === 'training') {
      activeDailyCalorieTarget = trainingTargetKcal;
    } else if (dayType === 'rest') {
      activeDailyCalorieTarget = restTargetKcal;
    } else if (scheduleMode === 'weekend_split') {
      activeDailyCalorieTarget = isWeekendToday ? weekendCalorieTarget : weekdayCalorieTarget;
    }
    const deltaCarbs = Math.round((activeDailyCalorieTarget - avgDailyCalorieTarget) / 4);
    const activeTargets = {
      protein: proteinGrams,
      carbs: Math.max(25, carbGrams + deltaCarbs),
      fat: fatGrams,
      fiber: fiberGrams,
    };

    return {
      phase,
      dietStyle,
      dayType,
      dayTypeSetting,
      scheduleMode,
      weekendSurplusKcal,
      isWeekendToday,
      weekdayCalorieTarget,
      weekendCalorieTarget,
      proteinPerKg,
      avgDailyCalorieTarget,
      activeDailyCalorieTarget,
      targetRateKgWk,
      targets: {
        protein: proteinGrams,
        carbs: carbGrams,
        fat: fatGrams,
        fiber: fiberGrams,
      },
      activeTargets,
      maintenanceCorridor,
      trainingDays: {
        calories: trainingTargetKcal,
        protein: proteinGrams,
        carbs: trainingCarbGrams,
        fat: fatGrams,
      },
      restDays: {
        calories: restTargetKcal,
        protein: proteinGrams,
        carbs: restCarbGrams,
        fat: fatGrams,
      },
      tdee: Math.round(tdee),
      currentWeightKg: Math.round(currentWeightKg * 10) / 10,
    };
  },

  /**
   * Resolves effective day type from logged workout / rest-day telemetry.
   * Checks today's entry first, then falls back to the latest entry.
   */
  _resolveAutoDayType(processedData) {
    if (!Array.isArray(processedData) || processedData.length === 0) return 'normal';
    const todayStr = Utils.formatDate(new Date());
    const entry =
      [...processedData].reverse().find((d) => d.dateString === todayStr) ||
      processedData[processedData.length - 1];
    if (!entry) return 'normal';

    if (
      (entry.workoutCount != null && entry.workoutCount > 0) ||
      (entry.totalSets != null && entry.totalSets > 0) ||
      (entry.totalVolume != null && entry.totalVolume > 0)
    ) {
      return 'training';
    }
    if (entry.isRestDay === true) {
      return 'rest';
    }
    return 'normal';
  },

  /**
   * Computes completed-day calorie bank vs current target over the last up-to-7 logged days.
   * Excludes today's in-progress log when previous completed days exist.
   */
  getWeeklyFlexBank(stateSnapshot, planOverride) {
    const state = stateSnapshot || StateManager.getState();
    const plan = planOverride || this.calculatePlan(state);
    const processedData = Selectors.selectProcessedData(state) || [];
    const todayStr = Utils.formatDate(new Date());
    const completedLogged = processedData.filter(
      (d) => d.dateString !== todayStr && d.calorieIntake != null && d.calorieIntake > 0,
    );
    const sample = completedLogged.slice(-7);
    if (!sample.length) {
      return { bankedKcal: null, daysCount: 0 };
    }
    const totalLogged = sample.reduce((sum, d) => sum + d.calorieIntake, 0);
    const totalBudget = plan.avgDailyCalorieTarget * sample.length;
    return {
      bankedKcal: Math.round(totalBudget - totalLogged),
      daysCount: sample.length,
    };
  },

  /**
   * Returns current day or latest logged day status compared to adaptive coaching targets.
   * @param {object} [stateSnapshot]
   * @returns {object} Today's live glance model.
   */
  getTodayGlance(stateSnapshot) {
    const state = stateSnapshot || StateManager.getState();
    const plan = this.calculatePlan(state);
    const processedData = Selectors.selectProcessedData(state) || [];
    const stats = Selectors.selectDisplayStats(state) || {};

    const todayStr = Utils.formatDate(new Date());
    let latestPoint = [...processedData].reverse().find((d) => d.dateString === todayStr);
    let isToday = true;

    if (!latestPoint && processedData.length > 0) {
      latestPoint = processedData[processedData.length - 1];
      isToday = latestPoint.dateString === todayStr;
    }

    const currentWeight = latestPoint?.value ?? stats.currentWeight ?? stats.currentSma ?? 70.9;
    const loggedCalories = latestPoint?.calorieIntake ?? 0;
    const loggedProtein = latestPoint?.protein ?? 0;
    const loggedCarbs = latestPoint?.carbs ?? 0;
    const loggedFat = latestPoint?.fat ?? 0;
    const loggedFiber = latestPoint?.fiber ?? 0;

    const dailyCalorieTarget = plan.activeDailyCalorieTarget ?? plan.avgDailyCalorieTarget;
    const targetMacros = plan.activeTargets ?? plan.targets;

    const remainingCalories = dailyCalorieTarget - loggedCalories;
    const remainingProtein = Math.max(0, targetMacros.protein - loggedProtein);
    const remainingCarbs = Math.max(0, targetMacros.carbs - loggedCarbs);
    const remainingFat = Math.max(0, targetMacros.fat - loggedFat);
    const remainingFiber = Math.max(0, targetMacros.fiber - loggedFiber);
    const weeklyFlexBank = this.getWeeklyFlexBank(state, plan);

    // Maintenance corridor checking
    let corridorStatus = 'in_corridor';
    if (plan.maintenanceCorridor && currentWeight != null) {
      if (currentWeight < plan.maintenanceCorridor.min) {
        corridorStatus = 'below_corridor';
      } else if (currentWeight > plan.maintenanceCorridor.max) {
        corridorStatus = 'above_corridor';
      }
    }

    return {
      dateString: latestPoint?.dateString || todayStr,
      isToday,
      plan,
      dayType: plan.dayType,
      dayTypeSetting: plan.dayTypeSetting || plan.dayType,
      dailyCalorieTarget,
      weeklyFlexBank,
      weight: currentWeight != null ? Math.round(currentWeight * 10) / 10 : null,
      currentSma: stats.currentSma != null ? Math.round(stats.currentSma * 10) / 10 : null,
      rate: stats.regressionSlopeWeekly ?? stats.currentWeeklyRate ?? 0,
      intake: {
        calories: loggedCalories,
        protein: loggedProtein,
        carbs: loggedCarbs,
        fat: loggedFat,
        fiber: loggedFiber,
      },
      remaining: {
        calories: remainingCalories,
        protein: remainingProtein,
        carbs: remainingCarbs,
        fat: remainingFat,
        fiber: remainingFiber,
      },
      percentages: {
        calories: Math.min(200, Math.round((loggedCalories / (dailyCalorieTarget || 1)) * 100)),
        protein: Math.min(200, Math.round((loggedProtein / (targetMacros.protein || 1)) * 100)),
        carbs: Math.min(200, Math.round((loggedCarbs / (targetMacros.carbs || 1)) * 100)),
        fat: Math.min(200, Math.round((loggedFat / (targetMacros.fat || 1)) * 100)),
        fiber: Math.min(200, Math.round((loggedFiber / (targetMacros.fiber || 1)) * 100)),
      },
      corridorStatus,
    };
  },

  /**
   * Applies the calculated plan targets into persistent MacroTargetService storage.
   */
  applyPlan(plan, { silent = false } = {}) {
    if (!plan || !plan.targets) return;
    const existing = MacroTargetService.load();
    MacroTargetService.save({ ...existing, ...(plan.activeTargets || plan.targets) });
    StateManager.dispatch({
      type: 'UPDATE_SETTINGS',
      payload: {
        macroTargetsAppliedAt: new Date().toISOString(),
        dietPhase: plan.phase,
        proteinPerKg: plan.proteinPerKg,
        dietStyle: plan.dietStyle,
      },
    });
    if (!silent) {
      Utils.showStatusMessage(
        `Adaptive Macro Plan applied! Target: ${plan.activeDailyCalorieTarget ?? plan.avgDailyCalorieTarget} kcal (${plan.targets.protein}g P / ${plan.targets.carbs}g C / ${plan.targets.fat}g F).`,
        'success',
        4000
      );
    }
  }
};
