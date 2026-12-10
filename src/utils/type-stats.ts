/**
 * Type breakdown of a tierlist: for every type, how its Pokémon did on one metric
 * (count, average, median, best, worst, spread), and rankings of the types by any of those.
 *
 * Pure: the caller supplies the runs (one value per Pokémon) and a type lookup, so the same
 * code serves the Type Rankings window, its graphic and the CSV export. Lower is better for
 * every metric, the same as the tierlist's own ordering (time, level, resets, blackouts).
 */

export type TypeStatKey = 'average' | 'median' | 'best' | 'worst';

export const TYPE_STATS: Record<TypeStatKey, { title: string, short: string }> = {
    average: { title: 'Average', short: 'Avg' },
    median: { title: 'Median', short: 'Median' },
    best: { title: 'Best', short: 'Best' },
    worst: { title: 'Worst', short: 'Worst' },
};

/** 'both': a dual-type Pokémon counts once for each of its types. 'primary': only its first type. */
export type DualTypeMode = 'both' | 'primary';

export type TypedRun = { pkmnName: string, value: number };

export type TypeSummary = {
    type: string
    n: number
    /** Every member, fastest (lowest) first. */
    members: TypedRun[]
    average: number
    median: number
    best: number
    worst: number
    /** Pokémon holding the best / worst value (several on a tie). */
    bestNames: string[]
    worstNames: string[]
    /** Population standard deviation; 0 for a single Pokémon. */
    spread: number
};

export type TypeBreakdown = {
    types: TypeSummary[]
    /** Every run with a known type, as one group (the "All Pokémon" line). */
    overall: TypeSummary | null
    /** Pokémon left out because the game data has no types for them. */
    untyped: string[]
};

export type TypeRanking = { rank: number, value: number, summary: TypeSummary, names: string[] };

export function median(values: number[]): number {
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function summarize(type: string, runs: TypedRun[]): TypeSummary {
    const members = [...runs].sort((a, b) => a.value - b.value || a.pkmnName.localeCompare(b.pkmnName));
    const values = members.map(m => m.value);
    const n = values.length;
    const average = values.reduce((a, b) => a + b, 0) / n;
    const best = values[0];
    const worst = values[n - 1];
    const spread = Math.sqrt(values.reduce((a, v) => a + (v - average) ** 2, 0) / n);
    return {
        type, n, members, average, median: median(values), best, worst, spread,
        bestNames: members.filter(m => m.value === best).map(m => m.pkmnName),
        worstNames: members.filter(m => m.value === worst).map(m => m.pkmnName),
    };
}

/**
 * Groups the runs by type. `typesOf` returns a Pokémon's types (first type first; a mono type
 * as one entry or the same type twice), or null when unknown. Types come back in `typeOrder`
 * order; types with no runs are left out.
 */
export function computeTypeBreakdown(
    runs: TypedRun[],
    typesOf: (pkmnName: string) => string[] | null,
    typeOrder: readonly string[],
    mode: DualTypeMode = 'both',
): TypeBreakdown {
    const byType = new Map<string, TypedRun[]>();
    const typed: TypedRun[] = [];
    const untyped: string[] = [];
    for (const run of runs) {
        const types = typesOf(run.pkmnName);
        if (!types || types.length === 0) { untyped.push(run.pkmnName); continue; }
        typed.push(run);
        const unique = [...new Set(types.filter(Boolean))];
        for (const type of mode === 'primary' ? unique.slice(0, 1) : unique) {
            if (!byType.has(type)) byType.set(type, []);
            byType.get(type)!.push(run);
        }
    }
    const order = [...typeOrder, ...[...byType.keys()].filter(t => !typeOrder.includes(t)).sort()];
    return {
        types: order.filter(t => byType.has(t)).map(t => summarize(t, byType.get(t)!)),
        overall: typed.length ? summarize('All', typed) : null,
        untyped,
    };
}

/**
 * Ranks the types by one statistic, best (lowest) first. Equal values share a rank and the
 * next rank is skipped (1, 1, 3), which happens when one dual-type Pokémon is the best or
 * worst of both its types.
 */
export function rankTypes(breakdown: TypeBreakdown, stat: TypeStatKey): TypeRanking[] {
    const rows = breakdown.types.map(summary => ({
        summary,
        value: summary[stat],
        names: stat === 'best' ? summary.bestNames : stat === 'worst' ? summary.worstNames : [],
    }));
    rows.sort((a, b) => a.value - b.value || b.summary.n - a.summary.n || a.summary.type.localeCompare(b.summary.type));
    let rank = 0;
    return rows.map((row, i) => {
        if (i === 0 || row.value !== rows[i - 1].value) rank = i + 1;
        return { rank, ...row };
    });
}
