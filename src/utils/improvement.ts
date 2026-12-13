/**
 * How much a Pokémon's results changed from one run to the next (the Metric Improvements
 * graphic). Lower is better for every metric, so a negative delta is an improvement.
 */

import type { Metrics } from '../store/tierlist';

export type ImprovementMetric = 'realtime' | 'gametime' | 'resets' | 'blackouts' | 'level';

export const IMPROVEMENT_METRICS: { key: ImprovementMetric, title: string, kind: 'time' | 'count' | 'level' }[] = [
    { key: 'realtime', title: 'Real Time', kind: 'time' },
    { key: 'gametime', title: 'Game Time', kind: 'time' },
    { key: 'resets', title: 'Resets', kind: 'count' },
    { key: 'blackouts', title: 'Blackouts', kind: 'count' },
    { key: 'level', title: 'Level', kind: 'level' },
];

export type ImprovementCell =
    | { missing: true }
    | {
        missing: false
        before: number
        after: number
        /** after - before (negative = better). */
        delta: number
        /** Improvement as a share of the old value, in % (positive = better); null from a zero start. */
        pct: number | null
    };

export type ImprovementRow = {
    pkmnName: string
    /** No new run yet: drawn as "New results coming soon". */
    pending: boolean
    cells: ImprovementCell[]
    /** Release dates (ms) of the old and the new run. */
    beforeDate?: number
    afterDate?: number
};

function read(attempt: Metrics, key: ImprovementMetric): number | undefined {
    const v = attempt[key];
    return typeof v === 'number' && v >= 0 && Number.isFinite(v) ? v : undefined;
}

/**
 * One cell per metric. An empty resets or blackouts field in the new run counts as 0 (Scott,
 * 2026-12-13: re-runs leave them empty when there were none). An empty field in the old run
 * stays missing: early runs didn't record blackouts.
 */
export function improvementCells(before: Metrics, after: Metrics): ImprovementCell[] {
    return IMPROVEMENT_METRICS.map(({ key, kind }) => {
        const b = read(before, key);
        let a = read(after, key);
        if (a === undefined && kind === 'count') a = 0;
        if (b === undefined || a === undefined) return { missing: true };
        return { missing: false, before: b, after: a, delta: a - b, pct: b > 0 ? (b - a) / b * 100 : null };
    });
}

/**
 * The change in each metric's total over the rows that have it, in % (positive = better), so a
 * 0 -> 3 or a 1 -> 2 doesn't swamp the figure the way an average of percentages would.
 */
export function overallChange(rows: ImprovementRow[]): (number | null)[] {
    return IMPROVEMENT_METRICS.map((_, i) => {
        let before = 0, after = 0;
        for (const row of rows) {
            const c = row.cells[i];
            if (!c || c.missing) continue;
            before += c.before;
            after += c.after;
        }
        return before > 0 ? (before - after) / before * 100 : null;
    });
}

const MINUS = '−';

function hm(ms: number): string {
    const sec = Math.round(Math.abs(ms) / 1000);
    const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    if (h) return `${h}h ${String(m).padStart(2, '0')}m`;
    return s ? `${m}m ${String(s).padStart(2, '0')}s` : `${m}m`;
}

/** The change as drawn on the graphic: "−1h 21m", "−14", "+3 Lv", "same". */
export function formatDelta(kind: 'time' | 'count' | 'level', delta: number): string {
    if (kind === 'time' ? Math.round(delta / 1000) === 0 : delta === 0) return 'same';
    const sign = delta < 0 ? MINUS : '+';
    if (kind === 'time') return sign + hm(delta);
    return sign + Math.abs(delta) + (kind === 'level' ? ' Lv' : '');
}

function clock(ms: number, seconds: boolean): string {
    const sec = Math.round(ms / 1000);
    const h = Math.floor(sec / 3600), m = Math.floor(sec % 3600 / 60), s = sec % 60;
    return seconds ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${h}:${String(m).padStart(2, '0')}`;
}

/** One value as drawn: "2:16:09" (real time), "8:38" (game time), "Lv 88", "11". */
export function formatValue(key: ImprovementMetric, value: number): string {
    if (key === 'realtime') return clock(value, true);
    if (key === 'gametime') return clock(value, false);
    if (key === 'level') return `Lv ${value}`;
    return String(value);
}

/** "29%", or "" when there's no percentage (no change, or from a zero start). */
export function formatPct(cell: ImprovementCell): string {
    if (cell.missing || cell.pct === null || cell.delta === 0) return '';
    return `${Math.abs(cell.pct).toFixed(0)}%`;
}

/** "−30%", "+21%", "±0%". */
export function formatOverall(pct: number | null): string {
    if (pct === null) return '';
    if (Math.round(pct) === 0) return '±0%';
    return (pct > 0 ? MINUS : '+') + Math.abs(pct).toFixed(0) + '%';
}

/** -1 better, 1 worse, 0 the same (times compared to the second, as drawn). */
export function direction(kind: 'time' | 'count' | 'level', cell: ImprovementCell): -1 | 0 | 1 {
    if (cell.missing) return 0;
    const d = kind === 'time' ? Math.round(cell.delta / 1000) : cell.delta;
    return d < 0 ? -1 : d > 0 ? 1 : 0;
}
