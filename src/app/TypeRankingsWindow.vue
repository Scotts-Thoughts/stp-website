<script setup lang="ts">
import { computed } from 'vue'
import { METRIC, useTierlist } from '../store';
import { useTypeRankings, formatTypeStat } from '../store/type-rankings';
import { TYPE_STATS, type TypeStatKey } from '../utils/type-stats';

defineProps<{
    visible: boolean
    exporting: boolean
}>();

defineEmits<{
    close: []
    exportPng: []
    exportAll: []
    exportCsv: []
}>();

const tierlist = useTierlist();
const rankings = useTypeRankings();

const statKeys = Object.keys(TYPE_STATS) as TypeStatKey[];

const summaryLine = computed(() => {
    const b = rankings.breakdown;
    const parts = [`${b.overall?.n ?? 0} Pokémon`, rankings.categoryLabel];
    if (rankings.unfinished.length) parts.push(`${rankings.unfinished.length} unfinished left out`);
    if (b.untyped.length) parts.push(`no type data: ${b.untyped.join(', ')}`);
    if (rankings.invalidRuns.length) parts.push(`impossible ${METRIC[rankings.metric].title.toLowerCase()} left out: ${rankings.invalidRuns.join(', ')}`);
    return parts.join(' · ');
});
</script>

<template>
    <!-- A fixed panel at the right edge; ViewingTierlist scales the graphic into the space left of it. -->
    <aside v-if="visible" class="type-rankings-panel">
        <div class="panel-title">
            <span>Type Rankings</span>
            <button class="close" title="Close (Esc)" @click="$emit('close')">×</button>
        </div>
        <div class="panel-body">
        <div v-if="!rankings.hasTypes" class="warning">
            No type data for {{ tierlist.activeTierlist.game || 'this game' }}, so types can't be ranked.
        </div>
        <table v-else>
            <tbody>
                <tr>
                    <td><label for="tr-metric">Metric</label></td>
                    <td>
                        <select id="tr-metric" v-model="rankings.metric">
                            <option v-for="key in rankings.availableMetrics" :key="key" :value="key">{{ METRIC[key].title }}</option>
                        </select>
                    </td>
                </tr>
                <tr>
                    <td><label>Rank by</label></td>
                    <td class="stat-buttons">
                        <button
                            v-for="key in statKeys" :key="key"
                            :class="{ selected: rankings.stat === key }"
                            @click="rankings.stat = key"
                        >{{ TYPE_STATS[key].title }}</button>
                    </td>
                </tr>
                <tr>
                    <td><label for="tr-dual">Dual types</label></td>
                    <td>
                        <select id="tr-dual" v-model="rankings.dualMode">
                            <option value="both">Count in both types</option>
                            <option value="primary">First type only</option>
                        </select>
                    </td>
                </tr>
                <tr>
                    <td><label for="tr-min">Min. Pokémon</label></td>
                    <td><input id="tr-min" type="number" min="1" max="20" v-model.number="rankings.minCount" /></td>
                </tr>
                <tr>
                    <td><label>Layout</label></td>
                    <td class="stat-buttons">
                        <button :class="{ selected: rankings.layout === 'wide' }" @click="rankings.layout = 'wide'"
                            title="1920x1080, the types in one or two columns">Wide</button>
                        <button :class="{ selected: rankings.layout === 'tall' }" @click="rankings.layout = 'tall'"
                            title="640x1080, the types in one column: three fill a 1080p screen side by side">Tall</button>
                    </td>
                </tr>
                <tr>
                    <td><label for="tr-mons">Pokémon art</label></td>
                    <td class="checkbox"><input id="tr-mons" type="checkbox" v-model="rankings.showPokemon" />
                        <span>Show each type's best/worst Pokémon</span></td>
                </tr>
            </tbody>
        </table>

        <div v-if="rankings.hasTypes" class="summary">{{ summaryLine }}</div>
        <div v-if="rankings.hasTypes" class="hint">
            Uses the Pokémon the tierlist shows now: its category, display date, filters and saved State.
            Lower is better for every metric.
        </div>

        <ol v-if="rankings.hasTypes" class="preview">
            <li v-for="row in rankings.ranking" :key="row.summary.type">
                <span class="rank">{{ row.rank }}</span>
                <img class="type-icon" :src="`./images/type-icons-circular/${row.summary.type.toLowerCase()}.webp`" :alt="row.summary.type" />
                <span class="type">{{ row.summary.type }}</span>
                <span class="n">n={{ row.summary.n }}</span>
                <span class="value">{{ formatTypeStat(rankings.metric, row.value, rankings.stat) }}</span>
            </li>
        </ol>

        <div v-if="rankings.hasTypes" class="buttons">
            <button :disabled="exporting || !rankings.ranking.length" @click="$emit('exportPng')">Export PNG</button>
            <button :disabled="exporting || !rankings.ranking.length" @click="$emit('exportAll')" title="Average, median, best and worst for this metric">Export all 4</button>
            <button :disabled="exporting || !rankings.ranking.length" @click="$emit('exportCsv')" title="Every statistic for every metric, by type">Export CSV</button>
        </div>
        </div>
    </aside>
</template>

<style scoped>
.type-rankings-panel {
    position: fixed;
    top: 0;
    right: 0;
    bottom: 0;
    width: var(--type-rankings-panel-width, 400px);
    z-index: 150;
    display: flex;
    flex-direction: column;
    background-color: #333;
    color: #fff;
    border-left: 1px solid #222;
    font-family: Consolas, monospace;
    font-size: 18px;
    text-align: left;
}
.panel-title {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 5px 10px;
    background-color: #222;
}
.panel-title .close {
    width: 30px;
    height: 30px;
    padding: 0;
    font-size: 22px;
    line-height: 1;
}
.panel-body {
    flex: 1;
    overflow-y: auto;
    padding: 10px 16px 16px;
}
table {
    width: 100%;
}
tr td:first-child {
    white-space: nowrap;
    padding-right: 12px;
}
tr td:nth-child(2) {
    padding-block: 4px;
}
input, select, button {
    padding: 5px 10px;
    height: 30px;
    width: 100%;
}
.checkbox {
    display: flex;
    align-items: center;
    gap: 8px;
    font-size: 13px;
}
.checkbox input {
    width: 18px;
    height: 18px;
    flex-shrink: 0;
}
.stat-buttons {
    display: flex;
    gap: 4px;
}
.stat-buttons button {
    padding: 0 4px;
    opacity: 0.6;
}
.stat-buttons button.selected {
    opacity: 1;
    outline: 2px solid #ffcb05;
}
.summary {
    margin-top: 10px;
    font-size: 13px;
    font-weight: bold;
}
.hint, .warning {
    margin-top: 4px;
    font-size: 12px;
    opacity: 0.7;
}
.warning {
    opacity: 1;
    color: #ffcb05;
}
.preview {
    list-style: none;
    margin: 10px 0 0;
    padding: 0;
    overflow-y: auto;
    font-size: 13px;
}
.preview li {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 24px;
}
.preview .rank {
    width: 22px;
    text-align: right;
    opacity: 0.7;
}
.preview .type-icon {
    width: 20px;
    height: 20px;
}
.preview .type {
    flex: 1;
    text-align: left;
}
.preview .n {
    opacity: 0.6;
    width: 44px;
}
.preview .value {
    font-family: Consolas, monospace;
    width: 90px;
    text-align: right;
}
.buttons {
    display: flex;
    gap: 6px;
    margin-top: 10px;
}
</style>
