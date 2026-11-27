import { describe, it, expect, beforeEach } from 'vitest';
import { SettingsService } from '../js/core/settingsService.js';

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

describe('SettingsService backup round-trip', () => {
    beforeEach(() => {
        globalThis.localStorage = createMemoryStorage();
        localStorage.setItem('weightInsiderSettingsV1', '{"weightUnit":"lb"}');
        localStorage.setItem('weightInsightsGoalV3', '{"weight":80}');
        localStorage.setItem('unrelated', 'ignore-me');
    });

    it('exportAll wraps keys under entries, not at the top level', () => {
        const dump = SettingsService.exportAll();
        expect(dump.entries).toBeTypeOf('object');
        expect(Object.keys(dump.entries)).toHaveLength(2);
        expect(dump.entries.weightInsiderSettingsV1).toBe('{"weightUnit":"lb"}');
        expect(dump.unrelated).toBeUndefined();
    });

    it('imports the official { exportedAt, entries } backup shape', () => {
        localStorage.clear();
        const dump = {
            exportedAt: '2026-08-15T00:00:00.000Z',
            entries: {
                weightInsiderSettingsV1: '{"weightUnit":"kg"}',
                weightInsightsGoalV3: '{"weight":75}',
            },
        };
        SettingsService.importAll(dump);
        expect(localStorage.getItem('weightInsiderSettingsV1')).toBe('{"weightUnit":"kg"}');
        expect(localStorage.getItem('weightInsightsGoalV3')).toBe('{"weight":75}');
    });

    it('round-trips exportAll into importAll', () => {
        const dump = SettingsService.exportAll();
        localStorage.clear();
        SettingsService.importAll(dump);
        expect(localStorage.getItem('weightInsiderSettingsV1')).toBe('{"weightUnit":"lb"}');
        expect(localStorage.getItem('weightInsightsGoalV3')).toBe('{"weight":80}');
    });

    it('still accepts a flat localStorage-key dump', () => {
        localStorage.clear();
        SettingsService.importAll({
            weightInsiderSettingsV1: '{"smaWindow":14}',
        });
        expect(localStorage.getItem('weightInsiderSettingsV1')).toBe('{"smaWindow":14}');
    });

    it('rejects dumps with no app keys', () => {
        expect(() => SettingsService.importAll({ exportedAt: 'now', entries: {} }))
            .toThrow(/No Weight Insider/);
        expect(() => SettingsService.importAll({ foo: 'bar' }))
            .toThrow(/No Weight Insider/);
    });
});
