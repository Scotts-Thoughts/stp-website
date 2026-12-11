<script setup lang="ts">
import { ref, watch, computed } from 'vue';
import Window from '../components/Window.vue'
import DropdownSelect from '../components/DropdownSelect.vue';
import EntryInput from '../components/EntryInput.vue';

import { useTierlist } from '../store';
import { findEntryName, findPokemonName, getSpeciesRootName, pokemonNames } from '../utils/pokemon';
import { lineFinal } from '../utils/pokemon/evolution-lines';
import { formatTimeHM, formatTimeFull, parseTime, parseGameTime, formatDate, parseDate } from '../utils/time';

const props = defineProps<{
    visible: boolean
}>();

defineEmits<{
    close: []
}>();

const GAMETIME_PATTERN = "(-1)|(([1-9]\\d*|0)(:\\d\\d){1,2})";
const REALTIME_PATTERN = "([1-9]\\d*|0)(:\\d\\d){1,2}(\\.\\d\\d)?";


const tierlist = useTierlist();
const attemptIndex = ref(0);
const maxAttemptIndex = ref(0);
const tags = ref([] as string[]);

// Calculate centered position for the window
const centeredPosition = computed(() => {
    const windowWidth = 400;
    const windowHeight = 500; // Use consistent height for centering
    
    const x = (window.innerWidth - windowWidth) / 2;
    const y = (window.innerHeight - windowHeight) / 2;
    
    return { x, y };
});

const pokemon = ref("");
const finished = ref(true);
const gametime = ref("0:00");
const realtime = ref("0:00:00.00");
const level = ref("-1");
const resets = ref("-1");
const blackouts = ref("-1");

const numAttempts = ref("-1");
const numFinishes = ref("-1");
const releasedate = ref("1970-01-01");
/** Stage the entry shows; '' is its line's highest stage. */
const finalForm = ref("");

/**
 * Stages the entry can show: every stage of the assigned lines it's part of, so an Eevee
 * entry can pick any of the Eeveelutions assigned. Empty when it isn't in a line.
 */
const finalFormOptions = computed(() => {
    const species = getSpeciesRootName(pokemon.value);
    const names = new Set<string>();
    for (const line of tierlist.rosterLines) {
        if (line.includes(species)) line.forEach(n => names.add(n));
    }
    return [...names];
});

/** What "Highest stage" means for this entry, ignoring its override (same pick as the store). */
const defaultFinalForm = computed(() => {
    const species = getSpeciesRootName(pokemon.value);
    const lines = tierlist.rosterLines;
    const line = lines.find(l => lineFinal(l) === species) ?? lines.find(l => l.includes(species));
    return line ? lineFinal(line) : null;
});

function populateData() {
    const activeTierlist = tierlist.activeTierlist;
    const entry = activeTierlist.entries[tierlist.activePkmn];

    if (entry === undefined) {
        pokemon.value = "";
        attemptIndex.value = 0;
        maxAttemptIndex.value = 0;
        return;
    }

    if (tierlist.activePkmn !== pokemon.value) {
        pokemon.value = tierlist.activePkmn;
        attemptIndex.value = 0;
        renameTo.value = "";
    }
    maxAttemptIndex.value = entry.attempts.length;

    numAttempts.value = entry.numAttempts.toString() ?? "-1";
    numFinishes.value = entry.numFinishes.toString() ?? "-1";
    tags.value = entry.tags ?? [];
    finalForm.value = entry.finalForm ?? "";

    // An entry with no runs left still shows, so it can be renamed or deleted.
    if (entry.attempts.length === 0) return;

    const attempt = entry.attempts[attemptIndex.value] ?? {
        finished: false,
        gametime: -1,
        realtime: -1,
        level: -1,
        resets: -1,
        blackouts: -1
    };

    releasedate.value = formatDate(attempt.releasedate);
    finished.value = attempt.finished === 1;
    gametime.value = formatTimeHM(attempt.gametime);
    realtime.value = formatTimeFull(attempt.realtime);
    level.value = attempt.level.toString();
    resets.value = attempt.resets.toString();
    blackouts.value = attempt.blackouts.toString();
}

watch([() => tierlist.activePkmn, attemptIndex], populateData);

// ── Whole entries: pick any (also ones with no runs), rename, merge, delete ──

/** Every entry in the list, sorted; ones with no runs aren't on the graphic, so this is the only way to reach them. */
const entryNames = computed(() => Object.keys(tierlist.activeTierlist.entries ?? {}).sort((a, b) => a.localeCompare(b)));
const runCount = (name: string) => tierlist.activeTierlist.entries[name]?.attempts.length ?? 0;
const nameSuggestions = computed(() => [...new Set([...entryNames.value, ...pokemonNames])]);

const renameTo = ref("");

/** Where a rename lands: an existing entry with that name (however spelled), else the name's usual spelling. */
const renameTarget = computed(() => {
    const typed = renameTo.value.trim();
    if (!typed) return "";
    const existing = findEntryName(typed, tierlist.activeTierlist.entries);
    // Same entry under another spelling ("Shaymin-sky" -> "Shaymin-Sky"): a plain rename.
    if (existing === pokemon.value) return typed in tierlist.activeTierlist.entries ? existing : findPokemonName(typed);
    return existing;
});
const renameMerges = computed(() => !!renameTarget.value && renameTarget.value !== pokemon.value
    && renameTarget.value in tierlist.activeTierlist.entries);

function selectEntry(name: string) {
    tierlist.activePkmn = name;
}

function renameEntry() {
    const entries = tierlist.activeTierlist.entries;
    const from = pokemon.value;
    const to = renameTarget.value;
    const source = entries[from];
    if (!source || !to || to === from) return;

    if (to in entries) {
        const target = entries[to];
        const n = source.attempts.length;
        if (!confirm(`Move ${n} run${n === 1 ? "" : "s"} from "${from}" into "${to}" and remove "${from}"?`)) return;
        target.attempts.push(...source.attempts);
        target.attempts.sort((a, b) => (a.releasedate ?? 0) - (b.releasedate ?? 0));
        target.tags = [...new Set([...(target.tags ?? []), ...(source.tags ?? [])])];
        const add = (a: number, b: number) => Math.max(a, 0) + Math.max(b, 0);
        target.numAttempts = add(target.numAttempts, source.numAttempts);
        target.numFinishes = add(target.numFinishes, source.numFinishes);
        target.finalForm ??= source.finalForm;
    } else {
        entries[to] = source;
    }
    delete entries[from];
    renameTo.value = "";
    pokemon.value = "";
    tierlist.activePkmn = to;
}

function deleteEntry() {
    const entries = tierlist.activeTierlist.entries;
    const name = pokemon.value;
    if (!(name in entries)) return;
    const n = runCount(name);
    if (!confirm(`Delete "${name}"${n ? ` and its ${n} run${n === 1 ? "" : "s"}` : ""}?`)) return;
    delete entries[name];
    tierlist.activePkmn = "";
}

// Watch for when the window becomes visible to populate data immediately
watch(() => props.visible, (visible) => {
    if (visible) {
        populateData();
    }
});

function incIndex() {
    attemptIndex.value = Math.min(attemptIndex.value + 1, maxAttemptIndex.value - 1);
}
function decIndex() {
    attemptIndex.value = Math.max(attemptIndex.value - 1, 0);
}

function updateMetric() {
    const gametimeRegex = new RegExp("^" + GAMETIME_PATTERN + "$");
    const realtimeRegex = new RegExp("^" + REALTIME_PATTERN + "$");

    if (!gametimeRegex.test(gametime.value)) {
        alert("Invalid game time format");
        return;
    }
    if (!realtimeRegex.test(realtime.value)) {
        alert("Invalid real time format");
        return;
    }

    const activeTierlist = tierlist.activeTierlist;
    const entry = activeTierlist.entries[pokemon.value];

    if (entry === undefined) {
        console.error("Entry not found", pokemon.value);
        return;
    }

    entry.numAttempts = parseInt(numAttempts.value);
    entry.numFinishes = parseInt(numFinishes.value);
    entry.tags = tags.value.slice();
    if (finalForm.value) entry.finalForm = finalForm.value;
    else delete entry.finalForm;

    const attempt = entry.attempts[attemptIndex.value];

    if (attempt === undefined) {
        console.error("Attempt not found", pokemon.value, attemptIndex.value);
        return;
    }

    attempt.releasedate = parseDate(releasedate.value);
    attempt.finished = finished.value ? 1 : 0;
    attempt.gametime = parseGameTime(gametime.value);
    attempt.realtime = parseTime(realtime.value);
    attempt.level = parseInt(level.value);
    attempt.resets = parseInt(resets.value);
    attempt.blackouts = parseInt(blackouts.value);
}

function deleteRun() {
    if (!confirm("Would you really like to delete this run's data?")) {
        return;
    }

    const activeTierlist = tierlist.activeTierlist;
    const entry = activeTierlist.entries[pokemon.value];

    if (entry === undefined) {
        console.error("Entry not found", pokemon.value);
        return;
    }

    // Remove the attempt at the current index
    entry.attempts.splice(attemptIndex.value, 1);
    
    // Update maxAttemptIndex
    maxAttemptIndex.value = entry.attempts.length;
    
    // Adjust attemptIndex if needed (if we deleted the last item, move back)
    if (attemptIndex.value >= maxAttemptIndex.value) {
        attemptIndex.value = maxAttemptIndex.value > 0 ? maxAttemptIndex.value - 1 : 0;
    }
    
    // Repopulate the form with the new current attempt (or show empty state if no attempts left)
    populateData();
}
</script>


<template>
    <Window title="Edit Metrics" :visible="visible" :width="400" @close="$emit('close')" :custom-position="centeredPosition">
        <div class="entry-picker">
            <select :value="pokemon" @change="selectEntry(($event.target as HTMLSelectElement).value)" title="Every entry in this list, including ones with no runs">
                <option value="" disabled>Choose an entry…</option>
                <option v-for="name in entryNames" :key="name" :value="name">
                    {{ name }}{{ runCount(name) ? '' : ' (no runs)' }}
                </option>
            </select>
        </div>
        <div v-if="pokemon" class="entry-tools">
            <input
                v-model="renameTo"
                list="edit-metric-names"
                :placeholder="`Rename or merge ${pokemon} into…`"
                @keydown.enter="renameEntry()"
            />
            <datalist id="edit-metric-names">
                <option v-for="name in nameSuggestions" :key="name" :value="name" />
            </datalist>
            <button :disabled="!renameTarget || renameTarget === pokemon" @click="renameEntry()">
                {{ renameMerges ? 'Merge' : 'Rename' }}
            </button>
            <button class="delete-btn" @click="deleteEntry()" title="Delete this whole entry">Delete entry</button>
        </div>
        <p v-if="pokemon && renameTarget && renameTarget !== pokemon" class="entry-note">
            <template v-if="renameMerges">Moves every run into the existing "{{ renameTarget }}".</template>
            <template v-else>Renames to "{{ renameTarget }}".</template>
        </p>
        <div v-if="!pokemon" style="width: 100%; text-align: center; padding: 20px;">
            Select a Pokemon to edit metrics
        </div>
        <div v-else-if="maxAttemptIndex == 0" style="width: 100%; text-align: center; padding: 20px;">
            {{ pokemon }} has no runs. Rename it, merge it into another entry or delete it.
        </div>
        <table v-else>
            <tbody>
            <tr><td colspan="2" >{{ pokemon }}<template v-if="tierlist.getDisplayPokemon(pokemon) !== pokemon"> (shown as {{ tierlist.getDisplayPokemon(pokemon) }})</template></td></tr>

            <tr><td colspan="2" height="14px"></td></tr>

            <tr>
                <td><label for="edit_metric_x1"># of Attempts</label></td>
                <td><input id="edit_metric_x1" type="number" v-model="numAttempts" min="0"/></td>
            </tr>
            <tr>
                <td><label for="edit_metric_x2"># of Finished</label></td>
                <td><input id="edit_metric_x2" type="number" v-model="numFinishes" min="0"/></td>
            </tr>
            <tr>
                <td><label for="edit_metric_x3">Tags</label></td>
                <td><DropdownSelect v-model="tags" :options="tierlist.activeTagList" :allow-other="true"/></td>
            </tr>
            <tr v-if="finalFormOptions.length || finalForm">
                <td><label for="edit_metric_x4" title="The stage this run ended on, shown in the tierlist">Final Form</label></td>
                <td>
                    <select id="edit_metric_x4" v-model="finalForm">
                        <option value="">Highest stage{{ defaultFinalForm ? ` (${defaultFinalForm})` : '' }}</option>
                        <option v-for="name in finalFormOptions" :key="name" :value="name">{{ name }}</option>
                        <option v-if="finalForm && !finalFormOptions.includes(finalForm)" :value="finalForm">{{ finalForm }}</option>
                    </select>
                </td>
            </tr>

            <tr><td colspan="2" height="14px"></td></tr>

            <tr>
                <td><label for="edit_metric_x0">Release Date</label></td>
                <td><EntryInput id="edit_metric_x0" kind="date" v-model="releasedate"/></td>
            </tr>
            <tr>
                <td><label for="edit_metric_a">Finished</label></td>
                <td><input id="edit_metric_a" type="checkbox" v-model="finished"/></td>
            </tr>
            <tr>
                <td><label for="edit_metric_b">Game Time</label></td>
                <td><EntryInput id="edit_metric_b" kind="gametime" v-model="gametime"/></td>
            </tr>
            <tr>
                <td><label for="edit_metric_c">Real Time</label></td>
                <td><EntryInput id="edit_metric_c" kind="realtime" v-model="realtime"/></td>
            </tr>
            <tr>
                <td><label for="edit_metric_d">Level</label></td>
                <td><input id="edit_metric_d" type="number" v-model="level" min="-1" max="100"/></td>
            </tr>
            <tr>
                <td><label for="edit_metric_e">Resets</label></td>
                <td><input id="edit_metric_e" type="number" v-model="resets" min="-1"/></td>
            </tr>
            <tr>
                <td><label for="edit_metric_g">Blackouts</label></td>
                <td><input id="edit_metric_g" type="number" v-model="blackouts" min="-1"/></td>
            </tr>

            <tr><td colspan="2" height="14px"></td></tr>

            <tr>
                <td>
                    <button @click="decIndex()">&lt;</button>
                    {{ attemptIndex+1 }}/{{ maxAttemptIndex }}
                    <button @click="incIndex()">&gt;</button>
                    <button class="delete-btn" @click="deleteRun()" title="Delete this run">🗑</button>
                </td>
                <td><button class="sumbit" @click="updateMetric()">Update</button></td>
            </tr>
            </tbody>
        </table>
    </Window>
</template>


<style scoped>
table {
    width: 100%;
}
tr td:nth-child(1)[colspan="2"] {
    text-align: center;
}
tr td:nth-child(2) {
    padding-left: 20px;
    padding-block: 4px;
    text-align: center;
}
input, select {
    padding: 5px 10px;
    height: 30px;
    width: 100%;
}
button {

    padding: 5px 5px;
    height: 30px;
}
button.sumbit {

    padding: 5px 10px;
    height: 30px;
    width: 100%;
}
button.delete-btn {
    padding: 5px 8px;
    height: 30px;
    margin-left: 5px;
    background-color: #d32f2f;
    color: white;
    border: 1px solid #b71c1c;
    cursor: pointer;
}
button.delete-btn:hover {
    background-color: #b71c1c;
}
.entry-picker {
    margin-bottom: 6px;
}
.entry-tools {
    display: flex;
    gap: 5px;
    align-items: center;
}
.entry-tools input {
    flex: 1;
    min-width: 0;
}
.entry-tools button {
    white-space: nowrap;
    margin-left: 0;
}
.entry-note {
    margin: 4px 0 0;
    font-size: 12px;
    opacity: 0.75;
}
input:invalid {
    background-color: #f004;
}
</style>
