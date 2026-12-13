<script setup lang="ts">
import { computed } from 'vue'
import EntryInput from '../components/EntryInput.vue';
import { useImprovement } from '../store/improvement';
import { IMPROVEMENT_METRICS, formatDelta } from '../utils/improvement';

defineProps<{
    visible: boolean
    exporting: boolean
}>();

defineEmits<{
    close: []
    exportList: []
    exportEach: []
}>();

const improvement = useImprovement();

const compared = computed(() => improvement.rows.filter(r => !r.pending));
const pending = computed(() => improvement.rows.filter(r => r.pending));

const summaryLine = computed(() => {
    const parts = [`${compared.value.length} Pokémon with a new run`];
    if (pending.value.length) parts.push(`${pending.value.length} waiting for results`);
    if (improvement.comparison.firstRuns.length) parts.push(`first runs left out: ${improvement.comparison.firstRuns.join(', ')}`);
    if (improvement.worse) parts.push(`${improvement.worse} worse in at least one metric`);
    return parts.join(' · ');
});

function realTimeDelta(name: string) {
    const row = compared.value.find(r => r.pkmnName === name);
    const c = row?.cells[0];
    return !c || c.missing ? '' : formatDelta(IMPROVEMENT_METRICS[0].kind, c.delta);
}
</script>

<template>
    <!-- A fixed panel at the right edge; ViewingTierlist scales the graphic into the space left of it. -->
    <aside v-if="visible" class="improvement-panel">
        <div class="panel-title">
            <span>Metric Improvements</span>
            <button class="close" title="Close (Esc)" @click="$emit('close')">×</button>
        </div>
        <div class="panel-body">
            <table>
                <tbody>
                    <tr>
                        <td><label for="im-date1">Date 1 (from)</label></td>
                        <td><EntryInput id="im-date1" kind="date" v-model="improvement.date1" /></td>
                    </tr>
                    <tr>
                        <td><label for="im-date2">Date 2 (to)</label></td>
                        <td><EntryInput id="im-date2" kind="date" v-model="improvement.date2" /></td>
                    </tr>
                    <tr>
                        <td><label for="im-show">Show</label></td>
                        <td>
                            <select id="im-show" v-model="improvement.focus">
                                <option :value="null">Every Pokémon (list)</option>
                                <option v-for="row in compared" :key="row.pkmnName" :value="row.pkmnName">{{ row.pkmnName }}</option>
                            </select>
                        </td>
                    </tr>
                </tbody>
            </table>

            <div class="summary">{{ summaryLine }}</div>
            <div class="hint">
                Compares each Pokémon's most recent run on Date 1 with its most recent run on Date 2
                (any run released after Date 1, up to Date 2). Uses the tierlist's filters and saved
                State. Lower is better. An empty resets or blackouts box in the new run counts as 0.
            </div>

            <label for="im-order" class="column-label">Order (paste one name per line)</label>
            <textarea
                id="im-order"
                v-model="improvement.orderText"
                class="order-box"
                spellcheck="false"
                placeholder="e.g. the video order. A Pokémon without a new run yet gets a 'New results coming soon' row. Empty: biggest real-time improvement first."
            ></textarea>
            <div v-if="improvement.unknownLines.length" class="warning">
                No match: {{ improvement.unknownLines.join(', ') }}
            </div>

            <ol class="preview">
                <li v-for="(row, i) in improvement.rows" :key="row.pkmnName" :class="{ pending: row.pending, focus: row.pkmnName === improvement.focus }"
                    @click="!row.pending && (improvement.focus = row.pkmnName)">
                    <span class="rank">{{ i + 1 }}</span>
                    <span class="name">{{ row.pkmnName }}</span>
                    <span class="value">{{ row.pending ? 'waiting' : realTimeDelta(row.pkmnName) }}</span>
                </li>
            </ol>

            <div class="buttons">
                <button :disabled="exporting || !compared.length" @click="$emit('exportList')" title="What's shown (the list, or the chosen Pokémon's card), as a PNG">Export PNG</button>
                <button :disabled="exporting || !compared.length" @click="$emit('exportEach')" title="One card per Pokémon, each a PNG">Export each Pokémon</button>
            </div>
        </div>
    </aside>
</template>

<style scoped>
.improvement-panel {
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
    display: flex;
    flex-direction: column;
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
input, select, button, :deep(input) {
    padding: 5px 10px;
    height: 30px;
    width: 100%;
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
.column-label {
    margin-top: 12px;
    font-size: 13px;
}
.order-box {
    margin-top: 4px;
    min-height: 90px;
    resize: vertical;
    font-family: Consolas, monospace;
    font-size: 13px;
}
.preview {
    list-style: none;
    margin: 10px 0 0;
    padding: 0;
    font-size: 13px;
}
.preview li {
    display: flex;
    align-items: center;
    gap: 8px;
    height: 22px;
    cursor: pointer;
}
.preview li.pending {
    opacity: 0.5;
    cursor: default;
}
.preview li.focus {
    outline: 2px solid #ffcb05;
}
.preview .rank {
    width: 22px;
    text-align: right;
    opacity: 0.7;
}
.preview .name {
    flex: 1;
}
.preview .value {
    width: 90px;
    text-align: right;
}
.buttons {
    display: flex;
    gap: 6px;
    margin-top: 10px;
}
</style>
