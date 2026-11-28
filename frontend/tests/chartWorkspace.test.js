import { describe, it, expect, beforeEach } from 'vitest';
import { isTrendConfigValid } from '../js/core/trendConfig.js';
import { resolveThisPhase } from '../js/core/phaseHelpers.js';
import { buildStatExplanation } from '../js/ui/statsExplainer.js';
import { computeWeeklyReviewMetrics } from '../js/core/weeklyReviewMetrics.js';
import { WidgetVisibility } from '../js/ui/widgetVisibility.js';
import { WidgetCollapser } from '../js/ui/widgetCollapser.js';
import { ALL_WIDGET_IDS, DashboardPresets } from '../js/ui/dashboardPresets.js';

function createMemoryStorage() {
    const store = new Map();
    return {
        getItem: (k) => (store.has(k) ? store.get(k) : null),
        setItem: (k, v) => { store.set(String(k), String(v)); },
        removeItem: (k) => { store.delete(k); },
        clear: () => store.clear(),
        key: (i) => [...store.keys()][i] ?? null,
        get length() { return store.size; },
    };
}

describe('isTrendConfigValid', () => {
    const startDate = new Date('2026-01-01T00:00:00');

    it('is valid with only Rate 1', () => {
        expect(isTrendConfigValid({
            startDate,
            initialWeight: 80,
            weeklyIncrease1: -0.5,
            weeklyIncrease2: null,
        })).toBe(true);
    });

    it('is valid with only Rate 2', () => {
        expect(isTrendConfigValid({
            startDate,
            initialWeight: 80,
            weeklyIncrease1: null,
            weeklyIncrease2: 0.25,
        })).toBe(true);
    });

    it('is invalid without a rate', () => {
        expect(isTrendConfigValid({
            startDate,
            initialWeight: 80,
            weeklyIncrease1: null,
            weeklyIncrease2: null,
        })).toBe(false);
        expect(isTrendConfigValid({
            startDate,
            initialWeight: 80,
            weeklyIncrease1: '',
            weeklyIncrease2: '',
        })).toBe(false);
    });
});

describe('resolveThisPhase', () => {
    const phases = [
        { type: 'cut', startDate: new Date('2026-01-01'), endDate: new Date('2026-02-01') },
        { type: 'maintenance', startDate: new Date('2026-02-02'), endDate: new Date('2026-03-15') },
        { type: 'bulk', startDate: new Date('2026-03-16'), endDate: new Date('2026-05-01') },
    ];

    it('returns the phase containing the as-of date', () => {
        expect(resolveThisPhase(phases, new Date('2026-02-10')).type).toBe('maintenance');
    });

    it('falls back to the last phase when the date is outside all bands', () => {
        expect(resolveThisPhase(phases, new Date('2026-06-01')).type).toBe('bulk');
    });

    it('returns null when there are no phases', () => {
        expect(resolveThisPhase([], new Date('2026-02-10'))).toBeNull();
        expect(resolveThisPhase(null)).toBeNull();
    });
});

describe('buildStatExplanation', () => {
    const ctx = {
        displayStats: { baselineTDEESource: 'Adaptive' },
        settings: { smaWindow: 7 },
        analysisRange: { start: new Date('2026-01-01'), end: new Date('2026-01-31') },
        outlierCount: 2,
        staleDays: 1,
        rangeDays: 31,
    };

    it('includes SMA window copy', () => {
        const exp = buildStatExplanation('sma', ctx);
        expect(exp.title).toBe('SMA');
        expect(exp.body).toMatch(/7-day mean/i);
        expect(exp.rows.some((r) => r.label === 'Outliers in range' && r.value === '2')).toBe(true);
    });

    it('includes TDEE source', () => {
        const exp = buildStatExplanation('tdee', ctx);
        expect(exp.body).toMatch(/Adaptive/);
        expect(exp.rows.some((r) => r.label === 'Source' && r.value === 'Adaptive')).toBe(true);
    });

    it('includes rate smoothing copy', () => {
        const exp = buildStatExplanation('rate', ctx);
        expect(exp.body).toMatch(/Smoothed weekly SMA slope/i);
    });
});

describe('computeWeeklyReviewMetrics', () => {
    const weekData = [
        { calorieIntake: 1800, adaptiveTDEE: 2300, protein: 160, sma: 80.4 },
        { calorieIntake: 1900, adaptiveTDEE: 2300, protein: 155, sma: 80.3 },
        { calorieIntake: 2000, adaptiveTDEE: 2300, protein: 150, sma: 80.2 },
        { calorieIntake: 1850, adaptiveTDEE: 2300, protein: 162, sma: 80.1 },
        { calorieIntake: 1950, adaptiveTDEE: 2300, protein: 158, sma: 80.0 },
        { calorieIntake: 2100, adaptiveTDEE: 2300, protein: 100, sma: 79.9 },
        { calorieIntake: 1800, adaptiveTDEE: 2300, protein: 161, sma: 79.8 },
    ];

    it('counts process days against TDEE when cutting', () => {
        const metrics = computeWeeklyReviewMetrics({
            weekData,
            isCutting: true,
            calorieTarget: null,
            proteinTarget: 150,
            weeklyRate: -0.4,
        });
        expect(metrics.loggingCount).toBe(7);
        expect(metrics.calorieTargetDays).toBe(7);
        expect(metrics.proteinDays).toBe(6);
        expect(metrics.smaChange).toBeCloseTo(-0.6, 5);
        expect(metrics.expectedWeightChange).toBeCloseTo(-2700 / 7700, 4);
        expect(metrics.estimatedWaterOffset).toBeCloseTo(-0.6 - (-2700 / 7700), 4);
        expect(metrics.energyBalanceDays).toBe(7);
        expect(metrics.verdict).toMatch(/Process hit/);
    });
});

describe('WidgetVisibility vs presets', () => {
    beforeEach(() => {
        globalThis.localStorage = createMemoryStorage();
        globalThis.document = {
            querySelectorAll: () => [],
        };
        WidgetVisibility.showAll();
        WidgetVisibility.setPresetHidden([]);
        WidgetVisibility.setDataHidden([]);
    });

    it('persists hidden ids and does not drop them on apply', () => {
        WidgetVisibility.hide('weekend-analysis-card');
        expect(WidgetVisibility.isHidden('weekend-analysis-card')).toBe(true);
        expect(JSON.parse(localStorage.getItem(WidgetVisibility.STORAGE_KEY))).toContain('weekend-analysis-card');
        WidgetVisibility.apply();
        expect(WidgetVisibility.getHiddenSet().has('weekend-analysis-card')).toBe(true);
    });

    it('unions user hidden with preset hidden without persisting preset ids', () => {
        WidgetVisibility.hide('weekend-analysis-card');
        WidgetVisibility.setPresetHidden(['chart-section']);
        expect(WidgetVisibility.isHidden('weekend-analysis-card')).toBe(true);
        expect(WidgetVisibility.isEffectivelyHidden('chart-section')).toBe(true);
        expect(JSON.parse(localStorage.getItem(WidgetVisibility.STORAGE_KEY))).not.toContain('chart-section');
        WidgetVisibility.setPresetHidden([]);
        expect(WidgetVisibility.isHidden('weekend-analysis-card')).toBe(true);
        expect(WidgetVisibility.isEffectivelyHidden('chart-section')).toBe(false);
    });
});

describe('dashboard presets inventory', () => {
    it('reflects the streamlined telemetry widget catalog', () => {
        expect(ALL_WIDGET_IDS).not.toContain('analysis-settings-widget');
        expect(ALL_WIDGET_IDS).not.toContain('manual-trendlines-card');
        expect(ALL_WIDGET_IDS).not.toContain('manual-entry-widget');
        expect(ALL_WIDGET_IDS).not.toContain('hero-weight-widget');
        expect(ALL_WIDGET_IDS).not.toContain('executive-hub-card');
        expect(ALL_WIDGET_IDS).not.toContain('key-stats-widget');
        expect(ALL_WIDGET_IDS).not.toContain('goal-simulator-card');
        expect(ALL_WIDGET_IDS).not.toContain('refeed-history-card');
        expect(ALL_WIDGET_IDS).not.toContain('insight-summary-card');
        expect(ALL_WIDGET_IDS).toContain('chart-section');
        expect(ALL_WIDGET_IDS).toContain('goal-widget');
        expect(ALL_WIDGET_IDS).toContain('weekly-review-card');
        expect(ALL_WIDGET_IDS).toContain('energy-balance-card');
        expect(ALL_WIDGET_IDS).toContain('metabolic-adaptation-card');
    });

    it('restores saved preset and switches presets without failing expandAll', () => {
        globalThis.localStorage = createMemoryStorage();
        globalThis.document = {
            getElementById: () => null,
            querySelectorAll: () => [],
        };
        localStorage.setItem('weightInsiderDashboardPresetV1', 'morning-checkin');

        expect(() => DashboardPresets.init()).not.toThrow();
        expect(WidgetVisibility.isEffectivelyHidden('energy-balance-card')).toBe(true);
        expect(WidgetVisibility.isEffectivelyHidden('goal-widget')).toBe(false);

        expect(() => DashboardPresets.applyPreset('nutrition-focus')).not.toThrow();
        expect(WidgetVisibility.isEffectivelyHidden('energy-balance-card')).toBe(false);

        expect(() => WidgetCollapser.expandAll()).not.toThrow();
    });
});
