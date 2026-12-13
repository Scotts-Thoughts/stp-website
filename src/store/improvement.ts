import { computed, ref } from "vue";
import { defineStore } from "pinia";

import { useTierlist } from "./tierlist";
import { improvementCells, overallChange, IMPROVEMENT_METRICS, direction, type ImprovementRow } from "../utils/improvement";
import { orderFromPaste } from "../utils/order-paste";
import { looseNameKey } from "../utils/pokemon";

/** YYYY-MM-DD string for the day after `date` (UTC, so no DST off-by-one). */
export function nextDay(date: string): string {
    const d = new Date(`${date}T00:00:00Z`);
    if (isNaN(d.getTime())) return date;
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
}

/**
 * The Metric Improvements view: how much each Pokémon with a new run between two dates
 * improved on its previous run, per metric. Uses the tierlist's filters and saved State, and
 * always compares most recent runs (see tierlist.improvementsBetween).
 */
export const useImprovement = defineStore("improvement", () => {
    const tierlist = useTierlist();

    const active = ref(false);
    const date1 = ref("");
    const date2 = ref("");
    /** A Pokémon's own card, or null for the list of every Pokémon. */
    const focus = ref<string | null>(null);
    /**
     * Pasted order, one name per line. A name that has no new run between the dates gets a
     * "New results coming soon" row in its place.
     */
    const orderText = ref("");

    /** Starts on the viewed date and the day after it. */
    function open() {
        date1.value = tierlist.releaseDateTreshold;
        date2.value = nextDay(date1.value);
        focus.value = null;
        active.value = true;
    }

    const comparison = computed(() => date1.value && date2.value
        ? tierlist.improvementsBetween(date1.value, date2.value)
        : { pairs: [], firstRuns: [] });

    const changed = computed<ImprovementRow[]>(() => comparison.value.pairs.map(p => ({
        pkmnName: p.pkmnName,
        pending: false,
        cells: improvementCells(p.before, p.after),
        beforeDate: p.before.releasedate,
        afterDate: p.after.releasedate,
    })));

    /** Biggest real-time improvement first (rows without one last). */
    const defaultOrder = computed(() => {
        const pct = (r: ImprovementRow) => { const c = r.cells[0]; return c.missing ? -Infinity : (c.pct ?? -Infinity); };
        return [...changed.value].sort((a, b) => pct(b) - pct(a)).map(r => r.pkmnName);
    });

    const allNames = computed(() => Object.keys(tierlist.activeTierlist.entries ?? {}));
    const paste = computed(() => orderFromPaste(orderText.value, defaultOrder.value, allNames.value));

    /** The rows in drawing order: pasted names first (pending ones included), then the rest. */
    const rows = computed<ImprovementRow[]>(() => {
        const byName = new Map(changed.value.map(r => [r.pkmnName, r]));
        const out: ImprovementRow[] = [];
        const seen = new Set<string>();
        for (const line of paste.value.lines) {
            if (line.match && line.kind !== 'duplicate' && !seen.has(line.match)) {
                out.push(byName.get(line.match)!);
                seen.add(line.match);
            } else if (line.kind === 'other') {
                const name = allNames.value.find(n => looseNameKey(n) === looseNameKey(line.text));
                if (name && !seen.has(name)) {
                    out.push({ pkmnName: name, pending: true, cells: [] });
                    seen.add(name);
                }
            }
        }
        for (const name of defaultOrder.value) if (!seen.has(name)) out.push(byName.get(name)!);
        return out;
    });

    const overall = computed(() => overallChange(rows.value.filter(r => !r.pending)));

    /** Pasted lines that matched nothing in the tierlist. */
    const unknownLines = computed(() => paste.value.lines.filter(l => l.kind === 'unknown').map(l => l.text));

    /** Pokémon whose runs got worse in some metric, for the window's summary. */
    const worse = computed(() => changed.value.filter(r => r.cells.some((c, i) => direction(IMPROVEMENT_METRICS[i].kind, c) > 0)).length);

    return {
        active, date1, date2, focus, orderText,
        open, comparison, changed, rows, overall, unknownLines, worse,
    };
}, {
    persist: 'temp',
    exclude: ['active', 'focus'],
});
