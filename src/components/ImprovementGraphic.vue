<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useTierlist } from '../store';
import { useImprovement } from '../store/improvement';
import { getPokemonData } from '../utils/pokemon/pokedex';
import { resolvePokemonImagePath } from '../utils/pokemon/images';
import {
    IMPROVEMENT_METRICS, direction, formatDelta, formatValue, formatPct, formatOverall,
    type ImprovementCell, type ImprovementRow,
} from '../utils/improvement';
import { STP, typeColour, withAlpha, barGradient } from '../utils/stp-graphics';

/**
 * Metric Improvements, 1920x1080, drawn like the Type Rankings graphic (the Battle Simulator's
 * export style: dark card with a long cut top left and small cuts elsewhere, an accent strip
 * along the top, Play type, rounded bars). Two kinds:
 *   - the list (`pokemon` null): every Pokémon with a new run between the dates, a row each;
 *   - one Pokémon's card (`pokemon` set): its five metrics, old run against new run.
 * Exported as PNGs by ViewingTierlist (exportImprovements, and with the change sequence).
 */

const props = defineProps<{ pokemon?: string | null }>();

const tierlist = useTierlist();
const improvement = useImprovement();

const root = useTemplateRef<HTMLElement>('root');
defineExpose({ root });

const H = 1000; // the tallest the card gets; sizes its glow

const single = computed<ImprovementRow | null>(() => props.pokemon
    ? improvement.rows.find(r => r.pkmnName === props.pokemon && !r.pending) ?? null
    : null);

const game = computed(() => tierlist.activeTierlist.game || tierlist.activeTierlist.name);

function displayName(name: string) {
    return name === 'PorygonZ' ? 'Porygon-Z' : name;
}

function artPath(name: string) {
    return resolvePokemonImagePath(name, tierlist.activeTierlist.imageSource, tierlist.activeTierlist.game);
}

/** The card's big portrait: the full-size artwork (the thumbnails are ~128px tall). */
function portraitPath(name: string) {
    return artPath(name).replace('/pokemon_thumbnail/', '/pokemon/');
}

const accent = computed(() => {
    if (single.value) {
        const type = getPokemonData(tierlist.activeTierlist.game, single.value.pkmnName)?.type_1;
        if (type) return typeColour(type);
    }
    return STP.gold;
});

const listRows = computed(() => improvement.rows);
const done = computed(() => listRows.value.filter(r => !r.pending).length);

const kicker = computed(() => single.value
    ? `${game.value} - Metric Improvements`
    : [game.value, done.value === listRows.value.length ? `${done.value} Pokémon` : `${done.value} of ${listRows.value.length} Pokémon`].join(' - '));

const title = computed(() => single.value ? displayName(single.value.pkmnName) : 'Metric Improvements');

/** The headline on the list: the change in total real time. */
const headline = computed(() => formatOverall(improvement.overall[0]));

// The card is only as tall as its content (the PNG is cropped to it), at most 1080. Rows keep a
// comfortable height and shrink only when there are many: 24 rows (23 Pokémon and Overall)
// leave ~27px each. Each cell is a line of text over a thin bar (a fifth of the row, 5-10px),
// like the Type Rankings bars, so rows sit apart on their stripes.
const BODY = 760, ROW_GAP = 4;
const rowH = computed(() => Math.min(54, Math.floor(BODY / (listRows.value.length + 1)) - ROW_GAP));
const trackH = computed(() => Math.max(5, Math.min(10, Math.round(rowH.value * 0.2))));
const trackGap = computed(() => Math.max(3, Math.min(8, Math.round(rowH.value * 0.12))));
// Capped so the change, its % and old → new still fit a cell when there are few rows.
const rowFont = computed(() => Math.max(15, Math.min(19, Math.round(rowH.value * 0.62))));

function cellClass(i: number, cell: ImprovementCell) {
    if (cell.missing) return 'missing';
    const d = direction(IMPROVEMENT_METRICS[i].kind, cell);
    return d < 0 ? 'good' : d > 0 ? 'bad' : 'same';
}

function barStyle(i: number, cell: ImprovementCell) {
    if (cell.missing || cell.pct === null) return { width: '0%' };
    const d = direction(IMPROVEMENT_METRICS[i].kind, cell);
    if (!d) return { width: '0%' };
    return {
        width: Math.min(100, Math.abs(cell.pct)) + '%',
        background: barGradient(d < 0 ? STP.good : STP.bad), // as Type Rankings' bars
    };
}

function deltaText(i: number, cell: ImprovementCell) {
    return cell.missing ? '—' : formatDelta(IMPROVEMENT_METRICS[i].kind, cell.delta);
}

function spanText(i: number, cell: ImprovementCell) {
    if (cell.missing) return 'not recorded';
    const key = IMPROVEMENT_METRICS[i].key;
    // The list's level column already says Lv in each change; the card spells it out.
    const f = (v: number) => key === 'level' && !single.value ? String(v) : formatValue(key, v);
    return `${f(cell.before)} → ${f(cell.after)}`;
}

// Cut corners, as in TypeRankingsGraphic: a long cut top left (63px), 10px elsewhere. The inner
// card sits 4px lower along the top and the long cut, leaving the accent strip showing there.
// The right and bottom edges are written from 100% because the card's height follows its content.
const CUT = 63, C = 10, S = 4;
const R = (px: number) => `calc(100% - ${px}px)`;
const outerClip = `polygon(${CUT}px 0, ${R(C)} 0, 100% ${C}px, 100% ${R(C)}, ${R(C)} 100%, ${C}px 100%, 0 ${R(C)}, 0 ${CUT}px)`;
const D = CUT + S * Math.SQRT2;
const innerClip = `polygon(${D - S}px ${S}px, ${R(C - S)} ${S}px, 100% ${C}px, 100% ${R(C)}, ${R(C)} 100%, ${C}px 100%, 0 ${R(C)}, 0 ${D}px)`;

const cardStyle = computed(() => ({
    background: [
        `radial-gradient(circle at 0 0, ${withAlpha(accent.value, 0.13)}, transparent ${0.9 * H}px)`,
        `radial-gradient(circle at 100% 100%, ${withAlpha(accent.value, 0.13 * 0.7)}, transparent ${0.9 * H}px)`,
        `linear-gradient(${withAlpha(accent.value, 0.16)}, transparent 140px)`,
        `linear-gradient(${withAlpha(STP.panel2, STP.alpha)}, ${withAlpha(STP.panel, STP.alpha)})`,
    ].join(', '),
    clipPath: innerClip,
}));
</script>

<template>
    <div class="improvement-graphic" ref="root">
        <div class="card-edge" :style="{ background: accent, clipPath: outerClip }">
            <div class="card" :style="cardStyle">
                <header>
                    <div class="titles">
                        <div class="kicker">{{ kicker }}</div>
                        <div class="title">{{ title }}</div>
                    </div>
                    <div class="headline" v-if="!single && headline">
                        <div class="kicker">Real time - overall</div>
                        <div class="headline-value" :style="{ color: improvement.overall[0]! > 0 ? STP.good : STP.bad }">{{ headline }}</div>
                    </div>
                </header>
                <div class="rule"></div>

                <!-- One Pokémon -->
                <div v-if="single" class="single-body">
                    <div class="portrait">
                        <img :src="portraitPath(single.pkmnName)" />
                    </div>
                    <div class="metrics">
                        <div v-for="(m, i) in IMPROVEMENT_METRICS" :key="m.key" class="metric" :class="cellClass(i, single.cells[i])">
                            <div class="metric-top">
                                <div class="metric-name">{{ m.title }}</div>
                                <div class="metric-span">{{ spanText(i, single.cells[i]) }}</div>
                            </div>
                            <div class="metric-bottom">
                                <div class="metric-delta">{{ deltaText(i, single.cells[i]) }}</div>
                                <div class="track"><div class="bar" :style="barStyle(i, single.cells[i])"></div></div>
                                <div class="metric-pct">{{ formatPct(single.cells[i]) }}</div>
                            </div>
                        </div>
                    </div>
                </div>

                <!-- Every Pokémon -->
                <div v-else class="list-body" :style="{ '--row-h': rowH + 'px', '--row-font': rowFont + 'px', '--track-h': trackH + 'px', '--track-gap': trackGap + 'px' }">
                    <div class="grid heads">
                        <div class="h">Pokémon</div>
                        <div class="h" v-for="m in IMPROVEMENT_METRICS" :key="m.key">{{ m.title }}</div>
                    </div>
                    <div v-for="(row, ri) in listRows" :key="row.pkmnName" class="grid row" :class="{ pending: row.pending, striped: ri % 2 === 1 }">
                        <div class="mon">
                            <span class="num">{{ ri + 1 }}</span>
                            <img :src="artPath(row.pkmnName)" />
                            <span class="nm">{{ displayName(row.pkmnName) }}</span>
                        </div>
                        <div v-if="row.pending" class="wait">New results coming soon</div>
                        <template v-else>
                            <div v-for="(cell, i) in row.cells" :key="i" class="cell" :class="cellClass(i, cell)">
                                <div class="cell-text">
                                    <span class="big">{{ deltaText(i, cell) }}</span>
                                    <span class="pct">{{ formatPct(cell) }}</span>
                                    <span class="small">{{ spanText(i, cell) }}</span>
                                </div>
                                <div class="track"><div class="bar" :style="barStyle(i, cell)"></div></div>
                            </div>
                        </template>
                    </div>
                    <div class="grid row overall">
                        <div class="mon"><span class="overall-label">Overall</span></div>
                        <div v-for="(pct, i) in improvement.overall" :key="i" class="cell avg">
                            <div class="cell-text">
                                <span class="big">{{ formatOverall(pct) }}</span>
                                <span class="small">change in total</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    </div>
</template>

<style scoped>
.improvement-graphic {
    position: absolute;
    left: 0;
    top: 0;
    width: 1920px;
    padding: 40px;
    box-sizing: border-box;
    font-family: 'stp-play', 'play', sans-serif;
    color: #F3F4F7;
    text-align: left;
    pointer-events: none;
}
.card-edge {
    position: relative;
    width: 1840px;
}
.card {
    position: relative;
    padding: 0 50px 30px;
    display: flex;
    flex-direction: column;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.07), inset 0 0 0 7px rgba(255, 255, 255, 0.0), inset 0 0 0 8px rgba(255, 255, 255, 0.03);
}

header {
    height: 150px;
    flex-shrink: 0;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    padding-top: 38px;
}
.kicker {
    font-weight: 700;
    font-size: 24px;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #C3C8D3;
    white-space: nowrap;
}
.title {
    font-weight: 700;
    font-size: 52px;
    line-height: 1.15;
    margin-top: 2px;
}
.headline {
    text-align: right;
}
.headline-value {
    font-weight: 700;
    font-size: 56px;
    line-height: 1.1;
}
.rule {
    height: 1.5px;
    background: rgba(255, 255, 255, 0.16);
    flex-shrink: 0;
}

/* ── The list ── */
.list-body {
    display: flex;
    flex-direction: column;
    gap: 4px; /* ROW_GAP */
    padding-top: 14px;
}
.grid {
    display: grid;
    grid-template-columns: 290px repeat(5, 1fr);
    column-gap: 12px;
    align-items: center;
}
.heads {
    padding-bottom: 6px;
}
.h {
    font-weight: 700;
    font-size: 20px;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: #C3C8D3;
    padding-left: 12px;
}
.h:first-child {
    padding-left: 40px;
}
.row {
    height: var(--row-h);
    flex-shrink: 0;
}
.row.striped {
    background: linear-gradient(90deg, rgba(255, 255, 255, 0.045), rgba(255, 255, 255, 0));
}
.mon {
    height: 100%;
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
}
.num {
    width: 28px;
    flex-shrink: 0;
    text-align: right;
    color: #5C6478;
    font-size: calc(var(--row-font) * 0.72);
    font-variant-numeric: tabular-nums;
}
.mon img {
    width: calc(var(--row-h) + 6px);
    height: calc(var(--row-h) + 6px);
    object-fit: contain;
    flex-shrink: 0;
}
.nm {
    font-weight: 700;
    font-size: var(--row-font);
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
/* A cell: the change on one line, a thin bar under it (as the Type Rankings bars). */
.cell {
    height: 100%;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: center;
    gap: var(--track-gap);
    padding: 0 8px;
}
.cell-text {
    display: flex;
    align-items: baseline;
    gap: 8px;
    line-height: 1;
}
.cell .track {
    flex: none;
    height: var(--track-h);
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.06);
    overflow: hidden;
}
.cell .bar {
    height: 100%;
    border-radius: 3px;
}
.big {
    font-weight: 700;
    font-size: var(--row-font);
    white-space: nowrap;
}
.pct {
    font-size: calc(var(--row-font) * 0.78);
    color: #D8DCE6;
    white-space: nowrap;
}
.small {
    margin-left: auto;
    font-size: calc(var(--row-font) * 0.66);
    color: #9AA1B2;
    white-space: nowrap;
}
.cell.bad .big {
    color: #F58C82;
}
.cell.missing .big, .cell.missing .small {
    color: #5C6478;
}
.wait {
    grid-column: 2 / span 5;
    height: 100%;
    display: flex;
    align-items: center;
    padding-left: 14px;
    border-radius: 4px;
    color: #9AA1B2;
    font-style: italic;
    font-size: calc(var(--row-font) * 0.85);
    letter-spacing: 0.04em;
    background: repeating-linear-gradient(135deg, rgba(255, 255, 255, 0.03) 0 12px, rgba(255, 255, 255, 0.06) 12px 24px);
}
.pending .nm {
    color: #9AA1B2;
}
.pending img {
    opacity: 0.55;
}
.overall {
    height: calc(var(--row-h) + 8px);
    margin-top: 6px;
}
.overall-label {
    padding-left: 38px;
    font-weight: 700;
    font-size: var(--row-font);
    color: #F2C14E;
}
.overall {
    background: linear-gradient(90deg, rgba(242, 193, 78, 0.10), rgba(242, 193, 78, 0));
}
.cell.avg .cell-text {
    align-items: baseline;
}
.cell.avg .big {
    color: #F2C14E;
    font-size: calc(var(--row-font) * 1.15);
}

/* ── One Pokémon ── */
.single-body {
    display: flex;
    gap: 50px;
    padding-top: 24px;
}
.portrait {
    width: 560px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
}
.portrait img {
    width: 520px;
    height: 520px;
    object-fit: contain;
    filter: drop-shadow(0 6px 14px rgba(0, 0, 0, 0.55));
}
.metrics {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
}
.metric {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 12px 20px 14px;
}
.metric:nth-child(even) {
    background: linear-gradient(90deg, rgba(255, 255, 255, 0.045), rgba(255, 255, 255, 0));
}
.metric-top {
    display: flex;
    align-items: baseline;
    justify-content: space-between;
}
.metric-name {
    font-weight: 700;
    font-size: 24px;
    letter-spacing: 0.14em;
    text-transform: uppercase;
    color: #C3C8D3;
}
.metric-span {
    font-size: 28px;
    color: #D8DCE6;
    font-variant-numeric: tabular-nums;
}
.metric-bottom {
    display: flex;
    align-items: center;
    gap: 20px;
}
.metric-delta {
    width: 240px;
    flex-shrink: 0;
    font-weight: 700;
    font-size: 44px;
    line-height: 1;
    white-space: nowrap;
}
.metric.bad .metric-delta {
    color: #F58C82;
}
.metric.good .metric-delta {
    color: #4CD07D;
}
.metric.missing .metric-delta, .metric.missing .metric-span {
    color: #5C6478;
}
.track {
    flex: 1;
    height: 24px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.04);
    overflow: hidden;
    position: relative;
}
.track .bar {
    height: 100%;
    border-radius: 3px;
}
.metric-pct {
    width: 90px;
    flex-shrink: 0;
    text-align: right;
    font-weight: 700;
    font-size: 30px;
}
</style>
