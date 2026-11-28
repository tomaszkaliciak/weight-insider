import { describe, it, expect } from 'vitest';
import { DataService } from '../js/core/dataService.js';
import { ManualEntryService } from '../js/core/manualEntryService.js';
import { CONFIG } from '../js/config.js';

describe('DataService', () => {
    describe('calculateBodyComposition', () => {
        it('calculates lean body mass and fat mass correctly', () => {
            const data = [{ value: 100, bfPercent: 20 }];
            const result = DataService.calculateBodyComposition(data);
            expect(result[0].lbm).toBe(80);
            expect(result[0].fm).toBe(20);
        });

        it('returns nulls if weight or bfPercent is missing or invalid', () => {
            const data = [
                { value: 100, bfPercent: null },
                { value: null, bfPercent: 20 },
                { value: 100, bfPercent: 120 } // invalid bf%
            ];
            const result = DataService.calculateBodyComposition(data);
            expect(result[0].lbm).toBeNull();
            expect(result[1].lbm).toBeNull();
            expect(result[2].lbm).toBeNull();
        });
    });

    describe('calculateEMA', () => {
        it('calculates the Exponential Moving Average correctly', () => {
            // Default emaWindow is 7
            // alpha = 2 / (7 + 1) = 0.25

            const data = [
                { value: 10 },
                { value: 20 },
                { value: 30 }
            ];
            const result = DataService.calculateEMA(data);

            // i=0: EMA = 10
            // i=1: EMA = 20 * 0.25 + 10 * 0.75 = 5 + 7.5 = 12.5
            // i=2: EMA = 30 * 0.25 + 12.5 * 0.75 = 7.5 + 9.375 = 16.875
            expect(result[0].ema).toBe(10);
            expect(result[1].ema).toBe(12.5);
            expect(result[2].ema).toBe(16.875);
        });

        it('carries forward the last valid EMA if current value is null', () => {
            const data = [
                { value: 10 },
                { value: null },
            ];
            const result = DataService.calculateEMA(data);
            expect(result[0].ema).toBe(10);
            expect(result[1].ema).toBe(10);
        });
    });

    describe('mergeRawData', () => {
        it('merges macroFiber onto each day as fiber', () => {
            const result = DataService.mergeRawData({
                weights: { '2026-01-02': 80.1 },
                macroProtein: { '2026-01-02': 160 },
                macroCarbs: { '2026-01-02': 200 },
                macroFat: { '2026-01-02': 70 },
                macroFiber: { '2026-01-02': 28.5 },
            });
            expect(result).toHaveLength(1);
            expect(result[0].dateString).toBe('2026-01-02');
            expect(result[0].fiber).toBe(28.5);
            expect(result[0].protein).toBe(160);
        });

        it('includes fiber-only dates and accepts a legacy fiber key', () => {
            const result = DataService.mergeRawData({
                fiber: { '2026-03-01': 22 },
            });
            expect(result).toHaveLength(1);
            expect(result[0].fiber).toBe(22);
            expect(result[0].value).toBeNull();
        });
    });

    describe('calculateWeeklyStats', () => {
        it('computes avgNetCal from adaptiveTDEE when googleFitTDEE is absent', () => {
            const start = new Date('2026-03-02T00:00:00');
            const end = new Date('2026-03-08T00:00:00');
            const data = [
                { date: new Date('2026-03-02T00:00:00'), value: 75, calorieIntake: 2100, netBalance: null, adaptiveTDEE: 2600 },
                { date: new Date('2026-03-03T00:00:00'), value: 74.9, calorieIntake: 2200, netBalance: null, adaptiveTDEE: 2600 },
            ];
            const weeks = DataService.calculateWeeklyStats(data, start, end, 'mon');
            expect(weeks).toHaveLength(1);
            // Mean net: (-500 + -400) / 2 = -450 kcal/d
            expect(weeks[0].avgNetCal).toBeCloseTo(-450, 5);
        });
    });

    describe('ManualEntryService & DataService overrides/tags merge', () => {
        it('persists macro overrides and context tags and merges them into day objects', () => {
            const store = {};
            globalThis.localStorage = {
                getItem: (k) => (k in store ? store[k] : null),
                setItem: (k, v) => { store[k] = String(v); },
                removeItem: (k) => { delete store[k]; },
            };

            ManualEntryService.upsert('2026-11-28', {
                weight: 70.5,
                calories: 2350,
                protein: 165,
                carbs: 240,
                fat: 75,
                tags: ['High Sodium', 'Refeed'],
            });

            const mergedRaw = ManualEntryService.mergeInto({
                weights: {},
                calorieIntake: {},
                macroProtein: {},
                macroCarbs: {},
                macroFat: {},
            });
            const merged = DataService.mergeRawData(mergedRaw);
            expect(merged).toHaveLength(1);
            expect(merged[0].value).toBe(70.5);
            expect(merged[0].calorieIntake).toBe(2350);
            expect(merged[0].protein).toBe(165);
            expect(merged[0].carbs).toBe(240);
            expect(merged[0].fat).toBe(75);
            expect(merged[0].tags).toEqual(['High Sodium', 'Refeed']);
        });
    });

    describe('identifyOutliers water spike detection & regression exclusion', () => {
        it('flags acute weight jumps without surplus and tagged retention jumps as water spikes', () => {
            const d0 = { date: new Date('2026-11-01T00:00:00'), value: 74.0, sma: 74.0, stdDev: 0.4, calorieIntake: 2100, trendTDEE: 2500 };
            const d1 = { date: new Date('2026-11-02T00:00:00'), value: 74.0, sma: 74.0, stdDev: 0.4, calorieIntake: 2100, trendTDEE: 2500 };
            const d2Spike = { date: new Date('2026-11-03T00:00:00'), value: 74.9, sma: 74.0, stdDev: 0.4, calorieIntake: 2150, trendTDEE: 2500 };
            const d3Normal = { date: new Date('2026-11-04T00:00:00'), value: 74.0, sma: 74.0, stdDev: 0.4, calorieIntake: 2100, trendTDEE: 2500 };
            const d4Tagged = { date: new Date('2026-11-05T00:00:00'), value: 74.45, sma: 74.0, stdDev: 0.4, calorieIntake: 2100, trendTDEE: 2500, tags: ['High Sodium'] };

            const analyzed = DataService.identifyOutliers([d0, d1, d2Spike, d3Normal, d4Tagged]);
            expect(analyzed[2].isWaterSpike).toBe(true);
            expect(analyzed[3].isWaterSpike).toBe(false);
            expect(analyzed[4].isWaterSpike).toBe(true);
        });

        it('excludes isWaterSpike points from linear regression slope', () => {
            const start = new Date('2026-11-01T00:00:00');
            const points = [];
            const minPts = Math.max(8, CONFIG.MIN_POINTS_FOR_REGRESSION + 1);
            for (let i = 0; i < minPts; i++) {
                const date = new Date(start);
                date.setDate(start.getDate() + i);
                points.push({
                    date,
                    value: 75.0 - i * 0.1,
                    isOutlier: false,
                    isWaterSpike: false,
                });
            }
            // Inject an extreme water spike midway through the range
            const spikeDate = new Date(start);
            spikeDate.setDate(start.getDate() + 2);
            points.push({ date: spikeDate, value: 78.5, isOutlier: false, isWaterSpike: true });

            const reg = DataService.calculateLinearRegression(points, start);
            expect(reg.slope).toBeCloseTo(-0.1, 5);
        });
    });
});
