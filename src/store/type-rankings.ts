import { computed, ref } from "vue";
import { defineStore } from "pinia";

import { useTierlist, METRIC, METRIC_TIME_KEYS, type MetricKeys, type Metrics } from "./tierlist";
import { getPokemonData, hasPokedexData } from "../utils/pokemon/pokedex";
import { types as TYPE_ORDER } from "../utils/pokemon/types";
import { computeTypeBreakdown, rankTypes, type DualTypeMode, type TypeStatKey, type TypedRun } from "../utils/type-stats";

export type TypeRankingsLayout = "wide" | "tall";

/** Pixel size of the exported PNG for each layout. */
export const TYPE_RANKINGS_SIZE: Record<TypeRankingsLayout, { width: number, height: number }> = {
    wide: { width: 1920, height: 1080 },
    tall: { width: 640, height: 1080 },
};

/** Metrics a type ranking can be built on, in menu order. */
export const TYPE_RANKING_METRICS: MetricKeys[] = [
    "realtime", "gametime", "level", "resets", "blackouts", "faults",
    "realtime_0", "gametime_0", "level_0", "resets_0", "blackouts_0", "faults_0",
];

/** Formats a metric value for the ranking graphic and table (averages can be fractional). */
export function formatTypeStat(metric: MetricKeys, value: number, stat: TypeStatKey): string {
    if ((METRIC_TIME_KEYS as readonly string[]).includes(metric)) {
        return METRIC[metric].formatLabel!(Math.round(value));
    }
    const text = Number.isInteger(value) || stat === "best" || stat === "worst" ? value.toString() : value.toFixed(1);
    return metric.startsWith("level") ? "Lv " + text : text;
}

export function isTimeMetric(metric: MetricKeys): boolean {
    return (METRIC_TIME_KEYS as readonly string[]).includes(metric);
}

/** 1,000 hours in milliseconds: no real run's time comes close. */
const MAX_PLAUSIBLE_TIME = 1000 * 3600 * 1000;

/**
 * The Type Rankings view: which metric and statistic to rank types by, built from exactly the
 * Pokémon the tierlist currently shows (category, display date, filters, saved State). Only
 * finished runs count; unfinished runs sit in the "can't finish" tier and have no result.
 */
export const useTypeRankings = defineStore("type-rankings", () => {
    const tierlist = useTierlist();

    const active = ref(false);
    const metric = ref<MetricKeys>("realtime");
    const stat = ref<TypeStatKey>("median");
    const dualMode = ref<DualTypeMode>("both");
    /** Types with fewer Pokémon than this are left off the ranking. */
    const minCount = ref(1);
    const showPokemon = ref(true);
    /** "wide": the 1920x1080 card; "tall": one 640x1080 column, three of which fill a 1080p screen. */
    const layout = ref<TypeRankingsLayout>("wide");

    const game = computed(() => tierlist.activeTierlist.game);
    const hasTypes = computed(() => hasPokedexData(game.value));

    function value(attempt: Metrics, key: MetricKeys): number | undefined {
        let v = attempt[key] as number | (() => number) | undefined;
        if (typeof v === "function") v = v();
        return v !== undefined && v >= 0 && Number.isFinite(v) ? v : undefined;
    }

    /**
     * Finished runs of the current view, as one value per Pokémon for a metric. A time over
     * 1,000 hours can't be a real result (a date typed into the field ends up as a Unix
     * timestamp), so it is left out and reported by `invalidRuns`.
     */
    function scanRuns(key: MetricKeys) {
        const runs: TypedRun[] = [];
        const invalid: string[] = [];
        for (const { pkmnName, attempt } of tierlist.activeFilteredAttempts) {
            if (!attempt.finished) continue;
            const v = value(attempt, key);
            if (v === undefined) continue;
            if (isTimeMetric(key) && v > MAX_PLAUSIBLE_TIME) invalid.push(pkmnName);
            else runs.push({ pkmnName, value: v });
        }
        return { runs, invalid };
    }

    function runsFor(key: MetricKeys): TypedRun[] {
        return scanRuns(key).runs;
    }

    /** Pokémon whose value for the chosen metric is impossible (see scanRuns). */
    const invalidRuns = computed(() => scanRuns(metric.value).invalid);

    /** Metrics that have at least one result in the current view. */
    const availableMetrics = computed(() => TYPE_RANKING_METRICS.filter(key => runsFor(key).length > 0));

    function typesOf(pkmnName: string): string[] | null {
        const data = getPokemonData(game.value, pkmnName);
        if (!data) return null;
        return [data.type_1, data.type_2].filter(Boolean);
    }

    function breakdownFor(key: MetricKeys) {
        return computeTypeBreakdown(runsFor(key), typesOf, TYPE_ORDER, dualMode.value);
    }

    const breakdown = computed(() => breakdownFor(metric.value));

    const ranking = computed(() => {
        const b = breakdown.value;
        return rankTypes({ ...b, types: b.types.filter(t => t.n >= minCount.value) }, stat.value);
    });

    /** Unfinished runs in the current view (left out of every statistic). */
    const unfinished = computed(() => tierlist.activeFilteredAttempts.filter(a => !a.attempt.finished).map(a => a.pkmnName));

    const categoryLabel = computed(() => ({
        first: "First attempts",
        best: "Best attempts",
        recent: "Most recent attempts",
    })[tierlist.activeCategory]);

    return {
        active, metric, stat, dualMode, minCount, showPokemon, layout,
        game, hasTypes, availableMetrics, breakdown, ranking, unfinished, invalidRuns, categoryLabel,
        breakdownFor, runsFor,
    };
}, {
    persist: 'temp',
    exclude: ['active'],
});
