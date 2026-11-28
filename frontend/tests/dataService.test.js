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
});
