<script setup lang="ts">
import { ref, watch, nextTick, computed } from 'vue';
import { onClickOutside } from '@vueuse/core';
import EntryInput from './EntryInput.vue';
import { useTierlist } from '../store';
import { orderFromPaste, type PastedLine } from '../utils/order-paste';

const props = defineProps<{
    visible: boolean
    /** Date the tierlist is currently being viewed on; pre-fills Date 1. */
    date1: string
}>();

export type ChangeAnimationExport = {
    date1: string
    date2: string
    /** 'sequence' = one video per Pokémon plus stills; 'single' = everything fades in at once. */
    mode: 'sequence' | 'single'
    /** Reveal order for the sequence (first video first). */
    order: string[]
};

const emit = defineEmits<{
    close: []
    export: [payload: ChangeAnimationExport]
}>();

const tierlist = useTierlist();

const popupRef = ref<HTMLDivElement>();
const startDate = ref<string>(props.date1);
const endDate = ref<string>(nextDay(props.date1));
const view = ref<'dates' | 'order'>('dates');

/** YYYY-MM-DD string for the day after `date`; UTC math avoids DST/timezone off-by-one. */
function nextDay(date: string): string {
    const d = new Date(`${date}T00:00:00Z`);
    if (isNaN(d.getTime())) return date;
    d.setUTCDate(d.getUTCDate() + 1);
    return d.toISOString().slice(0, 10);
}

// Pokémon whose result changes between the two dates, worst result first.
const defaultOrder = computed(() => {
    if (!props.visible || !startDate.value || !endDate.value) return [];
    return tierlist.featuredBetween(startDate.value, endDate.value);
});

// A user-chosen order, kept only while it still covers exactly the detected Pokémon.
const customOrder = ref<string[] | null>(null);
const order = computed(() => {
    const custom = customOrder.value;
    const detected = defaultOrder.value;
    if (custom && custom.length === detected.length && detected.every(n => custom.includes(n))) return custom;
    return detected;
});
const isCustomOrder = computed(() => order.value !== defaultOrder.value);

// ── Pasted order ──
// One species per line; the list follows the pasted order and Pokémon the paste leaves
// out go to the end, highlighted. Kept between openings, so closing by accident loses nothing.
const pasteText = ref('');
const paste = computed(() => orderFromPaste(
    pasteText.value,
    defaultOrder.value,
    Object.keys(tierlist.activeTierlist.entries ?? {}),
));
const hasPaste = computed(() => paste.value.lines.some(l => l.match));
const forgottenSet = computed(() => new Set(hasPaste.value ? paste.value.forgotten : []));
const problemLines = computed(() => paste.value.lines.filter(l => l.kind !== 'exact'));

function applyPaste() {
    customOrder.value = hasPaste.value ? paste.value.order : null;
}
// Typing or pasting reorders straight away; dragging afterwards still works.
watch([pasteText, defaultOrder], applyPaste);

function fillPasteFromOrder() {
    pasteText.value = order.value.join('\n');
}

function lineNote(line: PastedLine): string {
    switch (line.kind) {
        case 'species': return `→ ${line.match}`;
        case 'guess': return `→ ${line.match} (guessed)`;
        case 'duplicate': return `already listed (${line.match})`;
        case 'other': return 'not changing between these dates';
        case 'unknown': return 'no match';
        default: return '';
    }
}

// Re-seed the fields each time the modal opens so Date 1 reflects the current view.
watch(() => props.visible, async (visible) => {
    if (visible) {
        startDate.value = props.date1;
        endDate.value = nextDay(props.date1);
        customOrder.value = null;
        applyPaste();
        view.value = 'dates';
        await nextTick();
        popupRef.value?.focus();
    }
});

onClickOutside(popupRef, () => {
    if (props.visible) emit('close');
});

function handleKeydown(e: KeyboardEvent) {
    if (e.key === 'Escape') {
        if (view.value === 'order') view.value = 'dates';
        else emit('close');
        e.preventDefault();
    }
}

function doExport(mode: 'sequence' | 'single') {
    if (!startDate.value || !endDate.value) return;
    emit('export', { date1: startDate.value, date2: endDate.value, mode, order: [...order.value] });
}

// ── Order editing ──

function move(from: number, to: number) {
    const list = [...order.value];
    if (to < 0 || to >= list.length || from === to) return;
    const [name] = list.splice(from, 1);
    list.splice(to, 0, name);
    customOrder.value = list;
}

const dragIndex = ref<number | null>(null);
const dropIndex = ref<number | null>(null);

function onDragStart(e: DragEvent, i: number) {
    dragIndex.value = i;
    e.dataTransfer?.setData('text/plain', String(i));
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
}

function onDragOver(e: DragEvent, i: number) {
    if (dragIndex.value === null) return;
    e.preventDefault();
    dropIndex.value = i;
}

function onDrop(i: number) {
    if (dragIndex.value !== null) move(dragIndex.value, i);
    dragIndex.value = null;
    dropIndex.value = null;
}

function onDragEnd() {
    dragIndex.value = null;
    dropIndex.value = null;
}

function onDragLeaveList(e: DragEvent) {
    if (!(e.currentTarget as HTMLElement).contains(e.relatedTarget as Node)) dropIndex.value = null;
}
</script>

<template>
    <div v-if="visible" class="quick-calendar-overlay">
        <div
            ref="popupRef"
            class="change-anim-popup"
            :class="{ wide: view === 'order' }"
            @keydown="handleKeydown"
            tabindex="0"
        >
            <div class="change-anim-header">
                <span>{{ view === 'order' ? 'Change Export Order' : 'Export Change Animation' }}</span>
                <button class="close-button" @click="$emit('close')" title="Close">×</button>
            </div>

            <div v-if="view === 'dates'" class="change-anim-content">
                <p class="hint">
                    Animate the tierlist morphing from its state on Date 1 to its state on Date 2.
                </p>
                <div class="date-field">
                    <label for="cae-date1">Date 1 (from)</label>
                    <EntryInput id="cae-date1" kind="date" v-model="startDate" class="date-input" />
                </div>
                <div class="date-field">
                    <label for="cae-date2">Date 2 (to)</label>
                    <EntryInput id="cae-date2" kind="date" v-model="endDate" class="date-input" />
                </div>

                <div class="sequence-summary">
                    <div class="sequence-summary-header">
                        <span>Reveal order{{ isCustomOrder ? ' (custom)' : ' (worst → best)' }}</span>
                        <button
                            class="link-button"
                            :disabled="order.length < 2"
                            @click="view = 'order'"
                        >Change order…</button>
                    </div>
                    <ol v-if="order.length > 0" class="sequence-list">
                        <li v-for="name in order" :key="name" :class="{ forgotten: forgottenSet.has(name) }">{{ name }}</li>
                    </ol>
                    <p v-if="forgottenSet.size" class="hint warn">
                        {{ forgottenSet.size }} not in your pasted list (put at the end).
                    </p>
                    <p v-else class="hint">No Pokémon change between these dates.</p>
                </div>

                <p class="hint">
                    <b>Export Sequence</b> asks for a folder and saves one video per Pokémon, a still
                    before the first reveal, highlight stills (the Pokémon, one rank below, one rank
                    above) after each reveal, and a still per type among the revealed Pokémon. The
                    view is left on Date 2.
                </p>

                <div class="actions">
                    <button class="btn btn-secondary" @click="$emit('close')">Cancel</button>
                    <button
                        class="btn btn-secondary"
                        :disabled="!startDate || !endDate"
                        title="One video with every change animated at once"
                        @click="doExport('single')"
                    >Single Video</button>
                    <button
                        class="btn btn-primary"
                        :disabled="!startDate || !endDate || order.length === 0"
                        @click="doExport('sequence')"
                    >Export Sequence</button>
                </div>
            </div>

            <div v-else class="change-anim-content order-view">
                <div class="order-columns">
                    <div class="paste-column">
                        <label for="cae-paste" class="column-label">Paste an order</label>
                        <textarea
                            id="cae-paste"
                            v-model="pasteText"
                            class="paste-box"
                            spellcheck="false"
                            placeholder="One species per line, first reveal first.&#10;&#10;Pikachu&#10;Typhlosion&#10;Porygon-Z&#10;…"
                        ></textarea>
                        <div class="paste-tools">
                            <button class="link-button" :disabled="order.length === 0" @click="fillPasteFromOrder">Fill with current order</button>
                            <button class="link-button" :disabled="!pasteText" @click="pasteText = ''">Clear</button>
                        </div>
                        <ul v-if="problemLines.length" class="paste-problems">
                            <li v-for="(line, i) in problemLines" :key="i" :class="line.kind">
                                <span class="problem-text">{{ line.text }}</span>
                                <span class="problem-note">{{ lineNote(line) }}</span>
                            </li>
                        </ul>
                        <p class="hint small">
                            Numbers, bullets and spreadsheet columns are ignored; spelling and
                            punctuation needn't be exact.
                        </p>
                    </div>

                    <div class="list-column">
                        <div class="column-label">
                            Reveal order
                            <span v-if="forgottenSet.size" class="forgotten-count">
                                · {{ forgottenSet.size }} missing from your list
                            </span>
                        </div>
                        <ol class="order-list" @dragleave="onDragLeaveList">
                            <li
                                v-for="(name, i) in order"
                                :key="name"
                                class="order-item"
                                :class="{
                                    dragging: dragIndex === i,
                                    'drop-above': dropIndex === i && dragIndex !== null && dragIndex > i,
                                    'drop-below': dropIndex === i && dragIndex !== null && dragIndex < i,
                                    forgotten: forgottenSet.has(name),
                                }"
                                :title="forgottenSet.has(name) ? 'Not in your pasted list' : ''"
                                draggable="true"
                                @dragstart="onDragStart($event, i)"
                                @dragover="onDragOver($event, i)"
                                @drop.prevent="onDrop(i)"
                                @dragend="onDragEnd"
                            >
                                <span class="order-index">{{ i + 1 }}</span>
                                <span class="order-name">{{ name }}</span>
                                <span class="row-buttons">
                                    <button class="arrow-button" :disabled="i === 0" title="Move to top" @click="move(i, 0)">⤒</button>
                                    <button class="arrow-button" :disabled="i === 0" title="Move up" @click="move(i, i - 1)">▲</button>
                                    <button class="arrow-button" :disabled="i === order.length - 1" title="Move down" @click="move(i, i + 1)">▼</button>
                                    <button class="arrow-button" :disabled="i === order.length - 1" title="Move to bottom" @click="move(i, order.length - 1)">⤓</button>
                                </span>
                            </li>
                        </ol>
                    </div>
                </div>
                <div class="actions">
                    <button
                        class="btn btn-secondary"
                        :disabled="!isCustomOrder"
                        @click="customOrder = null"
                    >Reset (worst → best)</button>
                    <button class="btn btn-primary" @click="view = 'dates'">Done</button>
                </div>
            </div>
        </div>
    </div>
</template>

<style scoped>
.quick-calendar-overlay {
    position: fixed;
    inset: 0;
    background-color: rgba(0, 0, 0, 0.5);
    display: flex;
    justify-content: center;
    align-items: center;
    z-index: 1000;
    backdrop-filter: blur(2px);
}

.change-anim-popup.wide {
    max-width: min(820px, 94vw);
    width: min(820px, 94vw);
}

.change-anim-popup {
    background-color: #2a2a2a;
    border: 1px solid #444;
    border-radius: 8px;
    box-shadow: 0 10px 25px rgba(0, 0, 0, 0.5);
    min-width: 340px;
    max-width: 440px;
    animation: popup-enter 0.2s ease-out;
    outline: none;
}

@keyframes popup-enter {
    from { opacity: 0; transform: scale(0.9) translateY(-10px); }
    to { opacity: 1; transform: scale(1) translateY(0); }
}

.change-anim-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    padding: 12px 16px;
    border-bottom: 1px solid #444;
    background-color: #333;
    border-radius: 8px 8px 0 0;
}

.change-anim-header span {
    font-weight: bold;
    color: #fff;
}

.close-button {
    background: none;
    border: none;
    color: #ccc;
    font-size: 20px;
    cursor: pointer;
    padding: 0;
    width: 24px;
    height: 24px;
    display: flex;
    align-items: center;
    justify-content: center;
    border-radius: 4px;
    transition: background-color 0.2s;
}

.close-button:hover {
    background-color: #444;
    color: #fff;
}

.change-anim-content {
    padding: 16px;
    display: flex;
    flex-direction: column;
    gap: 14px;
}

.hint {
    margin: 0;
    color: #aaa;
    font-size: 13px;
    line-height: 1.4;
}

.date-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
}

.date-field label {
    color: #ccc;
    font-size: 14px;
    font-weight: 500;
}

.date-input {
    padding: 8px 12px;
    background-color: #1a1a1a;
    border: 1px solid #444;
    border-radius: 4px;
    color: #fff;
    font-size: 14px;
    outline: none;
    transition: border-color 0.2s;
    color-scheme: dark;
}

.date-input:focus {
    border-color: #007acc;
}

.sequence-summary {
    display: flex;
    flex-direction: column;
    gap: 6px;
    padding: 10px 12px;
    background-color: #1f1f1f;
    border: 1px solid #3a3a3a;
    border-radius: 4px;
}

.sequence-summary-header {
    display: flex;
    justify-content: space-between;
    align-items: center;
    color: #ccc;
    font-size: 14px;
    font-weight: 500;
}

.sequence-list {
    margin: 0;
    padding-left: 22px;
    color: #eee;
    font-size: 14px;
    line-height: 1.5;
    max-height: 160px;
    overflow-y: auto;
}

.link-button {
    background: none;
    border: none;
    color: #4aa8ff;
    font-size: 13px;
    cursor: pointer;
    padding: 0;
}

.link-button:hover:not(:disabled) {
    text-decoration: underline;
}

.link-button:disabled {
    color: #666;
    cursor: not-allowed;
}

.sequence-list li.forgotten,
.order-item.forgotten .order-name {
    color: #f0b44c;
}

.hint.warn { color: #f0b44c; }
.hint.small { font-size: 12px; }

.order-columns {
    display: grid;
    grid-template-columns: 1fr 1.15fr;
    gap: 16px;
    min-height: 0;
}

.paste-column, .list-column {
    display: flex;
    flex-direction: column;
    gap: 6px;
    min-width: 0;
}

.column-label {
    color: #ccc;
    font-size: 13px;
    font-weight: 500;
}

.forgotten-count {
    color: #f0b44c;
    font-weight: normal;
}

.paste-box {
    height: 260px;
    resize: vertical;
    padding: 8px 10px;
    background-color: #1a1a1a;
    border: 1px solid #444;
    border-radius: 4px;
    color: #fff;
    font: 13px/1.45 Consolas, 'Courier New', monospace;
    outline: none;
}

.paste-box:focus { border-color: #007acc; }

.paste-tools {
    display: flex;
    justify-content: space-between;
}

.paste-problems {
    list-style: none;
    margin: 0;
    padding: 6px 8px;
    max-height: 120px;
    overflow-y: auto;
    background-color: #1f1f1f;
    border: 1px solid #3a3a3a;
    border-radius: 4px;
    font-size: 12px;
    line-height: 1.5;
}

.paste-problems li { display: flex; gap: 8px; }
.problem-text { color: #eee; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.problem-note { color: #888; white-space: nowrap; }
.paste-problems .unknown .problem-note,
.paste-problems .other .problem-note { color: #ff7a7a; }
.paste-problems .guess .problem-note,
.paste-problems .duplicate .problem-note { color: #f0b44c; }

.order-list {
    list-style: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-direction: column;
    max-height: min(60vh, 520px);
    overflow-y: auto;
    border: 1px solid #3a3a3a;
    border-radius: 4px;
    background-color: #1f1f1f;
}

.order-item {
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 6px;
    border-top: 2px solid transparent;
    border-bottom: 2px solid transparent;
    color: #eee;
    font-size: 13px;
    line-height: 20px;
    cursor: grab;
}

.order-item:nth-child(even) { background-color: #242424; }
.order-item:hover { background-color: #2e2e2e; }
.order-item.forgotten { background-color: rgba(240, 180, 76, 0.12); }
.order-item.dragging { opacity: 0.4; }
.order-item.drop-above { border-top-color: #007acc; }
.order-item.drop-below { border-bottom-color: #007acc; }

.order-index {
    width: 22px;
    color: #888;
    text-align: right;
    font-variant-numeric: tabular-nums;
}

.order-name {
    flex: 1;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
}

.row-buttons {
    display: flex;
    gap: 2px;
    visibility: hidden;
}

.order-item:hover .row-buttons { visibility: visible; }

.arrow-button {
    background-color: #333;
    border: 1px solid #444;
    border-radius: 3px;
    color: #ccc;
    font-size: 10px;
    width: 20px;
    height: 18px;
    padding: 0;
    cursor: pointer;
}

.arrow-button:hover:not(:disabled) {
    background-color: #444;
    color: #fff;
}

.arrow-button:disabled {
    opacity: 0.3;
    cursor: not-allowed;
}

.actions {
    display: flex;
    justify-content: flex-end;
    gap: 8px;
    margin-top: 4px;
}

.btn {
    padding: 8px 16px;
    border-radius: 4px;
    border: 1px solid #444;
    cursor: pointer;
    font-size: 14px;
    transition: all 0.2s;
}

.btn-secondary {
    background-color: #333;
    color: #ccc;
}

.btn-secondary:hover:not(:disabled) {
    background-color: #444;
    color: #fff;
}

.btn-secondary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}

.btn-primary {
    background-color: #007acc;
    border-color: #007acc;
    color: #fff;
}

.btn-primary:hover:not(:disabled) {
    background-color: #0a8ae0;
}

.btn-primary:disabled {
    opacity: 0.5;
    cursor: not-allowed;
}
</style>
