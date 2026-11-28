import { describe, it, expect, vi } from 'vitest';
import { AdaptiveMacroCoach } from '../js/core/adaptiveMacroCoach.js';

describe('AdaptiveMacroCoach & Today Live Glance', () => {
  const createMockState = (overrides = {}) => ({
    processedData: [
      {
        dateString: '2026-09-17',
        date: new Date('2026-09-17T00:00:00'),
        value: 71.0,
        calorieIntake: 2600,
        protein: 140,
        carbs: 310,
        fat: 70,
        fiber: 28,
      },
      {
        dateString: '2026-09-18',
        date: new Date('2026-09-18T00:00:00'),
        value: 70.9,
        calorieIntake: 2150,
        protein: 135,
        carbs: 240,
        fat: 65,
        fiber: 22,
      },
    ],
    displayStats: {
      currentWeight: 70.9,
      currentSma: 71.1,
      avgTDEE_Adaptive: 2800,
      currentWeeklyRate: 0.0,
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

  it('calculates maintenance plan matching 100% TDEE with 2.0g/kg protein', () => {
    const state = createMockState();
    const plan = AdaptiveMacroCoach.calculatePlan(state);
    expect(plan.phase).toBe('maintenance');
    expect(plan.avgDailyCalorieTarget).toBe(2800);
    expect(plan.targetRateKgWk).toBe(0);

    // 70.9 kg * 2.0 = 141.8 -> 142g
    expect(plan.targets.protein).toBe(142);

    // Balanced fat = 25% of 2800 = 700 kcal / 9 = ~78g
    expect(plan.targets.fat).toBe(78);

    // Remaining carbs: 2800 - (142*4) - (78*9) = 2800 - 568 - 702 = 1530 / 4 = 383g
    expect(plan.targets.carbs).toBe(383);

    // Maintenance corridor around goal 71.0 kg: [70.25, 71.75] -> rounded [70.3, 71.8]
    expect(plan.maintenanceCorridor.center).toBe(71.0);
    expect(plan.maintenanceCorridor.min).toBe(70.3);
    expect(plan.maintenanceCorridor.max).toBe(71.8);
  });

  it('adjusts protein targets when proteinPerKg changes', () => {
    const mockState = createMockState({
      displayStats: { currentWeight: 70.0, avgTDEE_Adaptive: 2600 },
      settings: { dietPhase: 'maintenance', proteinPerKg: 2.2, dietStyle: 'balanced' },
    });
    const plan = AdaptiveMacroCoach.calculatePlan(mockState);
    // 70.0 * 2.2 = 154g
    expect(plan.targets.protein).toBe(154);
  });

  it('adjusts fat and carbs based on diet style', () => {
    const lowCarbState = createMockState({
      displayStats: { currentWeight: 70.0, avgTDEE_Adaptive: 2500 },
      settings: { dietPhase: 'maintenance', proteinPerKg: 2.0, dietStyle: 'low_carb' },
    });
    const plan = AdaptiveMacroCoach.calculatePlan(lowCarbState);
    // Low carb = 40% fat: 1000 kcal / 9 = 111g
    expect(plan.targets.fat).toBe(111);
  });

  it('computes live glance with remaining calories, macros and corridor status', () => {
    const state = createMockState();
    const glance = AdaptiveMacroCoach.getTodayGlance(state);
    expect(glance.weight).toBe(70.9);
    expect(glance.intake.calories).toBe(2150);
    expect(glance.intake.protein).toBe(135);
    expect(glance.remaining.calories).toBe(2800 - 2150); // 650 kcal left
    expect(glance.remaining.protein).toBe(142 - 135); // 7g protein left
    expect(glance.corridorStatus).toBe('in_corridor'); // 70.9 is between 70.3 and 71.8
  });

  it('switches active calorie & carb targets for training vs rest dayType', () => {
    const trainState = createMockState({
      settings: { dietPhase: 'cut', proteinPerKg: 2.0, dietStyle: 'balanced', dayType: 'training' },
      goal: { weight: 67.0, targetRate: -0.5 },
    });
    const restState = createMockState({
      settings: { dietPhase: 'cut', proteinPerKg: 2.0, dietStyle: 'balanced', dayType: 'rest' },
      goal: { weight: 67.0, targetRate: -0.5 },
    });

    const trainPlan = AdaptiveMacroCoach.calculatePlan(trainState);
    const restPlan = AdaptiveMacroCoach.calculatePlan(restState);

    expect(trainPlan.dayType).toBe('training');
    expect(restPlan.dayType).toBe('rest');
    expect(trainPlan.activeDailyCalorieTarget).toBe(trainPlan.trainingDays.calories);
    expect(restPlan.activeDailyCalorieTarget).toBe(restPlan.restDays.calories);
    expect(trainPlan.activeDailyCalorieTarget).toBeGreaterThan(restPlan.activeDailyCalorieTarget);
    expect(trainPlan.activeTargets.carbs).toBeGreaterThan(restPlan.activeTargets.carbs);

    const glanceTrain = AdaptiveMacroCoach.getTodayGlance(trainState);
    expect(glanceTrain.dailyCalorieTarget).toBe(trainPlan.trainingDays.calories);
  });

  it('computes 7d weekly flex bank over completed days', () => {
    const state = createMockState({
      processedData: [
        { dateString: '2026-09-14', calorieIntake: 2600, value: 71.0 },
        { dateString: '2026-09-15', calorieIntake: 2700, value: 71.0 },
        { dateString: '2026-09-16', calorieIntake: 2800, value: 70.9 },
      ],
    });
    const flex = AdaptiveMacroCoach.getWeeklyFlexBank(state);
    // Avg daily target is 2800: +200 + +100 + 0 = +300 kcal banked across 3 days
    expect(flex.daysCount).toBe(3);
    expect(flex.bankedKcal).toBe(300);
  });

  it('auto-detects training vs rest dayType from workout logs', () => {
    const workoutState = createMockState({
      settings: { dietPhase: 'maintenance', proteinPerKg: 2.0, dietStyle: 'balanced', dayType: 'auto' },
      processedData: [
        { dateString: '2026-09-18', value: 70.9, workoutCount: 1, totalSets: 14 },
      ],
    });
    const restState = createMockState({
      settings: { dietPhase: 'maintenance', proteinPerKg: 2.0, dietStyle: 'balanced', dayType: 'auto' },
      processedData: [
        { dateString: '2026-09-18', value: 70.9, isRestDay: true },
      ],
    });

    const trainPlan = AdaptiveMacroCoach.calculatePlan(workoutState);
    expect(trainPlan.dayTypeSetting).toBe('auto');
    expect(trainPlan.dayType).toBe('training');
    expect(trainPlan.activeDailyCalorieTarget).toBe(trainPlan.trainingDays.calories);

    const restPlan = AdaptiveMacroCoach.calculatePlan(restState);
    expect(restPlan.dayTypeSetting).toBe('auto');
    expect(restPlan.dayType).toBe('rest');
    expect(restPlan.activeDailyCalorieTarget).toBe(restPlan.restDays.calories);
  });

  it('applies weekend calorie banking across weekdays and weekends when weekendSurplusKcal > 0', () => {
    const splitState = createMockState({
      displayStats: { currentWeight: 70.0, avgTDEE_Adaptive: 2800 },
      settings: {
        dietPhase: 'maintenance',
        proteinPerKg: 2.0,
        dietStyle: 'balanced',
        dayType: 'normal',
        weekendSurplusKcal: 250,
      },
    });

    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date('2026-11-28T12:00:00')); // Saturday
      const weekendPlan = AdaptiveMacroCoach.calculatePlan(splitState);
      expect(weekendPlan.scheduleMode).toBe('weekend_split');
      expect(weekendPlan.isWeekendToday).toBe(true);
      expect(weekendPlan.weekdayCalorieTarget).toBe(2700);
      expect(weekendPlan.weekendCalorieTarget).toBe(3050);
      expect(weekendPlan.activeDailyCalorieTarget).toBe(3050);

      vi.setSystemTime(new Date('2026-11-30T12:00:00')); // Monday
      const weekdayPlan = AdaptiveMacroCoach.calculatePlan(splitState);
      expect(weekdayPlan.isWeekendToday).toBe(false);
      expect(weekdayPlan.activeDailyCalorieTarget).toBe(2700);
    } finally {
      vi.useRealTimers();
    }
  });
});
