<script setup lang="ts">
import { computed, onUnmounted, reactive, ref, nextTick, watch } from 'vue'
import PkmnImage from './PkmnImage.vue';
import MetricPopout from './MetricPopout.vue';
import UnrankedModal from './UnrankedModal.vue';
import { useGlobal, useTierlist, useFileExporter, CreditMode, useToast, useWorkspace, useReranking, RerankPhase, useContextMenu, type ContextMenuOptionArg } from '../store';
import { getBaseSpeciesName, isRankedApart } from '../utils/pokemon';
import { recordScrollAnimation } from '../utils/video-recorder';

const emit = defineEmits<{
    restoreContextMenu: []
}>();

// The main tierlist context-menu options, passed down so the per-tier right-click menu
// can show them alongside the scroll-animation options instead of replacing them.
const props = defineProps<{
    contextMenuOptions: ContextMenuOptionArg[]
}>();

const enum TierlistTierIndex {
    S = 0,
    A = 1,
    B = 2,
    C = 3,
    D = 4,
    E = 5,
    F = 6,
    Surge = 7,
    Bruno = 8,
    Impossible = 9,
}

const global = useGlobal();
const tierlist = useTierlist();
const fileexporter = useFileExporter();
const toast = useToast();
const workspace = useWorkspace();
const reranking = useReranking();
const contextMenu = useContextMenu();

// Track scroll state for each tier row
const tierScrollState = reactive<Record<number, { 
    left: number; 
    right: number; 
    canScroll: boolean;
    thumbLeft: number;
    thumbWidth: number;
}>>({}); 

// Store refs to tier row elements
const tierRowRefs = ref<Map<number, HTMLElement>>(new Map());

// Scroll-animation export: captured scroll positions of one tier (state 1 → state 2)
const scrollAnim = ref<{ tierIndex: number; state1: number | null; state2: number | null }>({
    tierIndex: -1,
    state1: null,
    state2: null,
});

// True while a scroll video is being captured — suppresses mouse hover effects (via the
// PkmnImage `no-hover` class) so a hovered Pokemon doesn't bleed into the recorded frames.
const captureActive = ref(false);

// Store observers for cleanup
const resizeObservers = new Map<number, ResizeObserver>();
const mutationObservers = new Map<number, MutationObserver>();

function handleScroll(event: Event, tierIndex: number) {
    const target = event.target as HTMLElement;
    updateScrollState(target, tierIndex);
}

function handleWheel(event: WheelEvent, tierIndex: number) {
    const element = tierRowRefs.value.get(tierIndex);
    if (!element) return;
    
    // Only handle if this tier can scroll
    if (!tierScrollState[tierIndex]?.canScroll) return;
    
    // Convert vertical wheel to horizontal scroll
    if (event.deltaY !== 0) {
        event.preventDefault();
        element.scrollLeft += event.deltaY * 4;
    }
}

function updateScrollState(element: HTMLElement | null, tierIndex: number) {
    if (!element) return;
    
    const scrollLeft = element.scrollLeft;
    const scrollWidth = element.scrollWidth;
    const clientWidth = element.clientWidth;
    const maxScroll = scrollWidth - clientWidth;
    
    // Calculate thumb position and size as percentages
    const thumbWidth = (clientWidth / scrollWidth) * 100;
    const thumbLeft = maxScroll > 0 ? (scrollLeft / maxScroll) * (100 - thumbWidth) : 0;
    
    tierScrollState[tierIndex] = {
        left: Math.min(scrollLeft / 60, 1), // Fade in over 60px of scroll
        right: Math.min((maxScroll - scrollLeft) / 60, 1), // Fade in over 60px from end
        canScroll: scrollWidth > clientWidth,
        thumbLeft,
        thumbWidth
    };
}

function observeImagesInElement(el: HTMLElement, tierIndex: number, resizeObserver: ResizeObserver) {
    const images = el.querySelectorAll('img');
    images.forEach(img => {
        resizeObserver.observe(img);
        // Also listen for load events on images
        if (!img.complete) {
            img.addEventListener('load', () => updateScrollState(el, tierIndex), { once: true });
        }
    });
}

function setTierRowRef(el: HTMLElement | null, tierIndex: number) {
    if (el) {
        // Only set up observer if this is a new element
        if (tierRowRefs.value.get(tierIndex) !== el) {
            // Clean up old observers if exists
            const oldResizeObserver = resizeObservers.get(tierIndex);
            if (oldResizeObserver) {
                oldResizeObserver.disconnect();
            }
            const oldMutationObserver = mutationObservers.get(tierIndex);
            if (oldMutationObserver) {
                oldMutationObserver.disconnect();
            }
            
            tierRowRefs.value.set(tierIndex, el);
            updateScrollState(el, tierIndex);
            
            // Create ResizeObserver that watches for size changes
            const resizeObserver = new ResizeObserver(() => {
                updateScrollState(el, tierIndex);
            });
            resizeObserver.observe(el);
            
            // Observe existing images
            observeImagesInElement(el, tierIndex, resizeObserver);
            
            // Create MutationObserver to detect when new children are added
            const mutationObserver = new MutationObserver((mutations) => {
                mutations.forEach(mutation => {
                    if (mutation.type === 'childList' && mutation.addedNodes.length > 0) {
                        // New nodes added, observe any new images
                        observeImagesInElement(el, tierIndex, resizeObserver);
                        updateScrollState(el, tierIndex);
                    }
                });
            });
            mutationObserver.observe(el, { childList: true, subtree: true });
            
            resizeObservers.set(tierIndex, resizeObserver);
            mutationObservers.set(tierIndex, mutationObserver);
        }
    }
}

// Scrollbar drag handling
let dragState: { tierIndex: number; startX: number; startScrollLeft: number } | null = null;

function startThumbDrag(event: MouseEvent, tierIndex: number) {
    const element = tierRowRefs.value.get(tierIndex);
    if (!element) return;
    
    // Disable smooth scrolling during drag for responsive feel
    element.style.scrollBehavior = 'auto';
    
    dragState = {
        tierIndex,
        startX: event.clientX,
        startScrollLeft: element.scrollLeft
    };
    
    document.addEventListener('mousemove', onDragMove);
    document.addEventListener('mouseup', onDragEnd);
}

function startScrollDrag(event: MouseEvent, tierIndex: number) {
    const element = tierRowRefs.value.get(tierIndex);
    if (!element) return;
    
    // Disable smooth scrolling during drag for responsive feel
    element.style.scrollBehavior = 'auto';
    
    const track = event.currentTarget as HTMLElement;
    const trackRect = track.getBoundingClientRect();
    const clickPosition = (event.clientX - trackRect.left) / trackRect.width;
    
    const scrollWidth = element.scrollWidth;
    const clientWidth = element.clientWidth;
    const maxScroll = scrollWidth - clientWidth;
    
    // Scroll to clicked position (centered on thumb)
    element.scrollLeft = clickPosition * maxScroll;
    
    // Also initiate drag mode so user can continue dragging after click
    dragState = {
        tierIndex,
        startX: event.clientX,
        startScrollLeft: element.scrollLeft
    };
    
    document.addEventListener('mousemove', onDragMove);
    document.addEventListener('mouseup', onDragEnd);
}

function onDragMove(event: MouseEvent) {
    if (!dragState) return;
    
    const element = tierRowRefs.value.get(dragState.tierIndex);
    if (!element) return;
    
    const deltaX = event.clientX - dragState.startX;
    const trackWidth = element.clientWidth - 20; // Account for track margins
    const scrollWidth = element.scrollWidth;
    const clientWidth = element.clientWidth;
    
    // Calculate thumb drag range (track width minus thumb width)
    // Thumb width ratio = clientWidth / scrollWidth
    const thumbDragRange = trackWidth * (1 - clientWidth / scrollWidth);
    const maxScroll = scrollWidth - clientWidth;
    
    // Convert pixel delta to scroll delta (1:1 mouse tracking with thumb)
    const scrollDelta = (deltaX / thumbDragRange) * maxScroll;
    element.scrollLeft = dragState.startScrollLeft + scrollDelta;
}

function onDragEnd() {
    // Restore smooth scrolling
    if (dragState) {
        const element = tierRowRefs.value.get(dragState.tierIndex);
        if (element) {
            element.style.scrollBehavior = 'smooth';
        }
    }
    
    dragState = null;
    document.removeEventListener('mousemove', onDragMove);
    document.removeEventListener('mouseup', onDragEnd);
}

// Force update all scroll states
function updateAllScrollStates() {
    tierRowRefs.value.forEach((el, index) => {
        updateScrollState(el, index);
    });
}

// Update scroll states when grouped entries change
watch(() => tierlist.groupedEntries, () => {
    nextTick(() => {
        updateAllScrollStates();
        // Also update after a short delay to catch image loads
        setTimeout(updateAllScrollStates, 100);
        setTimeout(updateAllScrollStates, 500);
    });
}, { deep: true });

// Also watch for active tierlist changes
watch(() => tierlist.activeTierlist, () => {
    nextTick(() => {
        updateAllScrollStates();
        setTimeout(updateAllScrollStates, 100);
        setTimeout(updateAllScrollStates, 500);
        setTimeout(updateAllScrollStates, 1000);
    });
}, { deep: true });

// Cleanup observers on unmount
onUnmounted(() => {
    resizeObservers.forEach(observer => observer.disconnect());
    resizeObservers.clear();
    mutationObservers.forEach(observer => observer.disconnect());
    mutationObservers.clear();
});

const tierData = computed(() => [
    { name: tierlist.activeTierlist.sTierLabel || "S" },
    { name: tierlist.activeTierlist.aTierLabel || "A" },
    { name: tierlist.activeTierlist.bTierLabel || "B" },
    { name: tierlist.activeTierlist.cTierLabel || "C" },
    { name: tierlist.activeTierlist.dTierLabel || "D" },
    { name: tierlist.activeTierlist.eTierLabel || "E" },
    { name: tierlist.activeTierlist.fTierLabel || "F" },
    { 
        name: tierlist.activeTierlist.surgeTierLabel || "Surge", 
        image: tierlist.activeTierlist.surgeTierImage || "./images/surge.png" 
    },
    { 
        name: tierlist.activeTierlist.brunoTierLabel || "Bruno", 
        image: tierlist.activeTierlist.brunoTierImage || "./images/bruno.png" 
    },
    { name: tierlist.activeTierlist.finalTierLabel || "Impossible",  }
]);

const data = computed(() => { 
    const rankedEntries = tierlist.activeFilteredAttempts.filter(entry => {
        // Exclude untracked entries
        if (entry.tags.includes("untracked")) return false;
        // Exclude alternative move entries and shiny runs (detected from the Pokemon name)
        if (isRankedApart(entry.pkmnName)) return false;
        return true;
    });
    // Count unique species (not forms) by extracting base species names. A counted total
    // (roster / pokedex) counts whole species, and an assigned evolutionary line counts
    // once, so X is counted the same way as Y.
    const speciesOf = tierlist.countedTotal ? tierlist.getRosterUnit : getBaseSpeciesName;
    const uniqueSpecies = new Set(rankedEntries.map(entry => speciesOf(entry.pkmnName)));
    // With a roster assigned, only its species count toward X, so X never exceeds Y.
    // Units on the graphic that aren't assigned are kept (unit -> first entry) for the modal.
    const roster = tierlist.rosterUnits;
    const unassigned = new Map<string, string>();
    if (roster) {
        for (const entry of rankedEntries) {
            const unit = speciesOf(entry.pkmnName);
            if (!roster.has(unit) && !unassigned.has(unit)) unassigned.set(unit, entry.pkmnName);
        }
        for (const species of uniqueSpecies) {
            if (!roster.has(species)) uniqueSpecies.delete(species);
        }
    }
    
    return {
        groups:      tierlist.groupedEntries, 
        total:       tierlist.countedTotal?.value ?? tierlist.activeTierlist.total[tierlist.activeTotalIndex], 
        totalRanked: uniqueSpecies.size,
        // Filtered roster units with no ranked entry, in roster order (null without a roster).
        unranked:    tierlist.filteredRosterUnits
            ? [...tierlist.filteredRosterUnits].filter(unit => !uniqueSpecies.has(unit))
            : null,
        // Ranked on the graphic but not among the assigned species, in graphic order.
        unassigned:  [...unassigned].map(([unit, pkmnName]) => ({ unit, pkmnName })),
        labels:      tierlist.labels,
        rankedLabel: tierlist.activeCategory === "first" ? "Ranked" : "Ranked", // TODO: change labels
    };
});

// Box art shown in the "ranked" area. Mirrors CartridgeIcon's path handling:
// convert absolute /images/... paths to relative ./images/... and encode spaces.
const boxArtSrc = computed(() => {
    const src = tierlist.activeTierlist.cartridgeImage || tierlist.activeTierlist.imageSource;
    if (!src) return undefined;
    const normalized = src.startsWith('/') ? '.' + src : src;
    return normalized.replace(/ /g, '%20');
});

function unselectAll() {
    tierlist.activePkmn = '';
    tierlist.activePrev = '';
    tierlist.selectedPkmn.clear();
    showRankedPopover.value = false;
}

onUnmounted(unselectAll)

// Ranked total popover state
const showRankedPopover = ref(false);
// With species assigned, clicking Ranked lists what is still to rank instead.
const showUnrankedModal = ref(false);

function onRankedClick() {
    if (tierlist.countedTotal?.source === 'roster') showUnrankedModal.value = true;
    else showRankedPopover.value = !showRankedPopover.value;
}
const newTotalInput = ref('');

function selectTotal(index: number) {
    tierlist.activeTotalIndex = index;
    showRankedPopover.value = false;
}

function addNewTotal() {
    const value = parseInt(newTotalInput.value);
    if (isNaN(value) || value < 0) return;
    tierlist.activeTierlist.total.push(value);
    tierlist.activeTotalIndex = tierlist.activeTierlist.total.length - 1;
    newTotalInput.value = '';
    showRankedPopover.value = false;
}

function removeTotal(index: number) {
    if (tierlist.activeTierlist.total.length <= 1) return;
    tierlist.activeTierlist.total.splice(index, 1);
    if (tierlist.activeTotalIndex >= tierlist.activeTierlist.total.length) {
        tierlist.activeTotalIndex = tierlist.activeTierlist.total.length - 1;
    }
}

// Threshold editing state
// Digits stored right-to-left: index 0 = sec ones, 1 = sec tens, 2 = min ones, 3 = min tens, 4 = hour ones, 5 = hour tens. Format HH:MM:SS
const editingThresholdIndex = ref<number | null>(null);
const editingThresholdOriginalValue = ref<number | null>(null);
const thresholdDigits = ref<number[]>([]);

// Format threshold digits as HH:MM:SS for display (colons inserted automatically)
const thresholdInputDisplay = computed(() => {
    const d = thresholdDigits.value;
    const pad = (n: number) => String(n).padStart(2, '0');
    const h = ((d[5] ?? 0) * 10) + (d[4] ?? 0);
    const m = ((d[3] ?? 0) * 10) + (d[2] ?? 0);
    const s = ((d[1] ?? 0) * 10) + (d[0] ?? 0);
    return `${h}:${pad(m)}:${pad(s)}`;
});

// Check if current metric supports H:MM:SS editing
const isTimeMetricEditable = computed(() => {
    const metric = tierlist.activeMetric;
    return metric === 'realtime' || metric === 'realtime_0';
});

// Convert digit array to ms
function thresholdDigitsToMs(digits: number[]): number {
    const d = digits;
    const h = ((d[5] ?? 0) * 10) + (d[4] ?? 0);
    const m = ((d[3] ?? 0) * 10) + (d[2] ?? 0);
    const s = ((d[1] ?? 0) * 10) + (d[0] ?? 0);
    return ((h * 60 + m) * 60 + s) * 1000;
}

// Start editing a threshold
function startEditingThreshold(tierIndex: number) {
    if (!isTimeMetricEditable.value) return;
    if (tierIndex === TierlistTierIndex.Impossible) return; // Can't edit "Can't Finish"
    
    const threshold = tierlist.activeThresholdList?.[tierlist.activeThresholdIndex]?.data;
    if (!threshold) return;
    
    let thresholdValue: number;
    if (tierIndex === TierlistTierIndex.Bruno) {
        // Bruno uses the Surge threshold value
        thresholdValue = threshold[TierlistTierIndex.Surge];
    } else {
        thresholdValue = threshold[tierIndex];
    }
    
    editingThresholdIndex.value = tierIndex;
    editingThresholdOriginalValue.value = thresholdValue;
    thresholdDigits.value = []; // Start empty (0:00:00) so user enters time from scratch
    
    // Auto-focus and select text on next tick
    nextTick(() => {
        const input = document.querySelector('.threshold-input') as HTMLInputElement;
        if (input) {
            input.focus();
            input.select();
        }
    });
}

// Cancel editing and revert to original value
function cancelEditingThreshold() {
    editingThresholdIndex.value = null;
    editingThresholdOriginalValue.value = null;
    thresholdDigits.value = [];
}

// Validate and save threshold value (in-memory only; written to file when user saves the tierlist)
function saveThresholdValue() {
    if (editingThresholdIndex.value === null) return;
    
    const tierIndex = editingThresholdIndex.value;
    const digits = thresholdDigits.value;
    
    // Clicked off without entering anything — revert to previous time
    if (digits.length === 0) {
        cancelEditingThreshold();
        return;
    }
    
    const newValue = thresholdDigitsToMs(digits);
    
    if (newValue < 0) {
        toast.addToast('Invalid time value.', 'error');
        cancelEditingThreshold();
        return;
    }
    
    const threshold = tierlist.activeThresholdList?.[tierlist.activeThresholdIndex]?.data;
    if (!threshold) {
        cancelEditingThreshold();
        return;
    }
    
    if (tierIndex === TierlistTierIndex.Bruno) {
        threshold[TierlistTierIndex.Surge] = newValue;
    } else {
        threshold[tierIndex] = newValue;
    }
    
    cancelEditingThreshold();
}

// Add a digit from the right (new digit at index 0 = rightmost, existing digits shift left/ to higher indices; max 6 digits)
function thresholdDigitsPush(digit: number) {
    const d = thresholdDigits.value;
    thresholdDigits.value = [digit, ...d].slice(0, 6);
}

// Remove rightmost digit (index 0)
function thresholdDigitsPop() {
    const d = thresholdDigits.value;
    if (d.length > 0) {
        thresholdDigits.value = d.slice(1);
    }
}

// Handle input keydown: digits fill right-to-left; Backspace removes rightmost; colons not needed
function handleThresholdInputKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
        event.preventDefault();
        saveThresholdValue();
        return;
    }
    if (event.key === 'Escape') {
        event.preventDefault();
        cancelEditingThreshold();
        return;
    }
    if (event.key === 'Backspace') {
        event.preventDefault();
        thresholdDigitsPop();
        return;
    }
    if (/^\d$/.test(event.key)) {
        event.preventDefault();
        thresholdDigitsPush(parseInt(event.key, 10));
        return;
    }
    // Block any other key that would insert text (e.g. letters, colon)
    if (!['Tab', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) {
        event.preventDefault();
    }
}

// Handle paste: extract digits and set from right (last 6 digits; rightmost pasted digit = rightmost on screen)
function handleThresholdInputPaste(event: ClipboardEvent) {
    event.preventDefault();
    const text = (event.clipboardData?.getData('text') || '').replace(/\D/g, '');
    if (!text) return;
    const digitList = text.split('').map(Number).slice(-6).reverse();
    thresholdDigits.value = digitList;
}

// Threshold right-click context menu
function handleThresholdContextMenu(event: MouseEvent) {
    event.preventDefault();
    event.stopPropagation();

    const thresholdList = tierlist.activeThresholdList;
    if (!thresholdList) return;

    const currentThreshold = thresholdList[tierlist.activeThresholdIndex];
    if (!currentThreshold) return;

    const restoreMenu = () => emit('restoreContextMenu');

    const options = [
        {
            label: 'Save Thresholds As...',
            action() {
                restoreMenu();
                const name = prompt('Enter a name for this threshold group:');
                if (!name || !name.trim()) return;

                // Clone current threshold data
                const newThreshold = {
                    label: name.trim(),
                    data: [...currentThreshold.data],
                };

                // Add to the list
                thresholdList.push(newThreshold);

                // Switch to the new threshold
                tierlist.activeThresholdIndex = thresholdList.length - 1;

                toast.addToast(`Saved thresholds as "${name.trim()}"`, 'success', { timeout: 2000 });
            },
        },
        {
            label: 'Rename Threshold...',
            hidden: () => thresholdList.length <= 1,
            action() {
                restoreMenu();
                const name = prompt('Enter a new name:', currentThreshold.label);
                if (!name || !name.trim()) return;
                currentThreshold.label = name.trim();
                toast.addToast(`Renamed to "${name.trim()}"`, 'info', { timeout: 2000 });
            },
        },
        {
            label: 'Delete Threshold',
            hidden: () => thresholdList.length <= 1,
            action() {
                restoreMenu();
                const idx = tierlist.activeThresholdIndex;
                thresholdList.splice(idx, 1);
                tierlist.activeThresholdIndex = Math.min(idx, thresholdList.length - 1);
                toast.addToast('Threshold deleted', 'info', { timeout: 2000 });
            },
        },
    ];

    contextMenu.setOptions(options);
    contextMenu.show(event.clientX, event.clientY);
}

// Right-click on a tier row: scroll-animation export menu (set state 1/2, export, clear).
function handleTierRowContextMenu(event: MouseEvent, tierIndex: number) {
    event.preventDefault();
    event.stopPropagation();

    const restoreMenu = () => emit('restoreContextMenu');
    const sameTier = scrollAnim.value.tierIndex === tierIndex;
    const hasState1 = sameTier && scrollAnim.value.state1 !== null;
    const hasState2 = sameTier && scrollAnim.value.state2 !== null;

    const scrollOptions = [
        {
            label: hasState1 ? 'Set Scroll State 1 ✓' : 'Set Scroll State 1',
            action() {
                restoreMenu();
                const el = tierRowRefs.value.get(tierIndex);
                if (!el) return;
                scrollAnim.value = { tierIndex, state1: el.scrollLeft, state2: null };
                toast.addToast('Scroll state 1 set', 'info', { timeout: 2000 });
            },
        },
        {
            label: hasState2 ? 'Set Scroll State 2 ✓' : 'Set Scroll State 2',
            hidden: !hasState1,
            action() {
                restoreMenu();
                const el = tierRowRefs.value.get(tierIndex);
                if (!el) return;
                scrollAnim.value = { ...scrollAnim.value, state2: el.scrollLeft };
                toast.addToast('Scroll state 2 set', 'info', { timeout: 2000 });
            },
        },
        {
            label: 'Export Scroll Video + PNGs',
            hidden: !(hasState1 && hasState2),
            action() {
                restoreMenu();
                exportScrollVideo();
            },
        },
        {
            label: '', // separator
            hidden: !hasState1,
        },
        {
            label: 'Clear Scroll States',
            hidden: !hasState1,
            action() {
                restoreMenu();
                scrollAnim.value = { tierIndex: -1, state1: null, state2: null };
                toast.addToast('Scroll states cleared', 'info', { timeout: 1500 });
            },
        },
    ];

    // Show the full main menu plus a separator and the scroll-animation options for this tier.
    contextMenu.setOptions([...props.contextMenuOptions, { label: '' }, ...scrollOptions]);
    contextMenu.show(event.clientX, event.clientY);
}

// Record the chosen tier scrolling from state 1 → state 2 as a transparent .mov,
// plus a PNG of each endpoint state (saved next to the chosen .mov).
async function exportScrollVideo() {
    if (!window.electronVideo) {
        toast.addToast('Video export requires the desktop app', 'error');
        return;
    }
    const { tierIndex, state1, state2 } = scrollAnim.value;
    if (state1 === null || state2 === null) {
        toast.addToast('Set both scroll states first', 'warning', { timeout: 2000 });
        return;
    }
    const scrollEl = tierRowRefs.value.get(tierIndex);
    if (!scrollEl) {
        toast.addToast('Tier row not found', 'error');
        return;
    }
    const wrapperEl = scrollEl.closest('.wrapper') as HTMLElement | null;
    if (!wrapperEl) {
        toast.addToast('Tierlist wrapper not found', 'error');
        return;
    }

    let toastId = toast.addToast('Preparing scroll video...', 'info', { timeout: -1, pending: true });

    // Suppress hover effects for the duration of the capture, and let Vue apply the
    // `no-hover` class before the first frame is grabbed.
    captureActive.value = true;
    await nextTick();

    try {
        await recordScrollAnimation({
            wrapperEl,
            scrollEl,
            fromScroll: state1,
            toScroll: state2,
            pngBaseName: 'scroll',
            async saveStatePng(folder, filename, dataUrl) {
                await window.electronDialog?.saveFile(folder, filename, dataUrl);
            },
            onProgress(p) {
                toast.removeToast(toastId);
                if (p.phase === 'capturing' || p.phase === 'encoding') {
                    toastId = toast.addToast(p.message, 'info', { timeout: -1, pending: true });
                } else if (p.phase === 'done') {
                    toast.addToast(p.message, 'success');
                } else if (p.phase === 'error') {
                    toast.addToast(p.message, 'error');
                }
            },
        });
    } finally {
        captureActive.value = false;
    }
}

// Tier image change (Surge = index 7, Bruno = index 8)
function handleTierImageClick(event: MouseEvent, tierIndex: number) {
    event.stopPropagation();
    if (tierIndex !== TierlistTierIndex.Surge && tierIndex !== TierlistTierIndex.Bruno) return;

    const tierName = tierIndex === TierlistTierIndex.Surge ? 'Surge' : 'Bruno';
    if (!confirm(`Change the ${tierName} tier image?`)) return;

    const input = document.createElement('input');
    input.type = 'file';
    input.accept = 'image/*';
    input.onchange = () => {
        const file = input.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = () => {
            const dataUrl = reader.result as string;
            if (tierIndex === TierlistTierIndex.Surge) {
                tierlist.activeTierlist.surgeTierImage = dataUrl;
            } else {
                tierlist.activeTierlist.brunoTierImage = dataUrl;
            }
            workspace.saveWorkspace();
        };
        reader.readAsDataURL(file);
    };
    input.click();
}

// Tier label editing state
const editingTierLabelIndex = ref<number | null>(null);
const editingTierLabelInputValue = ref<string>('');

// Property names for tier labels (S-F only, indices 0-6)
const tierLabelProperties = ['sTierLabel', 'aTierLabel', 'bTierLabel', 'cTierLabel', 'dTierLabel', 'eTierLabel', 'fTierLabel'] as const;
const defaultTierLabels = ['S', 'A', 'B', 'C', 'D', 'E', 'F'] as const;

// Start editing a tier label (only for S-F, indices 0-6)
function startEditingTierLabel(tierIndex: number) {
    if (tierIndex < 0 || tierIndex > 6) return; // Only allow S-F tiers
    
    editingTierLabelIndex.value = tierIndex;
    const propertyName = tierLabelProperties[tierIndex];
    const currentValue = tierlist.activeTierlist[propertyName];
    editingTierLabelInputValue.value = currentValue || defaultTierLabels[tierIndex];
    
    // Auto-focus and select text on next tick
    nextTick(() => {
        const input = document.querySelector(`.category.tier-${tierIndex} .label-input`) as HTMLInputElement;
        if (input) {
            input.focus();
            input.select();
        }
    });
}

// Cancel editing and revert to original value
function cancelEditingTierLabel() {
    editingTierLabelIndex.value = null;
    editingTierLabelInputValue.value = '';
}

// Validate and save tier label value
function saveTierLabelValue() {
    if (editingTierLabelIndex.value === null) return;
    
    const tierIndex = editingTierLabelIndex.value;
    const inputValue = editingTierLabelInputValue.value.trim();
    
    // Validate 1-2 characters
    if (inputValue.length < 1 || inputValue.length > 2) {
        toast.addToast('Tier label must be 1-2 characters.', 'error');
        cancelEditingTierLabel();
        return;
    }
    
    // Update the tier label
    const propertyName = tierLabelProperties[tierIndex];
    if (inputValue === defaultTierLabels[tierIndex]) {
        // If it's the default value, delete the property to use fallback
        delete tierlist.activeTierlist[propertyName];
    } else {
        (tierlist.activeTierlist as any)[propertyName] = inputValue;
    }
    
    // Save workspace to persist changes
    workspace.saveWorkspace();
    
    cancelEditingTierLabel();
}

// Handle input keydown events for tier label
function handleTierLabelInputKeydown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
        event.preventDefault();
        saveTierLabelValue();
    } else if (event.key === 'Escape') {
        event.preventDefault();
        cancelEditingTierLabel();
    }
}

// --- Animate Re-Ranking ---
//
//   FADE_OUT (1s)     — fade opacity to 0
//   COLLAPSE_GAP (1s) — neighbors slide in to fill the gap
//   [data swap]        — Vue re-renders, entry moves to new position
//   OPEN_SPACE (1s)   — neighbors slide apart to make room
//   FADE_IN (0.6s)    — fade in
//   HIGHLIGHT (0.8s)  — glow pulse
//
// Total ≈ 4.4 seconds.

const FADE_OUT_MS  = 1000;
const COLLAPSE_MS  = 1000;
const OPEN_MS      = 1000;
const FADE_IN_MS   = 600;
const HIGHLIGHT_MS = 800;

// Track which entry is currently animating and its CSS class
const rerankAnimClass = ref<Map<string, string>>(new Map());

// Data prepared in COLLAPSE_GAP for OPEN_SPACE to animate (no yields between setup and animation)
let openSpaceData: {
    el: HTMLElement;
    w: number;
    ml: number;
    compensated: { el: HTMLElement; offset: number }[];
} | null = null;

function getRerankClass(pkmnName: string): string {
    return rerankAnimClass.value.get(pkmnName) || '';
}

function isRerankHighlighting(pkmnName: string): boolean {
    return reranking.isAnimating && pkmnName === reranking.animatingPokemon;
}

/** Find the PkmnImage DOM element for a pokemon in a given tier. */
function findPokemonEl(pokemon: string, tierIdx: number): HTMLElement | null {
    if (tierIdx < 0) return null;
    const tierEl = tierRowRefs.value.get(tierIdx);
    if (!tierEl) return null;
    return tierEl.querySelector(`[data-pokemon="${CSS.escape(pokemon)}"]`) as HTMLElement | null;
}

/**
 * Run a JS-driven animation via requestAnimationFrame.
 * `applyFrame(t)` is called each frame with t from 0 to 1.
 * Returns a promise that resolves when the animation completes.
 */
function animate(durationMs: number, applyFrame: (t: number) => void): Promise<void> {
    return new Promise(resolve => {
        const start = performance.now();
        function tick() {
            const elapsed = performance.now() - start;
            const t = Math.min(1, elapsed / durationMs);
            // ease-in-out cubic
            const ease = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
            applyFrame(ease);
            if (t < 1) {
                requestAnimationFrame(tick);
            } else {
                resolve();
            }
        }
        requestAnimationFrame(tick);
    });
}

// Drive the animation sequence
watch(() => reranking.phase, async (phase) => {
    if (phase === RerankPhase.IDLE) {
        rerankAnimClass.value = new Map();
        return;
    }

    const pokemon = reranking.animatingPokemon;
    if (!pokemon) return;

    // ── HALF 1: animate at the OLD position (data unchanged) ──

    if (phase === RerankPhase.FADE_OUT) {
        scrollPokemonIntoView(pokemon, reranking.oldTierIndex);

        // Animate opacity from 1 → 0 via rAF
        const el = findPokemonEl(pokemon, reranking.oldTierIndex);
        if (el) {
            await animate(FADE_OUT_MS, (t) => {
                el.style.opacity = String(1 - t);
            });
        }
        reranking.setPhase(RerankPhase.COLLAPSE_GAP);
        return;
    }

    if (phase === RerankPhase.COLLAPSE_GAP) {
        const el = findPokemonEl(pokemon, reranking.oldTierIndex);
        if (el) {
            const w = el.getBoundingClientRect().width;
            el.style.opacity = '0';
            el.style.overflow = 'hidden';

            await animate(COLLAPSE_MS, (t) => {
                el.style.marginRight = (-w * t) + 'px';
                el.style.transform = `scaleX(${1 - t})`;
                el.style.transformOrigin = 'left center';
            });
        }

        // Snapshot sibling positions BEFORE data swap
        const preSwapPositions = new Map<Element, number>();
        const tierEl = document.querySelector('.tier-list');
        if (tierEl) {
            for (const child of tierEl.querySelectorAll('.entry-row [data-pokemon]')) {
                preSwapPositions.set(child, (child as HTMLElement).offsetLeft);
            }
        }

        // Hide new element via CSS class so it doesn't flash after data swap
        rerankAnimClass.value = new Map([[pokemon, 'rerank-hidden']]);

        // Apply data — Vue re-renders, entry moves to new position
        applyPendingInsertions();
        await nextTick();
        await nextTick();

        // IMMEDIATELY collapse and compensate — no more yields before this!
        const newEl = findPokemonEl(pokemon, reranking.newTierIndex);
        if (newEl) {
            const w2 = newEl.getBoundingClientRect().width;
            const ml = parseFloat(getComputedStyle(newEl).marginLeft) || 0;

            rerankAnimClass.value = new Map();
            newEl.style.opacity = '0';
            newEl.style.overflow = 'hidden';
            newEl.style.marginRight = (-w2) + 'px';
            newEl.style.marginLeft = '0';
            newEl.style.transform = 'scaleX(0)';
            newEl.style.transformOrigin = 'left center';

            // Force reflow then compensate shifted siblings
            void newEl.offsetWidth;
            const row = newEl.parentElement;
            const compensated: { el: HTMLElement; offset: number }[] = [];
            if (row) {
                for (const child of row.children) {
                    if (child === newEl || !(child as HTMLElement).dataset?.pokemon) continue;
                    const oldLeft = preSwapPositions.get(child);
                    if (oldLeft !== undefined) {
                        const delta = (child as HTMLElement).offsetLeft - oldLeft;
                        if (Math.abs(delta) > 0.5) {
                            (child as HTMLElement).style.transform = `translateX(${-delta}px)`;
                            compensated.push({ el: child as HTMLElement, offset: -delta });
                        }
                    }
                }
            }

            openSpaceData = { el: newEl, w: w2, ml, compensated };
        }

        reranking.setPhase(RerankPhase.OPEN_SPACE);
        return;
    }

    // ── HALF 2: animate at the NEW position (data applied, already collapsed + compensated) ──

    if (phase === RerankPhase.OPEN_SPACE) {
        if (openSpaceData) {
            const { el, w, ml, compensated } = openSpaceData;

            scrollPokemonIntoView(pokemon, reranking.newTierIndex);

            await animate(OPEN_MS, (t) => {
                el.style.marginRight = (-w * (1 - t)) + 'px';
                el.style.marginLeft = (ml * t) + 'px';
                el.style.transform = `scaleX(${t})`;
                for (const c of compensated) {
                    c.el.style.transform = `translateX(${c.offset * (1 - t)}px)`;
                }
            });

            el.style.cssText = '';
            el.style.opacity = '0';
            for (const c of compensated) c.el.style.transform = '';
            openSpaceData = null;
        }

        reranking.setPhase(RerankPhase.FADE_IN);
        return;
    }

    if (phase === RerankPhase.FADE_IN) {
        const el = findPokemonEl(pokemon, reranking.newTierIndex);
        if (el) {
            el.style.opacity = '0';
            await animate(FADE_IN_MS, (t) => {
                el.style.opacity = String(t);
            });
            el.style.cssText = '';
        }

        reranking.setPhase(RerankPhase.HIGHLIGHT);
        return;
    }

    if (phase === RerankPhase.HIGHLIGHT) {
        rerankAnimClass.value.set(pokemon, 'rerank-highlight');
        await sleep(HIGHLIGHT_MS);
        reranking.finishAnimation();
    }
});

/** Apply all buffered insertions to the real store and figure out the new tier. */
function applyPendingInsertions() {
    const pending = [...reranking.pendingInsertions];
    reranking.committing = true;
    for (const insertion of pending) {
        workspace.insertActiveTierlistEntry(insertion.pokemon, insertion.attempt);
    }
    reranking.committing = false;
    reranking.clearPending();

    // Now find which tier the pokemon ended up in
    const pokemon = reranking.animatingPokemon;
    for (let i = 0; i < tierlist.groupedEntries.length; i++) {
        if (tierlist.groupedEntries[i].some(e => e.pkmnName === pokemon)) {
            reranking.newTierIndex = i;
            break;
        }
    }
}

/** Scroll a pokemon's DOM element into view within its tier row. */
function scrollPokemonIntoView(pokemon: string, tierIdx: number) {
    if (tierIdx < 0) return;
    const tierEl = tierRowRefs.value.get(tierIdx);
    if (!tierEl) return;
    nextTick(() => {
        const el = tierEl.querySelector(`[data-pokemon="${CSS.escape(pokemon)}"]`) as HTMLElement;
        if (el) {
            el.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
        }
    });
}

function sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
}

</script>


<template>
    <svg style="display: none;">
        <filter id="outline10">
            <!-- <feMorphology in="SourceAlpha" result="ERODE_1"  operator="erode"  radius="0"></feMorphology> -->
            <!-- <feMorphology in="ERODE_1"     result="DILATE_1" operator="dilate" radius="0"></feMorphology> -->
            <!-- <feMorphology in="DILATE_1"    result="DILATE_2" operator="dilate" radius="2"></feMorphology> -->
            <feMorphology in="SourceAlpha"  result="DILATE_2" operator="dilate" radius="1"></feMorphology>
            <feFlood      flood-color="black" result="COLOR"></feFlood>
            <feComposite  in="COLOR" in2="DILATE_2" operator="in" result="OUTLINE"></feComposite>
            <feMerge>
                <feMergeNode in="OUTLINE" />
                <feMergeNode in="SourceGraphic" />
            </feMerge>
        </filter>
        
        <filter id="outline15">
            <feMorphology in="SourceAlpha"  result="DILATE_2" operator="dilate" radius="1.5"></feMorphology>
            <feFlood      flood-color="black" result="COLOR"></feFlood>
            <feComposite  in="COLOR" in2="DILATE_2" operator="in" result="OUTLINE"></feComposite>
            <feMerge>
                <feMergeNode in="OUTLINE" />
                <feMergeNode in="SourceGraphic" />
            </feMerge>
        </filter>
        
        <filter id="outline20">
            <feMorphology in="SourceAlpha"  result="DILATE_2" operator="dilate" radius="2"></feMorphology>
            <feFlood      flood-color="black" result="COLOR"></feFlood>
            <feComposite  in="COLOR" in2="DILATE_2" operator="in" result="OUTLINE"></feComposite>
            <feMerge>
                <feMergeNode in="OUTLINE" />
                <feMergeNode in="SourceGraphic" />
            </feMerge>
        </filter>
    </svg>

    <div :class="{
            'tier-list rounded': true,
            'no-credits': global.creditMode == CreditMode.NONE,
            'small-credits': global.creditMode == CreditMode.SMALL,
            'big-credits': global.creditMode == CreditMode.BIG,
            'show-boxart': global.showBoxArt && boxArtSrc,
        }" @click="unselectAll()"
    >
        <template v-for="(group, i) in data.groups" >
            <div :class="'category rounded tier-' + i + (global.hidden ? ' pending' : '')">
                <div 
                    v-if="editingTierLabelIndex !== i"
                    class="label"
                    :class="{ 'label-editable': i <= 6 }"
                    @click.stop="startEditingTierLabel(i)"
                >{{ tierData[i].name }}</div>
                <input
                    v-else
                    v-model="editingTierLabelInputValue"
                    class="label-input"
                    @blur="saveTierLabelValue"
                    @keydown="handleTierLabelInputKeydown"
                    @click.stop
                    autofocus
                    maxlength="2"
                />
                <img v-if="tierData[i].image"
                    class="image" :src="tierData[i].image"
                    :class="{ 'image-clickable': i === 7 || i === 8 }"
                    @click.stop="handleTierImageClick($event, i)" />
            </div>
            <div 
                :class="{
                    'entry-row-wrapper': true,
                    ['tier-' + i]: true,
                    'exporting': fileexporter.exportInProgress
                }"
                @wheel="handleWheel($event, i)"
                @contextmenu.prevent.stop="handleTierRowContextMenu($event, i)"
            >
                <div 
                    :class="'entry-row gray-grad rounded tier-' + i" 
                    :ref="(el) => setTierRowRef(el as HTMLElement, i)"
                    @scroll="handleScroll($event, i)"
                >
                    <PkmnImage v-for="entry in group"
                        :key="entry.pkmnName"
                        :pokemon="entry.pkmnName"
                        :neighbor="entry.prev"
                        :active="true"
                        :no-hover="fileexporter.exportInProgress || captureActive"
                        :class="getRerankClass(entry.pkmnName)"
                        @click.stop="
                            if (!$event.ctrlKey) {
                                tierlist.activePkmn = entry.pkmnName;
                                tierlist.activePrev = entry.prev;
                                tierlist.selectedPkmn.clear();
                                tierlist.selectedPkmn.add(entry.pkmnName);
                            } else {
                                if (tierlist.selectedPkmn.has(entry.pkmnName)) {
                                    tierlist.selectedPkmn.delete(entry.pkmnName);
                                } else {
                                    tierlist.selectedPkmn.add(entry.pkmnName);
                                }
                            }
                        "
                    >
                        <MetricPopout
                            v-if="global.popoutActive && tierlist.selectedPkmn.has(entry.pkmnName) && !isRerankHighlighting(entry.pkmnName)"
                            :pokemon="entry.pkmnName"
                            :open-to-top="i >= 7"
                        />
                    </PkmnImage>
                </div>
                <!-- Threshold label -->
                <div
                    v-if="editingThresholdIndex !== i"
                    class="threshold-label"
                    :class="{ 'threshold-label-editable': isTimeMetricEditable && i !== 9 }"
                    @click.stop="startEditingThreshold(i)"
                    @contextmenu.prevent.stop="handleThresholdContextMenu($event)"
                >{{ data.labels[i] }}</div>
                <input
                    v-else
                    :value="thresholdInputDisplay"
                    class="threshold-input"
                    @blur="saveThresholdValue"
                    @keydown="handleThresholdInputKeydown"
                    @paste="handleThresholdInputPaste"
                    @click.stop
                    autofocus
                />
                <!-- Left fade overlay -->
                <div 
                    v-if="tierScrollState[i]?.canScroll && tierScrollState[i]?.left > 0"
                    class="fade-left"
                    :style="{ opacity: tierScrollState[i]?.left ?? 0 }"
                ></div>
                <!-- Right fade overlay - visible when tier has overflow -->
                <div 
                    v-if="tierScrollState[i]?.canScroll"
                    class="fade-right"
                ></div>
                <!-- Custom overlay scrollbar -->
                <div 
                    v-if="tierScrollState[i]?.canScroll"
                    class="scroll-track"
                    @mousedown.prevent="startScrollDrag($event, i)"
                >
                    <div 
                        class="scroll-thumb"
                        :style="{
                            left: (tierScrollState[i]?.thumbLeft ?? 0) + '%',
                            width: (tierScrollState[i]?.thumbWidth ?? 10) + '%'
                        }"
                        @mousedown.prevent.stop="startThumbDrag($event, i)"
                    ></div>
                </div>
            </div>
        </template>
        <div :class="'ranked gray-grad rounded'" @click.stop="onRankedClick()">
            <template v-if="global.showBoxArt && boxArtSrc">
                <img class="ranked-boxart" :src="boxArtSrc" alt="" />
                <div class="ranked-divider"></div>
            </template>
            <div class="ranked-text">
                <span>{{ data.rankedLabel }}:</span>
                <span>{{ data.totalRanked }}/{{ data.total }}</span>
            </div>
            <!-- Ranked total popover -->
            <div v-if="showRankedPopover" class="ranked-popover" @click.stop>
                <template v-if="tierlist.countedTotal?.source !== 'roster'">
                <div v-if="tierlist.countedTotal?.source === 'pokedex'" class="ranked-popover-note">
                    Filters active: showing the {{ tierlist.countedTotal.value }} species in
                    {{ tierlist.activeTierlist.game }}'s pokedex that match them. Assign species (S)
                    to count from your own list instead.
                </div>
                <div class="ranked-popover-title">Total options</div>
                <div
                    v-for="(value, index) in tierlist.activeTierlist.total"
                    :key="index"
                    class="ranked-popover-item"
                    :class="{ active: index === tierlist.activeTotalIndex }"
                    @click.stop="selectTotal(index)"
                >
                    <span>{{ value }}</span>
                    <button
                        v-if="tierlist.activeTierlist.total.length > 1"
                        class="ranked-popover-remove"
                        @click.stop="removeTotal(index)"
                    >&times;</button>
                </div>
                <div class="ranked-popover-add">
                    <input
                        v-model="newTotalInput"
                        type="number"
                        min="0"
                        placeholder="New total"
                        class="ranked-popover-input"
                        @keydown.enter="addNewTotal()"
                        @click.stop
                    />
                    <button class="ranked-popover-add-btn" @click.stop="addNewTotal()">+</button>
                </div>
                </template>
            </div>
        </div>
        <div class="credits-box"></div>
        <UnrankedModal
            v-if="showUnrankedModal && data.unranked"
            :units="data.unranked"
            :unassigned="data.unassigned"
            @close="showUnrankedModal = false"
        />
    </div>
</template>


<style scoped>
.rounded {
    border-radius: 11px;
}

.gray-grad {
    background: linear-gradient(#2a2a2a, #1c1c1c);
}

.tier-list {
    width: 100%;
    height: 100%;

    background-color: #010101;
    padding: 10px;

    display: grid;
    grid-template-columns: auto 1fr 217px 715px;
    grid-template-rows: auto;
    gap: 10px;
}

.small-credits.tier-list {
    grid-template-columns: auto 1fr 217px 531px;
}

.no-credits.tier-list {
    grid-template-columns: auto 1fr 0px 217px;
}

/* When box art is shown, widen the Ranked column so the art + text fit and stay
   centered. In credit modes the Ranked area lives in column 3; in no-credits it
   lives in column 4. When box art is off, these don't apply and the area reverts
   to its original width. */
.tier-list.show-boxart {
    grid-template-columns: auto 1fr 340px 715px;
}
.small-credits.tier-list.show-boxart {
    grid-template-columns: auto 1fr 340px 531px;
}
.no-credits.tier-list.show-boxart {
    grid-template-columns: auto 1fr 0px 340px;
}

.category {
    position: relative;
    width: 106px;
    height: 93px;

    font-size: 106px;
    line-height: 1.05em;
    color: #000000;
    font-weight: 700;
    font-family: 'Teko', sans-serif;

    color: black;
    overflow: hidden;

    display: flex;
    align-items: center;
    justify-content: center;

    box-shadow:
        inset  2px  2px 4px 0px #ffffff20,
        inset -3px -3px 3px 0px #00000040;
}

.category .label {
    position: absolute;
    inset: 0;
    text-align: center;
    font-family: 'Teko', sans-serif;
    font-weight: 700;
}

.category .label.label-editable {
    cursor: pointer;
    transition: opacity 0.2s;
}

.wrapper:not(.exporting) .category .label.label-editable:hover {
    opacity: 0.7;
}

.category .label-input {
    position: absolute;
    inset: 0;
    text-align: center;
    background: rgba(0, 0, 0, 0.5);
    border: 2px solid rgba(255, 255, 255, 0.5);
    border-radius: 11px;
    font-size: 106px;
    line-height: 1.05em;
    color: #000000;
    font-weight: 700;
    font-family: 'Teko', sans-serif;
    outline: none;
    padding: 0;
    margin: 0;
    width: 100%;
    height: 100%;
    z-index: 10;
}

.category .label-input:focus {
    border-color: rgba(255, 255, 255, 0.8);
    background: rgba(0, 0, 0, 0.7);
}

.category.tier-9 .label-input {
    font-size: 26px;
    transform: rotate(-40deg) translate(-4px, -7px);
    font-family: 'Teko', sans-serif;
    font-weight: 700;
}

/* Wrapper for entry row with fade effects */
.entry-row-wrapper {
    position: relative;
    grid-column: span 3;
    overflow: hidden;
    border-radius: 11px;
    min-height: 93px;
}

.entry-row {
    position: relative;
    padding: 3px 6px;
    padding-right: 135px; /* Extra space on right to avoid threshold label overlap */
    height: 100%;
    min-height: 93px;

    display: flex;
    gap: 2px;
    flex-direction: row;
    flex-wrap: nowrap;
    image-rendering: optimizeQuality;
    align-items: flex-end;
    
    /* Scrolling behavior */
    overflow-x: auto;
    overflow-y: hidden;
    scroll-behavior: smooth;
    
    /* Hide scrollbar by default */
    scrollbar-width: none;
    -ms-overflow-style: none;
}

.entry-row::-webkit-scrollbar {
    height: 0;
    background: transparent;
}

/* Custom overlay scrollbar (only when not exporting) */
.entry-row-wrapper:not(.exporting) .scroll-track {
    display: none;
    position: absolute;
    bottom: 4px;
    left: 10px;
    right: 10px;
    height: 10px;
    background: rgba(0, 0, 0, 0.4);
    border-radius: 5px;
    z-index: 200;
    cursor: pointer;
}

.entry-row-wrapper:not(.exporting):hover .scroll-track {
    display: block;
}

/* Hide scrollbar during export */
.entry-row-wrapper.exporting .scroll-track {
    display: none !important;
}

/* Hide ONLY the scrollbar during scroll-video capture (keep the edge fades visible) */
.entry-row-wrapper.scroll-capturing .scroll-track {
    display: none !important;
}

.entry-row-wrapper:not(.exporting) .scroll-thumb {
    position: absolute;
    top: 0;
    height: 100%;
    background: rgba(255, 255, 255, 0.5);
    border-radius: 5px;
    pointer-events: auto;
    cursor: grab;
    transition: background 0.15s;
    z-index: 201;
}

.entry-row-wrapper:not(.exporting) .scroll-thumb:hover {
    background: rgba(255, 255, 255, 0.7);
}

.entry-row-wrapper:not(.exporting) .scroll-thumb:active {
    cursor: grabbing;
    background: rgba(255, 255, 255, 0.8);
}

/* Fade overlays */
.fade-left,
.fade-right {
    position: absolute;
    top: 0;
    bottom: 0;
    width: 60px;
    pointer-events: none;
    z-index: 5;
    transition: opacity 0.15s ease-out;
}

.fade-left {
    left: 0;
    background: linear-gradient(to right, rgba(28, 28, 28, 1) 0%, rgba(28, 28, 28, 0) 100%);
    border-radius: 11px 0 0 11px;
}

.fade-right {
    right: 0;
    width: 170px;
    background: linear-gradient(to left, 
        rgba(28, 28, 28, 1) 0%, 
        rgba(28, 28, 28, 0.95) 30%, 
        rgba(28, 28, 28, 0.85) 50%, 
        rgba(28, 28, 28, 0.6) 70%,
        rgba(28, 28, 28, 0.3) 85%,
        rgba(28, 28, 28, 0) 100%
    );
    border-radius: 0 11px 11px 0;
}

/* Exports add their own edge fades (utils/tier-painter.ts), from the layout being captured
   rather than from the scroll state, which lags behind. The mouse must not show either:
   no scrollbar, and no hover effect still fading out. */
.wrapper.exporting .fade-left,
.wrapper.exporting .fade-right,
.wrapper.exporting .scroll-track {
    display: none !important;
}
.wrapper.exporting .label,
.wrapper.exporting .threshold-label {
    transition: none !important;
}

/* Threshold label - positioned via wrapper */
.entry-row-wrapper .threshold-label {
    position: absolute;
    top: 50%;
    right: 7px;
    transform: translateY(-50%);
    z-index: 6;
    pointer-events: auto;
}

.entry-row-wrapper .threshold-label.threshold-label-editable {
    cursor: pointer;
    transition: opacity 0.2s;
}

.wrapper:not(.exporting) .entry-row-wrapper .threshold-label.threshold-label-editable:hover {
    opacity: 0.6;
}

.entry-row-wrapper .threshold-input {
    position: absolute;
    top: 50%;
    right: 7px;
    transform: translateY(-50%);
    z-index: 7;
    pointer-events: auto;
    
    font-size: 30px;
    color: #ffffff;
    font-weight: 700;
    font-family: 'Play', sans-serif;
    background: rgba(0, 0, 0, 0.5);
    border: 2px solid rgba(255, 255, 255, 0.5);
    border-radius: 5px;
    padding: 4px 8px;
    outline: none;
    min-width: 100px;
    text-align: center;
}

.entry-row-wrapper .threshold-input:focus {
    border-color: rgba(255, 255, 255, 0.8);
    background: rgba(0, 0, 0, 0.7);
}

.entry-row-wrapper .threshold-label {
    position: absolute;
    top: 50%;
    right: 7px;
    transform: translateY(-50%);
    z-index: 6;
    pointer-events: auto;

    font-size: 30px;
    color: #ffffff;
    font-weight: 700;
    font-family: "play";
    opacity: 0.388;
    filter: drop-shadow(0 0 9px rgba(0,0,0,0.69));
}

.ranked {
    display: flex;
    flex-direction: row;
    align-items: center;
    justify-content: center;
    gap: 16px;
    padding: 8px 16px;
    color: #919191;
    line-height: 1;
    font-family: "play";
    position: relative;
    cursor: pointer;
}
.ranked-boxart {
    height: 72px;
    width: auto;
    max-width: 96px;
    object-fit: contain;
    border-radius: 4px;
    filter: drop-shadow(0 2px 4px rgba(0, 0, 0, 0.7));
}
.ranked-divider {
    width: 2px;
    align-self: stretch;
    margin: 6px 0;
    background: #ffffff20;
    border-radius: 1px;
}
.ranked-text {
    display: flex;
    flex-direction: column;
    justify-content: center;
    /* Fixed width + centered text so the box art doesn't shift when the
       ranked number changes digit count (e.g. 9/386 vs 151/386). */
    width: 160px;
    text-align: center;
}
.ranked-text span:nth-child(1) {
    margin-top: 5px;
    font-size: 30px;
}
.ranked-text span:nth-child(2) {
    margin-top: -4px;
    font-size: 44px;
}

.ranked-popover {
    position: absolute;
    bottom: 100%;
    /* Anchored to the Ranked box's right edge so it grows leftward over the
       Pokemon tiers, never rightward into the credits column (column 4). */
    right: 0;
    margin-bottom: 8px;
    background: #333333e8;
    box-shadow: 0 10px 25px #000;
    border-radius: 8px;
    padding: 12px;
    z-index: 10000;
    min-width: 160px;
    font-family: Consolas, monospace;
    font-size: 18px;
    color: #fff;
    cursor: default;
}
.ranked-popover-title {
    font-size: 16px;
    font-weight: bold;
    margin-bottom: 8px;
    text-align: center;
    color: #aaa;
}
.ranked-popover-note {
    width: 260px;
    font-size: 13px;
    line-height: 1.35;
    color: #aaa;
    margin-bottom: 8px;
}
.ranked-popover-item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 6px 8px;
    border-radius: 4px;
    cursor: pointer;
}
.ranked-popover-item:hover {
    background: #444;
}
.ranked-popover-item.active {
    background: #1976d2;
}
.ranked-popover-remove {
    background: none;
    border: none;
    color: #999;
    font-size: 18px;
    cursor: pointer;
    padding: 0 4px;
    line-height: 1;
}
.ranked-popover-remove:hover {
    color: #f44;
}
.ranked-popover-add {
    display: flex;
    gap: 4px;
    margin-top: 8px;
    border-top: 1px solid #555;
    padding-top: 8px;
}
.ranked-popover-input {
    flex: 1;
    padding: 4px 8px;
    font-family: Consolas, monospace;
    font-size: 16px;
    background: #222;
    color: #fff;
    border: 1px solid #555;
    border-radius: 4px;
    width: 80px;
}
.ranked-popover-input:focus {
    outline: none;
    border-color: #1976d2;
}
.ranked-popover-add-btn {
    padding: 4px 10px;
    font-size: 18px;
    background: #388e3c;
    color: #fff;
    border: none;
    border-radius: 4px;
    cursor: pointer;
}
.ranked-popover-add-btn:hover {
    background: #2e7d32;
}

.credits-box {
    grid-row: 7 / span 4;
    grid-column: 4;
    background-color: red;
    opacity: 0.380;
    opacity: 0;
}


.small-credits .credits-box {
    grid-row: 8 / span 3;
}

.no-credits .credits-box {
    display: none;
}


.entry-row-wrapper.tier-6 { grid-column: span 2; }
.entry-row-wrapper.tier-7 { grid-column: span 2; }
.entry-row-wrapper.tier-8 { grid-column: span 2; }
.entry-row-wrapper.tier-9 { grid-column: span 1; }

.small-credits .entry-row-wrapper.tier-6 { grid-column: span 3; }

.no-credits .entry-row-wrapper.tier-6 { grid-column: span 3; }
.no-credits .entry-row-wrapper.tier-7 { grid-column: span 3; }
.no-credits .entry-row-wrapper.tier-8 { grid-column: span 3; }
.no-credits .entry-row-wrapper.tier-9 { grid-column: span 2; }

.category.tier-0 { background: linear-gradient(#fe0000, #d10000); }
.category.tier-1 { background: linear-gradient(#fb9a3b, #d8802a); }
.category.tier-2 { background: linear-gradient(#fce10e, #c8b206); }
.category.tier-3 { background: linear-gradient(#91e261, #5bab2c); }
.category.tier-4 { background: linear-gradient(#7eacfa, #4776c5); }
.category.tier-5 { background: linear-gradient(#703edd, #5728bf); }
.category.tier-6 { background: linear-gradient(#7f337e, #6b276a); }
.category.tier-7 { background: linear-gradient(#6c003d, #4a002a); }
.category.tier-8 { background: linear-gradient(#920019, #630213); }
.category.tier-9 { background: linear-gradient(#634809, #503a06); }

.category .image {
    max-width: 56px;
    max-height: 56px;
    width: auto;
    height: auto;
    object-fit: contain;
}

.category.tier-7 .label,
.category.tier-8 .label {
    font-size: 30px;
    line-height: 140%;
    position: absolute;
    bottom: 0;
    left: 0;
    right: 0;
    top: auto;
    display: flex;
    align-items: flex-end;
    justify-content: center;
    padding-bottom: 2px;
    z-index: 10;
    opacity: 0;
    font-family: 'Teko', sans-serif;
    font-weight: 700;
}

.category .image.image-clickable {
    cursor: pointer;
    transition: opacity 0.2s;
}

.category .image.image-clickable:hover {
    opacity: 1;
}

.category.tier-7 .image,
.category.tier-8 .image {
    width: calc(100% - 8px);
    height: calc(100% - 8px);
    max-width: none;
    max-height: none;
    object-fit: contain;
    margin: 4px;
    opacity: 0.871;
    filter: drop-shadow(0 0 3px rgba(0,0,0,0.56));
    image-rendering: pixelated;
    position: absolute;
    top: 0;
    left: 0;
}
.category.tier-9 .label {
    transform: rotate(-40deg) translate(-4px, -7px);
    font-size: 26px;
    font-family: 'Teko', sans-serif;
    font-weight: 700;
}

.category.pending  {
    background: linear-gradient(#2a2a2a, #1c1c1c);
    color: #ffffff08;
}
.category.pending .label {
    transform: unset;

    font-size: 106px;
    line-height: 1.05em;
    font-family: 'Teko', sans-serif;
    font-weight: 700;
}
.category.pending .image {
    display: none;
}

/* --- Animate Re-Ranking --- */

/* Phase 1: Fade out at OLD position */
:deep(.rerank-fade-out) {
    opacity: 0 !important;
    transition: opacity 1s ease !important;
}

/* Phases 2–4 (collapse, open, fade-in) use inline styles set by JS
   so the browser transitions from measured pixel values, not auto. */

/* Hide new element instantly after data swap (before fade-in starts) */
:deep(.rerank-hidden) {
    opacity: 0 !important;
}

/* Phase 5: Highlight glow */
:deep(.rerank-highlight) {
    animation: rerank-glow 800ms ease !important;
}

@keyframes rerank-glow {
    0% {
        filter: brightness(1) drop-shadow(0 0 0px transparent);
    }
    30% {
        filter: brightness(1.6) drop-shadow(0 0 14px rgba(255, 215, 0, 0.85));
    }
    100% {
        filter: brightness(1) drop-shadow(0 0 0px transparent);
    }
}
</style>
