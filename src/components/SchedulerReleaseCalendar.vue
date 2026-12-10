<script setup lang="ts">
// The date picker's month calendar with the scheduler's releases of this tier list's game
// on their days, as in the scheduler's own calendar. Only QuickCalendarPopup shows it, and
// only when the scheduler has given us releases for this game: without the scheduler the
// popup keeps its plain calendar.
import { computed } from 'vue';

import { useTierlist } from '../store';
import { resolvePokemonImagePath } from '../utils/pokemon/images';
import { pokemonNames, removeAlternativeMoveType } from '../utils/pokemon';
import { schedulerGameColor, speciesInTitle, type SchedulerRelease } from '../utils/scheduler';

const props = defineProps<{
    /** Any day in the month to show (local time). */
    month: Date
    /** YYYY-MM-DD */
    selectedDate: string
    releases: SchedulerRelease[]
    game: string
}>();

const emit = defineEmits<{
    select: [date: string]
}>();

const tierlist = useTierlist();

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function localDateString(d: Date): string {
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${d.getFullYear()}-${m}-${day}`;
}

const today = localDateString(new Date());

const color = computed(() => schedulerGameColor(props.game));

const releasesByDate = computed(() => {
    const map = new Map<string, SchedulerRelease[]>();
    for (const r of props.releases) {
        const list = map.get(r.date);
        if (list) list.push(r);
        else map.set(r.date, [r]);
    }
    return map;
});

// Every species, and the tier list's own entries, to find the ones each episode title
// names. An upcoming episode's species usually isn't in the tier list yet.
const speciesNames = computed(() => {
    const names = new Set<string>(pokemonNames);
    const active = tierlist.activeTierlist;
    for (const key of Object.keys(active?.entries ?? {})) names.add(removeAlternativeMoveType(key));
    for (const name of active?.roster ?? []) names.add(name);
    return [...names];
});

function spritesFor(title: string): string[] {
    try {
        const active = tierlist.activeTierlist;
        return speciesInTitle(title, speciesNames.value)
            .map(name => resolvePokemonImagePath(tierlist.getDisplayPokemon(name), active.imageSource, active.game));
    } catch {
        return [];
    }
}

// Only the weeks this month needs, Sunday first.
const weeks = computed(() => {
    const year = props.month.getFullYear();
    const month = props.month.getMonth();
    const first = new Date(year, month, 1);
    const start = new Date(year, month, 1 - first.getDay());
    const daysInMonth = new Date(year, month + 1, 0).getDate();
    const count = Math.ceil((first.getDay() + daysInMonth) / 7) * 7;
    const out: { key: string, days: { key: string, date: number, isCurrentMonth: boolean, releases: (SchedulerRelease & { sprites: string[] })[] }[] }[] = [];
    for (let i = 0; i < count; i += 7) {
        const days = [];
        for (let j = 0; j < 7; j++) {
            const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i + j);
            const key = localDateString(d);
            days.push({
                key,
                date: d.getDate(),
                isCurrentMonth: d.getMonth() === month,
                releases: (releasesByDate.value.get(key) ?? []).map(r => ({ ...r, sprites: spritesFor(r.title) })),
            });
        }
        out.push({ key: days[0].key, days });
    }
    return out;
});

function hideImage(event: Event) {
    (event.target as HTMLImageElement).style.display = 'none';
}
</script>

<template>
    <div class="release-calendar" :style="{ '--game-color': color }">
        <div class="day-header" v-for="dn in DAY_NAMES" :key="dn">{{ dn }}</div>
        <template v-for="week in weeks" :key="week.key">
            <div
                v-for="day in week.days"
                :key="day.key"
                class="calendar-day"
                :class="{
                    'other-month': !day.isCurrentMonth,
                    'selected': day.key === selectedDate,
                    'today': day.key === today,
                    'has-release': day.releases.length > 0,
                }"
                :title="day.releases.length ? `${day.releases.map(r => r.title).join(', ')} (${day.key})` : day.key"
                @click="emit('select', day.key)"
            >
                <div class="day-number">{{ day.date }}</div>
                <div
                    v-for="(release, i) in day.releases"
                    :key="i"
                    class="release-card"
                >
                    <div class="release-title">{{ release.title }}</div>
                    <div v-if="release.sprites.length" class="release-sprites">
                        <img
                            v-for="src in release.sprites"
                            :key="src"
                            :src="src"
                            alt=""
                            draggable="false"
                            @error="hideImage"
                        />
                    </div>
                </div>
            </div>
        </template>
    </div>
</template>

<style scoped>
.release-calendar {
    display: grid;
    grid-template-columns: repeat(7, minmax(0, 1fr));
    /* 1px lines between the days: the grid's background shows through the gaps. */
    gap: 1px;
    background-color: #555;
    border: 1px solid #555;
    border-radius: 4px;
    overflow: hidden;
}

.day-header {
    padding: 6px;
    text-align: center;
    font-size: 12px;
    font-weight: bold;
    color: #aaa;
    background-color: #1a1a1a;
}

.calendar-day {
    position: relative;
    min-height: 96px;
    padding: 4px;
    background-color: #2a2a2a;
    color: #ccc;
    cursor: pointer;
    display: flex;
    flex-direction: column;
    gap: 3px;
    overflow: hidden;
    transition: background-color 0.15s;
}

.calendar-day:hover {
    background-color: #3a3a3a;
    color: #fff;
}

.calendar-day.other-month {
    background-color: #1e1e1e;
    color: #666;
}

.calendar-day.other-month .release-card {
    opacity: 0.45;
}

.calendar-day.today {
    box-shadow: inset 0 0 0 2px #007acc;
}

.calendar-day.selected {
    background-color: #20384c;
    box-shadow: inset 0 0 0 3px #2ea0ff;
    color: #fff;
}

.day-number {
    font-size: 13px;
    font-weight: bold;
    line-height: 1;
    color: #ddd;
}

.calendar-day.other-month .day-number {
    color: #666;
}

.release-card {
    flex: 1;
    display: flex;
    flex-direction: column;
    gap: 2px;
    padding: 3px 4px;
    border: 2px solid var(--game-color);
    border-radius: 4px;
    background: linear-gradient(125deg, color-mix(in srgb, var(--game-color) 46%, transparent), color-mix(in srgb, var(--game-color) 3%, transparent), transparent);
    min-height: 0;
}

.release-title {
    font-size: 12px;
    font-weight: bold;
    color: #fff;
    line-height: 1.15;
    overflow-wrap: anywhere;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
}

.release-sprites {
    display: flex;
    justify-content: flex-end;
    align-items: flex-end;
    flex: 1;
    min-height: 0;
}

.release-sprites img {
    height: 44px;
    max-width: 100%;
    object-fit: contain;
    margin-left: -10px;
}

.release-sprites img:first-child {
    margin-left: 0;
}
</style>
