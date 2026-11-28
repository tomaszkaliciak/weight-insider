import { describe, it, expect, beforeEach } from 'vitest';
import { buildFilmstripCaption } from '../js/core/filmstripCaption.js';
import { lastWeighInDate, staleWeighInStatus } from '../js/core/staleWeighIn.js';
import { emptyWidgetIds, NEVER_AUTO_HIDE } from '../js/core/widgetEmptiness.js';
import { computePhaseGoalProgress } from '../js/core/phaseGoalProgress.js';
import { chartModeForPreset } from '../js/ui/chartMode.js';
import { WidgetVisibility } from '../js/ui/widgetVisibility.js';

function d(iso) {
    return new Date(`${iso}T00:00:00`);
}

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

function fmt(date) {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
}

describe('buildFilmstripCaption', () => {
    it('compares intake vs TDEE', () => {
        const caption = buildFilmstripCaption({
            day: { date: d('2026-01-15'), calorieIntake: 1800, adaptiveTDEE: 2100 },
            formatDate: fmt,
        });
        expect(caption).toBe('2026-01-15 · intake -300 vs TDEE');
    });

    it('reports SMA down vs previous day', () => {
        const caption = buildFilmstripCaption({
            day: { date: d('2026-01-16'), sma: 79.8 },
            prev: { sma: 80.0 },
            formatDate: fmt,
        });
        expect(caption).toContain('SMA down');
    });

    it('flags outliers', () => {
        const caption = buildFilmstripCaption({
            day: { date: d('2026-01-16'), isOutlier: true, sma: 80.1 },
            prev: { sma: 80.0 },
            formatDate: fmt,
        });
        expect(caption).toContain('outlier');
    });

    it('labels a skeleton day as not logged', () => {
        const caption = buildFilmstripCaption({
            day: { date: d('2026-01-21'), _skeleton: true },
            formatDate: fmt,
        });
        expect(caption).toBe('2026-01-21 · Not logged yet');
    });
});

describe('staleWeighInStatus', () => {
    const now = d('2026-01-21');

    it('hides when today has a weigh-in', () => {
        expect(staleWeighInStatus(d('2026-01-21'), now)).toEqual({
            stale: false,
            days: 0,
            label: null,
        });
    });

    it('labels last weigh-in N days ago', () => {
        expect(staleWeighInStatus(d('2026-01-18'), now)).toEqual({
            stale: true,
            days: 3,
            label: 'Last weigh-in 3d ago · Log today',
        });
    });

    it('labels no weigh-in yet', () => {
        expect(staleWeighInStatus(null, now)).toEqual({
            stale: true,
            days: null,
            label: 'No weigh-in yet · Log today',
        });
    });

    it('picks the latest processed weigh-in', () => {
        expect(lastWeighInDate([
            { date: d('2026-01-10'), value: 80 },
            { date: d('2026-01-18'), value: 79.4 },
            { date: d('2026-01-12'), value: null },
        ]).getTime()).toBe(d('2026-01-18').getTime());
    });
});

describe('emptyWidgetIds', () => {
    it('never auto-hides cockpit, chart, goal, weekly-review, recent-log, or data-health', () => {
        const ids = emptyWidgetIds({ processedData: [], filteredData: [], displayStats: {} });
        for (const id of NEVER_AUTO_HIDE) {
            expect(ids).not.toContain(id);
        }
        expect(ids).not.toContain('today-glance-card');
        expect(ids).not.toContain('chart-section');
        expect(ids).not.toContain('goal-widget');
        expect(ids).not.toContain('weekly-review-card');
        expect(ids).not.toContain('recent-log-card');
        expect(ids).not.toContain('data-health-card');
    });

    it('hides nutrition-audit when logged calorie days are under 7', () => {
        const days = Array.from({ length: 10 }, (_, i) => ({
            date: d(`2026-01-${String(i + 1).padStart(2, '0')}`),
            value: 80,
            calorieIntake: i < 3 ? 2000 : null,
        }));
        const ids = emptyWidgetIds({ processedData: days, filteredData: days, displayStats: { currentWeight: 80 } });
        expect(ids).toContain('nutrition-audit-card');
    });
});

describe('WidgetVisibility dataHidden', () => {
    beforeEach(() => {
        globalThis.localStorage = createMemoryStorage();
        globalThis.document = { querySelectorAll: () => [] };
        WidgetVisibility.showAll();
        WidgetVisibility.setPresetHidden([]);
        WidgetVisibility.setDataHidden([]);
    });

    it('does not persist data-hidden ids', () => {
        WidgetVisibility.setDataHidden(['nutrition-audit-card']);
        expect(WidgetVisibility.isEffectivelyHidden('nutrition-audit-card')).toBe(true);
        expect(JSON.parse(localStorage.getItem(WidgetVisibility.STORAGE_KEY) || '[]')).not.toContain('nutrition-audit-card');
    });
});

describe('computePhaseGoalProgress', () => {
    it('compares actual SMA change to planned rate', () => {
        const phase = {
            type: 'cut',
            startDate: d('2026-01-01'),
            endDate: d('2026-02-19'),
        };
        const processed = [
            { date: d('2026-01-01'), sma: 80, value: 80.2 },
            { date: d('2026-02-19'), sma: 76.9, value: 76.8 },
        ];
        const result = computePhaseGoalProgress({
            phase,
            processed,
            goal: { targetRate: -0.5 },
        });
        expect(result.actual).toBeCloseTo(-3.1, 5);
        expect(result.weeks).toBeCloseTo(7, 5);
        expect(result.plan).toBeCloseTo(-3.5, 5);
        expect(result.copy).toBe('This cut: −3.1 kg in 7.0 weeks, plan was −3.5');
    });
});

describe('preset chart mode', () => {
    it('maps morning check-in to weight', () => {
        expect(chartModeForPreset('morning-checkin')).toBe('weight');
        expect(chartModeForPreset('nutrition-focus')).toBe('calories');
        expect(chartModeForPreset('deep-dive')).toBeNull();
    });
});
