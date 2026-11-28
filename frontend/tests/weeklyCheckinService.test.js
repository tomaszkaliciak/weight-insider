import { describe, it, expect, beforeEach } from 'vitest';
import { WeeklyCheckinService } from '../js/core/weeklyCheckinService.js';
import { MacroTargetService } from '../js/core/macroTargetService.js';
import { Utils } from '../js/core/utils.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => store.clear(),
  };
}

describe('WeeklyCheckinService', () => {
  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
  });

  const createMockState = (overrides = {}) => ({
    processedData: [
      { dateString: '2026-09-12', calorieIntake: 2750, value: 71.0 },
      { dateString: '2026-09-13', calorieIntake: 2800, value: 71.0 },
      { dateString: '2026-09-14', calorieIntake: 2700, value: 70.9 },
      { dateString: '2026-09-15', calorieIntake: 2850, value: 70.9 },
      { dateString: '2026-09-16', calorieIntake: 2780, value: 70.9 },
      { dateString: '2026-09-17', calorieIntake: 2810, value: 71.0 },
      { dateString: '2026-09-18', calorieIntake: 2790, value: 70.9 },
    ],
    displayStats: {
      currentWeight: 70.9,
      currentSma: 70.95,
      avgTDEE_Adaptive: 2800,
      currentWeeklyRate: 0.0,
      regressionSlopeWeekly: 0.0,
    },
    goal: {
      weight: 71.0,
      targetRate: 0,
    },
    settings: {
      dietPhase: 'maintenance',
      proteinPerKg: 2.0,
      dietStyle: 'balanced',
    },
    ...overrides,
  });

  it('evaluates maintenance when weight is stable (optimal, 0 kcal adjustment)', () => {
    const state = createMockState();
    const evaluation = WeeklyCheckinService.evaluateCheckin(state);

    expect(evaluation.phase).toBe('maintenance');
    expect(evaluation.status).toBe('optimal');
    expect(evaluation.adjustmentKcal).toBe(0);
    expect(evaluation.actionTitle).toContain('Maintain Current Targets');
    expect(evaluation.newTargets.calories).toBe(evaluation.currentTargets.calories);
    expect(evaluation.newTargets.protein).toBe(142); // 70.9 * 2.0 = 142g
  });

  it('recommends slight calorie trim if weight drifts up during maintenance', () => {
    const state = createMockState({
      displayStats: {
        currentWeight: 71.5,
        currentSma: 71.3,
        avgTDEE_Adaptive: 2750,
        currentWeeklyRate: 0.25,
        regressionSlopeWeekly: 0.25,
      },
    });
    const evaluation = WeeklyCheckinService.evaluateCheckin(state);

    expect(evaluation.phase).toBe('maintenance');
    expect(evaluation.status).toBe('gaining');
    expect(evaluation.adjustmentKcal).toBeLessThan(0);
    expect(evaluation.adjustmentKcal).toBeGreaterThanOrEqual(-150);
    expect(evaluation.newTargets.calories).toBeLessThan(evaluation.currentTargets.calories);
  });

  it('recommends adding calories if weight drifts down during maintenance', () => {
    const state = createMockState({
      displayStats: {
        currentWeight: 70.2,
        currentSma: 70.4,
        avgTDEE_Adaptive: 2900,
        currentWeeklyRate: -0.22,
        regressionSlopeWeekly: -0.22,
      },
    });
    const evaluation = WeeklyCheckinService.evaluateCheckin(state);

    expect(evaluation.phase).toBe('maintenance');
    expect(evaluation.status).toBe('losing');
    expect(evaluation.adjustmentKcal).toBeGreaterThan(0);
    expect(evaluation.adjustmentKcal).toBeLessThanOrEqual(150);
    expect(evaluation.newTargets.calories).toBeGreaterThan(evaluation.currentTargets.calories);
  });

  it('applies checkin recommendation and saves history', () => {
    const state = createMockState();
    const evaluation = WeeklyCheckinService.evaluateCheckin(state);

    WeeklyCheckinService.applyCheckin(evaluation);

    const history = WeeklyCheckinService.getHistory();
    expect(history.length).toBe(1);
    expect(history[0].phase).toBe('maintenance');
    expect(history[0].newCalories).toBe(evaluation.newTargets.calories);

    const savedTargets = MacroTargetService.load();
    expect(savedTargets.protein).toBe(evaluation.newTargets.protein);
  });

  it('excludes incomplete today intake from 7-day rolling intake average when prior days exist', () => {
    const todayStr = Utils.formatDate(new Date());
    const state = createMockState({
      processedData: [
        { dateString: '2026-09-14', calorieIntake: 2800, value: 71.0 },
        { dateString: '2026-09-15', calorieIntake: 2800, value: 70.9 },
        { dateString: '2026-09-16', calorieIntake: 2800, value: 70.9 },
        { dateString: todayStr, calorieIntake: 350, value: 70.8 }, // Partial breakfast only
      ],
    });
    const evaluation = WeeklyCheckinService.evaluateCheckin(state);
    expect(evaluation.excludedPartialToday).toBe(true);
    expect(evaluation.loggedDaysCount).toBe(3);
    expect(evaluation.avgIntake).toBe(2800);
    expect(Array.isArray(evaluation.last7DaysDetail)).toBe(true);
    expect(evaluation.last7DaysDetail).toHaveLength(4);
    expect(evaluation.last7DaysDetail.filter((d) => !d.excluded)).toHaveLength(3);
    expect(evaluation.last7DaysDetail.find((d) => d.dateString === todayStr)?.excluded).toBe(true);
  });
});
