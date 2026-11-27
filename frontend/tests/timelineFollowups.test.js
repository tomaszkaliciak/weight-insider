import { describe, it, expect } from 'vitest';
import { neighborDay, skeletonDay, startOfDay } from '../js/core/timelineNav.js';
import { hasTdeeDisagreement, tdeeDisagreementKcal } from '../js/core/tdeeDisagreement.js';
import { adherenceKind } from '../js/core/adherenceTick.js';
import { formatDateShortWith, formatDateLongWith, parseFlexibleDate } from '../js/core/dateDisplay.js';
import { startOfWeek } from '../js/core/weekBounds.js';

function day(iso, extra = {}) {
    const date = new Date(`${iso}T00:00:00`);
    return { date, ...extra };
}

describe('timelineNav', () => {
    const days = [day('2026-01-01'), day('2026-01-02'), day('2026-01-03')];

    it('does not wrap at the first or last day', () => {
        expect(neighborDay(days, days[0].date, -1)).toBeNull();
        expect(neighborDay(days, days[2].date, 1)).toBeNull();
        expect(neighborDay(days, days[1].date, -1).date.getDate()).toBe(1);
        expect(neighborDay(days, days[1].date, 1).date.getDate()).toBe(3);
    });

    it('opens a skeleton for a date with no processed row', () => {
        const sk = skeletonDay(new Date('2026-08-21T15:00:00'));
        expect(sk._skeleton).toBe(true);
        expect(sk.value).toBeNull();
        expect(sk.calorieIntake).toBeNull();
        expect(startOfDay(sk.date).getHours()).toBe(0);
    });

    it('steps backward from a missing date onto the last processed day', () => {
        const next = neighborDay(days, new Date('2026-01-10T00:00:00'), -1);
        expect(next.date.getDate()).toBe(3);
    });
});

describe('tdeeDisagreement', () => {
    it('is false when either series is missing', () => {
        expect(hasTdeeDisagreement({ adaptiveTDEE: 2400 })).toBe(false);
        expect(hasTdeeDisagreement({ googleFitTDEE: 2400 })).toBe(false);
    });

    it('uses the larger of 300 kcal and 15% of adaptive', () => {
        expect(hasTdeeDisagreement({ adaptiveTDEE: 2000, googleFitTDEE: 2299 })).toBe(false);
        expect(hasTdeeDisagreement({ adaptiveTDEE: 2000, googleFitTDEE: 2300 })).toBe(true);
        expect(hasTdeeDisagreement({ adaptiveTDEE: 3000, googleFitTDEE: 3449 })).toBe(false);
        expect(hasTdeeDisagreement({ adaptiveTDEE: 3000, googleFitTDEE: 3450 })).toBe(true);
        expect(tdeeDisagreementKcal({ adaptiveTDEE: 2000, googleFitTDEE: 2400 })).toBe(400);
    });
});

describe('adherenceKind', () => {
    it('classifies missing, logged, high, and outlier', () => {
        expect(adherenceKind({})).toBe('missing');
        expect(adherenceKind({ calorieIntake: 2000, adaptiveTDEE: 2200 })).toBe('logged');
        expect(adherenceKind({ calorieIntake: 2600, adaptiveTDEE: 2200 })).toBe('high');
        expect(adherenceKind({ calorieIntake: 2600, adaptiveTDEE: 2200, isOutlier: true })).toBe('outlier');
    });
});

describe('dateDisplay', () => {
    const d = new Date(2026, 0, 5);

    it('formats short dates for dmy, mdy, and iso', () => {
        expect(formatDateShortWith(d, 'dmy')).toMatch(/05 Jan '26/);
        expect(formatDateShortWith(d, 'mdy')).toMatch(/Jan 05 '26/);
        expect(formatDateShortWith(d, 'iso')).toBe('2026-01-05');
    });

    it('formats long dates for dmy, mdy, and iso', () => {
        expect(formatDateLongWith(d, 'iso')).toMatch(/2026-01-05/);
        expect(formatDateLongWith(d, 'mdy')).toMatch(/Jan 05 2026/);
    });

    it('parses ISO, DMY, and MDY', () => {
        expect(parseFlexibleDate('2026-01-05', 'dmy').getDate()).toBe(5);
        expect(parseFlexibleDate('05-01-2026', 'dmy').getMonth()).toBe(0);
        expect(parseFlexibleDate('01-05-2026', 'mdy').getDate()).toBe(5);
    });
});

describe('startOfWeek', () => {
    it('floors to Monday or Sunday', () => {
        const wed = new Date(2026, 0, 7); // Wednesday
        const mon = startOfWeek(wed, 'mon');
        const sun = startOfWeek(wed, 'sun');
        expect(mon.getDay()).toBe(1);
        expect(sun.getDay()).toBe(0);
        expect(mon.getDate()).toBe(5);
        expect(sun.getDate()).toBe(4);
    });
});
