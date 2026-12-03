import { describe, it, expect } from 'vitest';
import { MetabolicAdaptationRenderer } from '../js/ui/renderers/metabolicAdaptationRenderer.js';
import { emptyWidgetIds } from '../js/core/widgetEmptiness.js';

describe('MetabolicAdaptationRenderer', () => {
  const generateData = (count, options = {}) => {
    const { startWeight = 72.0, weightDeltaPerDay = 0, avgIntake = 2500 } = options;
    const data = [];
    const baseDate = new Date('2026-08-01T00:00:00');

    for (let i = 0; i < count; i++) {
      const d = new Date(baseDate);
      d.setDate(d.getDate() + i);
      const weight = Math.round((startWeight + i * weightDeltaPerDay) * 100) / 100;
      data.push({
        date: d,
        dateString: d.toISOString().slice(0, 10),
        value: weight,
        sma: weight,
        calorieIntake: avgIntake + (i % 3 === 0 ? 50 : i % 3 === 1 ? -50 : 0),
      });
    }
    return data;
  };

  it('returns null if data length is insufficient (< 14 days)', () => {
    const shortData = generateData(10);
    const result = MetabolicAdaptationRenderer._calculateAdaptation(shortData);
    expect(result).toBeNull();
  });

  it('calculates stable energy flux during maintenance (stable weight and intake)', () => {
    // 35 days of stable weight and ~2600 kcal intake
    const data = generateData(35, { startWeight: 71.0, weightDeltaPerDay: 0, avgIntake: 2600 });
    const result = MetabolicAdaptationRenderer._calculateAdaptation(data);

    expect(result).not.toBeNull();
    expect(result.baselineTDEE).toBeGreaterThan(2400);
    expect(result.baselineTDEE).toBeLessThan(2800);
    expect(result.currentTDEE).toBeGreaterThan(2400);
    expect(result.currentTDEE).toBeLessThan(2800);
    // In stable maintenance, actual drop should be minimal
    expect(Math.abs(result.actualDrop)).toBeLessThan(100);
    expect(result.tdeeSeries.length).toBeGreaterThan(15);
  });

  it('detects metabolic adaptation during prolonged cutting (weight loss and TDEE decline)', () => {
    // 40 days where weight drops by ~0.08 kg/day (approx -0.56 kg/week)
    // Initial intake 2400, dropping to 2000 towards the end
    const data = [];
    const baseDate = new Date('2026-07-01T00:00:00');
    for (let i = 0; i < 40; i++) {
      const d = new Date(baseDate);
      d.setDate(d.getDate() + i);
      const weight = 75.0 - (i * 0.08); // total ~3.2 kg lost
      // Intake drops, and weight loss slows down slightly (metabolic downregulation)
      const intake = i < 20 ? 2400 : 1900;
      data.push({
        date: d,
        dateString: d.toISOString().slice(0, 10),
        value: weight,
        sma: weight,
        calorieIntake: intake,
      });
    }

    const result = MetabolicAdaptationRenderer._calculateAdaptation(data);
    expect(result).not.toBeNull();
    expect(result.weightLost).toBeGreaterThan(2.0);
    expect(result.expectedDrop).toBeGreaterThan(0); // ~25 kcal/kg
    expect(result.tdeeSeries.length).toBeGreaterThan(20);
  });

  it('uses actual calendar days for weight regression when there are date gaps and missing weights', () => {
    // True weight loss is 0.1 kg per calendar day (-770 kcal/day deficit) at 2000 kcal intake -> true TDEE = 2770 kcal.
    // Skip every 3rd calendar day and drop weight on some logged days to ensure index-based regression would fail.
    const data = [];
    const baseDate = new Date('2026-06-01T00:00:00');
    for (let day = 0; day < 42; day++) {
      if (day % 3 === 2) continue; // calendar gap
      const d = new Date(baseDate);
      d.setDate(d.getDate() + day);
      const hasWeight = day % 2 === 0;
      const w = hasWeight ? Math.round((80.0 - day * 0.1) * 100) / 100 : null;
      data.push({
        date: d,
        dateString: d.toISOString().slice(0, 10),
        value: w,
        sma: w,
        calorieIntake: 2000,
      });
    }

    const result = MetabolicAdaptationRenderer._calculateAdaptation(data);
    expect(result).not.toBeNull();
    expect(result.baselineTDEE).toBeGreaterThan(2700);
    expect(result.baselineTDEE).toBeLessThan(2840);
    expect(result.currentTDEE).toBeGreaterThan(2700);
    expect(result.currentTDEE).toBeLessThan(2840);
  });

  it('ignores zero and NaN calorie logs instead of treating them as 0 kcal intake', () => {
    const data = generateData(30, { startWeight: 75.0, weightDeltaPerDay: 0, avgIntake: 2500 });
    // Corrupt 4 days with 0 and NaN calories (still > 40% valid per window)
    data[5].calorieIntake = 0;
    data[12].calorieIntake = Number.NaN;
    data[20].calorieIntake = 0;
    data[25].calorieIntake = null;

    const result = MetabolicAdaptationRenderer._calculateAdaptation(data);
    expect(result).not.toBeNull();
    expect(result.baselineTDEE).toBeGreaterThan(2400);
    expect(result.currentTDEE).toBeGreaterThan(2400);
  });

  it('keeps baseline and current spans non-overlapping on short 20-day datasets', () => {
    // 20 days -> windowSize=7, tdeeSeries.length=14 -> span=7 (no overlap)
    // Even at minimum 14 days -> windowSize=7, tdeeSeries.length=8 -> span=4 (no overlap)
    const data = [];
    const baseDate = new Date('2026-08-01T00:00:00');
    for (let i = 0; i < 14; i++) {
      const d = new Date(baseDate);
      d.setDate(d.getDate() + i);
      data.push({
        date: d,
        dateString: d.toISOString().slice(0, 10),
        value: 75.0,
        sma: 75.0,
        calorieIntake: i < 7 ? 2600 : 2100,
      });
    }

    const result = MetabolicAdaptationRenderer._calculateAdaptation(data);
    expect(result).not.toBeNull();
    expect(result.tdeeSeries.length).toBe(8);
    expect(result.actualDrop).toBeGreaterThan(200);
  });

  it('skips windows whose valid weight measurements span too few calendar days', () => {
    const data = generateData(20, { startWeight: 75.0, weightDeltaPerDay: 0, avgIntake: 2400 });
    // Clear weights in the middle so some windows only have weights at consecutive 2 days
    for (let i = 2; i < 18; i++) {
      data[i].value = null;
      data[i].sma = null;
    }

    const result = MetabolicAdaptationRenderer._calculateAdaptation(data);
    expect(result).toBeNull();
  });

  it('aligns widgetEmptiness threshold with 14-day minimum requirement', () => {
    const days13 = generateData(13);
    const days14 = generateData(14);
    expect(emptyWidgetIds({ processedData: days13, filteredData: days13 })).toContain('metabolic-adaptation-card');
    expect(emptyWidgetIds({ processedData: days14, filteredData: days14 })).not.toContain('metabolic-adaptation-card');
  });

  it('computes expectedTdee trajectory, confidence, wearableDelta, and additive component identity', () => {
    const data = generateData(50, { startWeight: 78.0, weightDeltaPerDay: -0.05, avgIntake: 2200 });
    data.forEach((d, idx) => {
      d.googleFitTDEE = idx < 28 ? 2600 : 2450;
    });

    const result = MetabolicAdaptationRenderer._calculateAdaptation(data);
    expect(result).not.toBeNull();
    expect(result.confidence).toBe('High');
    expect(result.calorieCoverage).toBe(100);
    expect(result.wearableDelta).toBe(-150);
    expect(result.tdeeSeries[0].expectedTdee).toBe(result.baselineTDEE);
    expect(result.tdeeSeries[result.tdeeSeries.length - 1].expectedTdee).toBe(
      Math.round(result.baselineTDEE - result.weightLost * 25),
    );
    // Component identity: (-expectedDrop) + (-adaptiveDrop) === currentTDEE - baselineTDEE
    expect(-result.expectedDrop + -result.adaptiveDrop).toBe(result.currentTDEE - result.baselineTDEE);
  });

  it('ignores unsmoothed raw outlier/water-spike weights when sma is absent', () => {
    const data = generateData(30, { startWeight: 75.0, weightDeltaPerDay: 0, avgIntake: 2500 });
    data.forEach((d) => { d.sma = null; });
    data[18].value = 78.5;
    data[18].isWaterSpike = true;
    data[25].value = 79.0;
    data[25].isOutlier = true;

    const result = MetabolicAdaptationRenderer._calculateAdaptation(data);
    expect(result).not.toBeNull();
    expect(result.currentTDEE).toBeGreaterThan(2400);
    expect(result.currentTDEE).toBeLessThan(2600);
  });

  it('resolves data across 90d, phase, all, and chart modes with graceful fallback', () => {
    const processed = generateData(140, { startWeight: 80.0, weightDeltaPerDay: -0.04, avgIntake: 2300 });
    const filtered = processed.slice(-30);
    const phases = [
      {
        type: 'cut',
        startDate: processed[95].date,
        endDate: processed[139].date,
      },
    ];
    const state = { processedData: processed, filteredData: filtered, periodizationPhases: phases };

    const res90 = MetabolicAdaptationRenderer._resolveDataForMode(state, '90d');
    expect(res90.effectiveMode).toBe('90d');
    expect(res90.data.length).toBe(91);

    const resPhase = MetabolicAdaptationRenderer._resolveDataForMode(state, 'phase');
    expect(resPhase.effectiveMode).toBe('phase');
    expect(resPhase.data.length).toBe(45);

    const resChart = MetabolicAdaptationRenderer._resolveDataForMode(state, 'chart');
    expect(resChart.effectiveMode).toBe('chart');
    expect(resChart.data.length).toBe(30);

    const resAll = MetabolicAdaptationRenderer._resolveDataForMode(state, 'all');
    expect(resAll.effectiveMode).toBe('all');
    expect(resAll.data.length).toBe(140);

    // Narrow chart selection (< 14 days) falls back cleanly to all
    const narrowState = { ...state, filteredData: processed.slice(-7) };
    expect(MetabolicAdaptationRenderer._resolveDataForMode(narrowState, 'chart').effectiveMode).toBe('all');
  });
});
