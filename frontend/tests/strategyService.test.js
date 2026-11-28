import { describe, it, expect, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { StrategyService } from '../js/core/strategyService.js';
import { StateManager, ActionTypes } from '../js/core/stateManager.js';
import { SettingsService } from '../js/core/settingsService.js';

function createMemoryStorage() {
  const store = new Map();
  return {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(String(k), String(v)); },
    removeItem: (k) => { store.delete(k); },
    clear: () => store.clear(),
  };
}

describe('StrategyService', () => {
  beforeEach(() => {
    globalThis.localStorage = createMemoryStorage();
    StateManager.dispatch({
      type: ActionTypes.SET_DISPLAY_STATS,
      payload: {
        currentWeight: 71.0,
        currentSma: 71.0,
        avgTDEE_Adaptive: 2800,
        currentWeeklyRate: 0.0,
      },
    });
    StateManager.dispatch({
      type: ActionTypes.UPDATE_SETTINGS,
      payload: {
        dietPhase: 'maintenance',
        proteinPerKg: 2.0,
        dietStyle: 'balanced',
      },
    });
  });

  const createMockState = (overrides = {}) => ({
    displayStats: {
      currentWeight: 71.0,
      currentSma: 71.0,
      avgTDEE_Adaptive: 2800,
      currentWeeklyRate: 0.0,
    },
    settings: {
      dietPhase: 'maintenance',
      proteinPerKg: 2.0,
      dietStyle: 'balanced',
    },
    goal: {
      weight: 71.0,
      targetRate: 0.0,
    },
    ...overrides,
  });

  it('loads default maintenance strategy when storage is empty', () => {
    const strat = StrategyService.getStrategy();
    expect(strat.phase).toBe('maintenance');
    expect(strat.proteinPerKg).toBe(2.0);
    expect(strat.dietStyle).toBe('balanced');
    expect(strat.corridor).toBe(0.75);
    expect(strat.targetRate).toBe(0.0);
  });

  it('computes progress for maintenance when within corridor', () => {
    const state = createMockState({
      displayStats: { currentWeight: 71.2, avgTDEE_Adaptive: 2850 },
    });
    const strat = {
      phase: 'maintenance',
      targetWeight: 71.0,
      corridor: 0.75,
      targetRate: 0.0,
      startDate: '2026-09-01',
      startWeight: 71.0,
      proteinPerKg: 2.0,
      dietStyle: 'balanced',
    };

    const progress = StrategyService.computeProgress(strat, state);
    expect(progress.progressPct).toBe(100);
    expect(progress.statusText).toContain('In Corridor');
    expect(progress.dailyCalorieTarget).toBe(2850);
    expect(progress.dailyDeficitOrSurplus).toBe(0);
    expect(progress.macros.protein).toBe(Math.round(71.2 * 2.0)); // 142g
  });

  it('computes progress for maintenance when drifting outside corridor', () => {
    const state = createMockState({
      displayStats: { currentWeight: 72.5, avgTDEE_Adaptive: 2800 },
    });
    const strat = {
      phase: 'maintenance',
      targetWeight: 71.0,
      corridor: 0.75,
      targetRate: 0.0,
      startDate: '2026-09-01',
      startWeight: 71.0,
      proteinPerKg: 2.0,
      dietStyle: 'balanced',
    };

    const progress = StrategyService.computeProgress(strat, state);
    expect(progress.progressPct).toBeLessThan(100);
    expect(progress.statusText).toContain('Above Corridor');
  });

  it('computes progress and forecast for cutting phase', () => {
    const state = createMockState({
      displayStats: { currentWeight: 73.0, avgTDEE_Adaptive: 2800 },
    });
    const strat = {
      phase: 'cut',
      targetWeight: 70.0, // 3kg to lose
      corridor: 0.75,
      targetRate: -0.50, // 0.5kg/wk -> ~6 weeks
      startDate: '2026-09-01',
      startWeight: 75.0, // started at 75kg, now 73kg -> 2kg lost out of 5kg total = 40%
      proteinPerKg: 2.2,
      dietStyle: 'balanced',
    };

    const progress = StrategyService.computeProgress(strat, state);
    expect(progress.progressPct).toBe(40);
    expect(progress.statusText).toContain('40% complete');
    expect(progress.daysRemaining).toBe(42); // 3kg / 0.5kg/wk * 7 = 42 days
    expect(progress.projectedFinishDate).toBeTruthy();
    expect(progress.dailyDeficitOrSurplus).toBe(-550); // -0.50 / 7 * 7700 = -550 kcal
    expect(progress.dailyCalorieTarget).toBe(2250); // 2800 - 550 = 2250 kcal
    expect(progress.macros.protein).toBe(Math.round(73.0 * 2.2)); // 161g
  });

  it('computes progress and forecast for bulking phase', () => {
    const state = createMockState({
      displayStats: { currentWeight: 72.0, avgTDEE_Adaptive: 2750 },
    });
    const strat = {
      phase: 'bulk',
      targetWeight: 75.0,
      corridor: 0.75,
      targetRate: 0.25,
      startDate: '2026-09-01',
      startWeight: 70.0,
      proteinPerKg: 2.0,
      dietStyle: 'balanced',
    };

    const progress = StrategyService.computeProgress(strat, state);
    expect(progress.progressPct).toBe(40); // 2kg gained out of 5kg = 40%
    expect(progress.daysRemaining).toBe(84); // 3kg / 0.25 * 7 = 84 days
    expect(progress.dailyDeficitOrSurplus).toBe(275); // 0.25 / 7 * 7700 = 275 kcal
    expect(progress.dailyCalorieTarget).toBe(3025); // 2750 + 275 = 3025 kcal
  });

  it('saves strategy and synchronizes settings and state', () => {
    const newStrat = {
      phase: 'cut',
      targetWeight: 68.5,
      corridor: 0.75,
      targetRate: -0.40,
      startDate: '2026-09-18',
      startWeight: 71.0,
      proteinPerKg: 2.2,
      dietStyle: 'low_carb',
    };

    StrategyService.saveStrategy(newStrat);

    const loaded = StrategyService.getStrategy();
    expect(loaded.phase).toBe('cut');
    expect(loaded.targetWeight).toBe(68.5);
    expect(loaded.targetRate).toBe(-0.40);
    expect(loaded.proteinPerKg).toBe(2.2);
    expect(loaded.dietStyle).toBe('low_carb');

    const state = StateManager.getState();
    expect(state.settings.dietPhase).toBe('cut');
    expect(state.settings.proteinPerKg).toBe(2.2);
    expect(state.settings.dietStyle).toBe('low_carb');
    expect(state.goal.weight).toBe(68.5);
  });

  it('converts bidirectionally between weekly rate, % BW/wk, daily kcal delta, and target date', () => {
    expect(StrategyService.dailyDeltaFromRate(-0.5)).toBe(-550);
    expect(StrategyService.rateFromDailyDelta(-550)).toBeCloseTo(-0.5, 2);
    expect(StrategyService.ratePctPerWeek(-0.75, 75)).toBeCloseTo(-1.0, 2);
    expect(StrategyService.rateFromPctPerWeek(-1.0, 75)).toBeCloseTo(-0.75, 2);

    const rate = StrategyService.rateToReachTargetByDate({
      currentWeight: 80.0,
      targetWeight: 76.0,
      targetDate: '2026-11-29',
      asOfDate: new Date(2026, 9, 4), // 56 days (8 weeks) earlier -> -0.50 kg/wk
    });
    expect(rate).toBeCloseTo(-0.5, 2);
  });

  it('triggers non-blocking guardrail warning on aggressive custom cut rate', () => {
    const state = createMockState({
      displayStats: { currentWeight: 70.0, avgTDEE_Adaptive: 2500 },
    });
    const strat = {
      phase: 'cut',
      targetWeight: 62.0,
      corridor: 0.75,
      targetRate: -1.10, // ~1.57% BW/wk -> triggers aggressive rate guardrail
      proteinPerKg: 2.0,
      dietStyle: 'balanced',
    };
    const progress = StrategyService.computeProgress(strat, state);
    expect(progress.pctPerWeek).toBeLessThan(-1.2);
    expect(progress.guardrailWarning).toBeTruthy();
    expect(progress.dailyCalorieTarget).toBe(2500 - 1210);
  });

  it('synchronizes strategy phase and custom rate from goal updates', () => {
    StrategyService.saveStrategy({
      phase: 'maintenance',
      targetWeight: 71.0,
      corridor: 0.85,
      targetRate: 0,
      proteinPerKg: 2.0,
      dietStyle: 'balanced',
    });

    const synced = StrategyService.syncFromGoal({
      weight: 66.0,
      targetRate: -0.42,
    });
    expect(synced.phase).toBe('cut');
    expect(synced.targetWeight).toBe(66.0);
    expect(synced.targetRate).toBeCloseTo(-0.42, 2);
    expect(synced.corridor).toBe(0.85);
    expect(StateManager.getState().settings.dietPhase).toBe('cut');
  });

  it('computes weekday/weekend split targets while preserving weekly calorie average', () => {
    const state = createMockState({
      displayStats: { currentWeight: 70.0, avgTDEE_Adaptive: 2500 },
    });
    const strat = {
      phase: 'cut',
      targetWeight: 67.0,
      corridor: 0.75,
      targetRate: -0.5, // -550 kcal/d -> avg target 1950 kcal
      proteinPerKg: 2.0,
      dietStyle: 'balanced',
      weekendSurplusKcal: 250,
    };
    const progress = StrategyService.computeProgress(strat, state);
    expect(progress.dailyCalorieTarget).toBe(1950);
    expect(progress.weekendSurplusKcal).toBe(250);
    expect(progress.weekdayCalorieTarget).toBe(1850); // 1950 - 250*2/5
    expect(progress.weekendCalorieTarget).toBe(2200); // 1950 + 250
    expect(progress.weekdayCalorieTarget * 5 + progress.weekendCalorieTarget * 2).toBe(1950 * 7);
  });

  it('allows arbitrary correlated decimals without strict HTML5 step mismatch across goal and strategy inputs', () => {
    const html = fs.readFileSync(path.resolve(__dirname, '../index.html'), 'utf8');
    expect(html).toMatch(/id="goalWeight"[^>]*step="any"/);
    expect(html).toMatch(/id="goalTargetRate"[^>]*step="any"/);
    expect(html).toMatch(/id="goalDeficitInput"[^>]*step="any"/);

    const modalSrc = fs.readFileSync(path.resolve(__dirname, '../js/ui/strategyModal.js'), 'utf8');
    expect(modalSrc).toMatch(/id="strat-target-weight"[^>]*step="any"/);
    expect(modalSrc).toMatch(/id="strat-rate-kg"[^>]*step="any"/);
    expect(modalSrc).toMatch(/id="strat-rate-pct"[^>]*step="any"/);
    expect(modalSrc).toMatch(/id="strat-daily-delta"[^>]*step="any"/);
  });
});
