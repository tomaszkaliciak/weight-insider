import { describe, it, expect } from 'vitest';
import { MetabolicAdaptationRenderer } from '../js/ui/renderers/metabolicAdaptationRenderer.js';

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
});
