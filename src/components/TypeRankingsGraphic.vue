<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { METRIC, useTierlist } from '../store';
import { useTypeRankings, formatTypeStat, isTimeMetric } from '../store/type-rankings';
import { TYPE_STATS } from '../utils/type-stats';
import { resolvePokemonImagePath } from '../utils/pokemon/images';
import { STP, typeColour, barGradient, medal, inkOn, withAlpha, legible } from '../utils/stp-graphics';

/**
 * A ranking of the types, 1920x1080 ("wide") or one 640x1080 column ("tall", to put several side
 * by side), drawn like the Battle Simulator's exported graphics: a dark
 * card with cut corners, an accent strip (the top type's colour), Play type, hexagon rank plates
 * and gradient bars. Exported as a PNG by ViewingTierlist (exportTypeRankings).
 */

const tierlist = useTierlist();
const rankings = useTypeRankings();

const root = useTemplateRef<HTMLElement>('root');
defineExpose({ root });

const tall = computed(() => rankings.layout === 'tall');
// The card, inside transparent margin: 40px all round when wide; 20px at the sides when tall,
// so three tall graphics side by side leave 40px between cards.
const W = computed(() => tall.value ? 600 : 1840);
const H = 1000;

const rows = computed(() => rankings.ranking);
const top = computed(() => rows.value[0]);
const accent = computed(() => top.value ? typeColour(top.value.summary.type) : legible(STP.gold));

const metricTitle = computed(() => METRIC[rankings.metric].title);
const statTitle = computed(() => TYPE_STATS[rankings.stat].title);
const lowWord = computed(() => isTimeMetric(rankings.metric) ? 'fastest' : 'lowest');
const highWord = computed(() => isTimeMetric(rankings.metric) ? 'slowest' : 'highest');

const kicker = computed(() => [
    tierlist.activeTierlist.game || tierlist.activeTierlist.name,
    rankings.categoryLabel,
    `${rankings.breakdown.overall?.n ?? 0} Pokémon`,
].join(' - '));

const title = computed(() => {
    if (rankings.stat === 'best') return `Types by Best ${metricTitle.value}`;
    if (rankings.stat === 'worst') return `Types by Worst ${metricTitle.value}`;
    return `Types by ${statTitle.value} ${metricTitle.value}`;
});

const headlineLabel = computed(() => top.value ? `Top type - ${top.value.summary.type}` : 'No results');

const note = computed(() => {
    const what = {
        average: `The average ${metricTitle.value.toLowerCase()} of each type's Pokémon`,
        median: `The median ${metricTitle.value.toLowerCase()} of each type's Pokémon`,
        best: `Each type's ${lowWord.value} Pokémon`,
        worst: `Each type's ${highWord.value} Pokémon`,
    }[rankings.stat];
    const parts = [what, rankings.dualMode === 'both' ? 'dual types count for both types' : 'first type only', 'lower is better'];
    if (rankings.minCount > 1) parts.push(`types with ${rankings.minCount}+ Pokémon`);
    if (rankings.unfinished.length) parts.push(`${rankings.unfinished.length} unfinished left out`);
    if (rankings.invalidRuns.length) parts.push(`${rankings.invalidRuns.length} impossible ${metricTitle.value.toLowerCase()}${rankings.invalidRuns.length > 1 ? 's' : ''} left out`);
    return parts.join(' - ');
});

// Two columns once there are more types than fit one column.
const PER_COLUMN = 9;
const columns = computed(() => {
    const list = rows.value;
    if (tall.value || list.length <= PER_COLUMN) return [list];
    const half = Math.ceil(list.length / 2);
    return [list.slice(0, half), list.slice(half)];
});

const maxValue = computed(() => Math.max(1, ...rows.value.map(r => r.value)));
const showArt = computed(() => rankings.showPokemon && (rankings.stat === 'best' || rankings.stat === 'worst'));

function artPath(name: string) {
    return resolvePokemonImagePath(name, tierlist.activeTierlist.imageSource, tierlist.activeTierlist.game);
}

function subline(row: (typeof rows.value)[number]) {
    const count = `${row.summary.n} Pokémon`;
    return row.names.length ? `${count} - ${row.names.join(', ')}` : count;
}

// Cut corners: a long cut top left (63px wide, 34px tall), 10px elsewhere. The inner card sits 4px
// lower along the top and the long cut, which leaves the accent strip showing there; at the top
// right it follows the outer edge, so the strip stops where the top edge ends.
const CUT = computed(() => tall.value ? 34 : 63);
const C = 10, S = 4;
const outerClip = computed(() => { const w = W.value, cut = CUT.value;
    return `polygon(${cut}px 0, ${w - C}px 0, ${w}px ${C}px, ${w}px ${H - C}px, ${w - C}px ${H}px, ${C}px ${H}px, 0 ${H - C}px, 0 ${cut}px)`; });
const innerClip = computed(() => { const w = W.value, d = CUT.value + S * Math.SQRT2;
    return `polygon(${d - S}px ${S}px, ${w - C + S}px ${S}px, ${w}px ${C}px, ${w}px ${H - C}px, ${w - C}px ${H}px, ${C}px ${H}px, 0 ${H - C}px, 0 ${d}px)`; });

const cardStyle = computed(() => ({
    background: [
        `radial-gradient(circle at 0 0, ${withAlpha(accent.value, 0.13)}, transparent ${0.9 * H}px)`,
        `radial-gradient(circle at 100% 100%, ${withAlpha(accent.value, 0.13 * 0.7)}, transparent ${0.9 * H}px)`,
        `linear-gradient(${withAlpha(accent.value, 0.16)}, transparent 140px)`,
        `linear-gradient(${withAlpha(STP.panel2, STP.alpha)}, ${withAlpha(STP.panel, STP.alpha)})`,
    ].join(', '),
    clipPath: innerClip.value,
}));
</script>

<template>
    <div class="type-rankings-graphic" :class="{ tall }" ref="root">
        <div class="card-edge" :style="{ background: accent, clipPath: outerClip }">
            <div class="card" :style="cardStyle">
                <header>
                    <div class="titles">
                        <div class="kicker">{{ kicker }}</div>
                        <div class="title">{{ title }}</div>
                    </div>
                    <div class="headline" v-if="top && !tall">
                        <img class="headline-icon" :src="`./images/type-icons-circular/${top.summary.type.toLowerCase()}.webp`" />
                        <div class="headline-text">
                            <div class="kicker">{{ headlineLabel }}</div>
                            <div class="headline-value" :style="{ color: STP.good }">
                                {{ formatTypeStat(rankings.metric, top.value, rankings.stat) }}
                            </div>
                        </div>
                    </div>
                </header>
                <div class="rule"></div>

                <div class="body" :class="{ single: columns.length === 1 }">
                    <div class="column" v-for="(column, ci) in columns" :key="ci">
                        <div
                            v-for="(row, ri) in column" :key="row.summary.type"
                            class="row"
                            :class="{ striped: ri % 2 === 1, winner: row.rank === 1 }"
                            :style="row.rank === 1 ? {
                                background: `linear-gradient(90deg, ${withAlpha(typeColour(row.summary.type), 0.10)}, transparent)`,
                                boxShadow: `inset 5px 0 0 ${typeColour(row.summary.type)}`,
                            } : undefined"
                        >
                            <div class="plate" :style="{ background: medal(row.rank), color: inkOn(medal(row.rank)) }">{{ row.rank }}</div>
                            <img class="type-icon" :src="`./images/type-icons-circular/${row.summary.type.toLowerCase()}.webp`" />
                            <div class="names">
                                <div class="type-name">{{ row.summary.type }}</div>
                                <div class="sub">{{ subline(row) }}</div>
                            </div>
                            <div class="track">
                                <div class="bar" :style="{
                                    width: (row.value / maxValue * 100) + '%',
                                    background: barGradient(typeColour(row.summary.type)),
                                }"></div>
                            </div>
                            <div class="value">{{ formatTypeStat(rankings.metric, row.value, rankings.stat) }}</div>
                            <div class="art" v-if="showArt">
                                <img v-if="row.names[0]" :src="artPath(row.names[0])" />
                            </div>
                        </div>
                    </div>
                </div>

                <div class="rule footer-rule"></div>
                <div class="note">{{ note }}</div>
            </div>
        </div>
    </div>
</template>

<style scoped>
.type-rankings-graphic {
    position: absolute;
    left: 0;
    top: 0;
    width: 1920px;
    height: 1080px;
    font-family: 'stp-play', 'play', sans-serif;
    color: #F3F4F7;
    text-align: left;
    pointer-events: none;
}
.card-edge {
    position: absolute;
    left: 40px;
    top: 40px;
    width: 1840px;
    height: 1000px;
}
.card {
    position: absolute;
    inset: 0;
    padding: 0 50px;
    display: flex;
    flex-direction: column;
    box-shadow: inset 0 0 0 1px rgba(255, 255, 255, 0.07), inset 0 0 0 7px rgba(255, 255, 255, 0.0), inset 0 0 0 8px rgba(255, 255, 255, 0.03);
}

header {
    height: 185px;
    display: flex;
    align-items: flex-start;
    justify-content: space-between;
    padding-top: 44px;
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
    display: flex;
    align-items: center;
    gap: 26px;
}
.headline-icon {
    width: 104px;
    height: 104px;
    filter: drop-shadow(0 0 6px rgba(0, 0, 0, 0.5));
}
.headline-text {
    text-align: right;
}
.headline-value {
    font-weight: 700;
    font-size: 68px;
    line-height: 1.05;
}

.rule {
    height: 1.5px;
    background: rgba(255, 255, 255, 0.16);
    flex-shrink: 0;
}

.body {
    flex: 1;
    display: flex;
    gap: 40px;
    padding-top: 26px;
    padding-bottom: 22px;
}
.column {
    flex: 1;
    min-width: 0;
    display: flex;
    flex-direction: column;
    gap: 4px;
}
.row {
    height: 68px;
    display: flex;
    align-items: center;
    gap: 16px;
    padding: 0 18px 0 14px;
    flex-shrink: 0;
}
.row.striped {
    background: linear-gradient(90deg, rgba(255, 255, 255, 0.045), rgba(255, 255, 255, 0));
}
.plate {
    width: 58px;
    height: 38px;
    flex-shrink: 0;
    clip-path: polygon(13px 0, calc(100% - 13px) 0, 100% 50%, calc(100% - 13px) 100%, 13px 100%, 0 50%);
    display: flex;
    align-items: center;
    justify-content: center;
    font-weight: 700;
    font-size: 24px;
}
.type-icon {
    width: 50px;
    height: 50px;
    flex-shrink: 0;
    filter: drop-shadow(0 0 2px rgba(0, 0, 0, 0.77));
}
.names {
    width: 300px;
    flex-shrink: 0;
    overflow: hidden;
}
.single .names {
    width: 420px;
}
.type-name {
    font-weight: 700;
    font-size: 30px;
    line-height: 1.1;
}
.sub {
    font-weight: 400;
    font-size: 18px;
    color: #9AA1B2;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}
.track {
    flex: 1;
    height: 24px;
    border-radius: 3px;
    background: rgba(255, 255, 255, 0.04);
    overflow: hidden;
}
.bar {
    height: 100%;
    border-radius: 3px;
}
.value {
    width: 150px;
    flex-shrink: 0;
    text-align: right;
    font-weight: 700;
    font-size: 30px;
    font-variant-numeric: tabular-nums;
}
.art {
    width: 60px;
    height: 60px;
    flex-shrink: 0;
    display: flex;
    align-items: center;
    justify-content: center;
}
.art img {
    max-width: 60px;
    max-height: 60px;
    object-fit: contain;
}

.footer-rule {
    margin-top: auto;
}
.note {
    height: 105px;
    display: flex;
    align-items: center;
    font-weight: 400;
    font-size: 26px;
    color: #9AA1B2;
    white-space: nowrap;
    overflow: hidden;
}

/* Tall: one 640x1080 column at the left of the 1920-wide view (ViewingTierlist centres it). */
.type-rankings-graphic.tall {
    width: 640px;
}
.tall .card-edge {
    left: 20px;
    width: 600px;
}
.tall .card {
    padding: 0 24px;
}
.tall header {
    height: auto;
    display: block;
    padding: 26px 0 14px 0;
}
.tall .kicker {
    font-size: 15px;
    letter-spacing: 0.1em;
    white-space: normal;
    line-height: 1.3;
}
.tall .title {
    font-size: 38px;
    line-height: 1.1;
    margin-top: 4px;
}
.tall .body {
    padding-top: 12px;
    padding-bottom: 10px;
    min-height: 0;
}
.tall .column {
    gap: 3px;
}
.tall .row {
    height: auto;
    flex: 1 1 0;
    min-height: 0;
    max-height: 60px;
    gap: 10px;
    padding: 0 10px 0 8px;
}
.tall .plate {
    width: 44px;
    height: 30px;
    font-size: 19px;
    clip-path: polygon(10px 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 10px 100%, 0 50%);
}
.tall .type-icon {
    width: 34px;
    height: 34px;
}
.tall .body .names {
    width: 128px;
}
.tall .type-name {
    font-size: 22px;
}
.tall .sub {
    font-size: 13px;
}
.tall .track {
    height: 14px;
}
.tall .value {
    width: auto;
    min-width: 70px;
    font-size: 22px;
}
.tall .art {
    width: 42px;
    height: 42px;
}
.tall .art img {
    max-width: 42px;
    max-height: 42px;
}
.tall .note {
    height: auto;
    padding: 12px 0 18px;
    font-size: 15px;
    line-height: 1.35;
    white-space: normal;
}
</style>
