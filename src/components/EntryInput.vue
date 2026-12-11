<script setup lang="ts">
/**
 * A real time, game time or date box you fill by typing digits (rules in utils/entry-format.ts):
 * click it and type "12345" for 1:23:45, "432" for 4:32, "20261212" for 2026-12-12.
 *
 * Clicking selects the whole value, so the first key replaces it. While you type, the box shows
 * the value forming; every time it holds a complete value it updates the model. Leaving the box
 * (or Enter) settles it; if what you typed isn't complete, the box goes back to its value.
 * Keys that can't go in a box of this kind are ignored, never reported as errors.
 */
import { computed, nextTick, ref } from 'vue';
import { appendTyped, entryDisplay, entryValue, ENTRY_PLACEHOLDER, type EntryKind } from '../utils/entry-format';

const props = defineProps<{
    kind: EntryKind
    modelValue: string
    placeholder?: string
}>();

const emit = defineEmits<{
    'update:modelValue': [value: string]
    /** The settled value, when you leave the box or press Enter after changing it. */
    commit: [value: string]
}>();

const input = ref<HTMLInputElement | null>(null);
/** What you've typed since focusing, or null when you aren't typing in it. */
const buffer = ref<string | null>(null);
/** The next key replaces the value (set on focus, as the whole value is selected). */
let replaceNext = false;
let changed = false;

const shown = computed(() => (buffer.value === null ? props.modelValue : entryDisplay(props.kind, buffer.value)));

function caretToEnd() {
    nextTick(() => {
        const el = input.value;
        if (el && document.activeElement === el) el.setSelectionRange(el.value.length, el.value.length);
    });
}

function wholeValueSelected(): boolean {
    const el = input.value;
    return !!el && el.value.length > 0 && el.selectionStart === 0 && el.selectionEnd === el.value.length;
}

function onFocus() {
    replaceNext = true;
    changed = false;
    // After the click's mouseup, which would otherwise drop the selection.
    setTimeout(() => {
        if (document.activeElement === input.value) input.value?.select();
    });
}

function setBuffer(next: string) {
    buffer.value = next;
    changed = true;
    const value = entryValue(props.kind, next);
    if (value !== null && value !== props.modelValue) emit('update:modelValue', value);
    caretToEnd();
}

function onBeforeInput(e: Event) {
    const event = e as InputEvent;
    event.preventDefault();
    const replace = replaceNext || wholeValueSelected() || buffer.value === null;
    replaceNext = false;
    const current = replace ? '' : buffer.value ?? '';

    switch (event.inputType) {
        case 'insertText':
        case 'insertReplacementText':
        case 'insertFromPaste':
        case 'insertFromDrop': {
            const text = event.data ?? event.dataTransfer?.getData('text/plain') ?? '';
            setBuffer(appendTyped(props.kind, current, text));
            break;
        }
        case 'deleteContentBackward':
        case 'deleteContentForward':
            setBuffer(replace ? '' : current.slice(0, -1));
            break;
        case 'deleteWordBackward':
        case 'deleteWordForward':
        case 'deleteByCut':
        case 'deleteContent':
            setBuffer('');
            break;
    }
}

/** Settles the box: shows the stored value again, formatted. */
function settle() {
    if (buffer.value === null) return;
    const value = entryValue(props.kind, buffer.value);
    buffer.value = null;
    if (value !== null && changed) {
        if (value !== props.modelValue) emit('update:modelValue', value);
        emit('commit', value);
    }
    changed = false;
}

function onKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
        settle();
        replaceNext = true;
        nextTick(() => input.value?.select());
    } else if (event.key === 'Escape') {
        buffer.value = null;
        changed = false;
    }
}
</script>

<template>
    <input
        ref="input"
        type="text"
        class="entry-input"
        inputmode="numeric"
        autocomplete="off"
        spellcheck="false"
        :value="shown"
        :placeholder="placeholder ?? ENTRY_PLACEHOLDER[kind]"
        @focus="onFocus"
        @blur="settle"
        @beforeinput="onBeforeInput"
        @keydown="onKeydown"
    />
</template>

<style scoped>
.entry-input {
    font-variant-numeric: tabular-nums;
}
</style>
