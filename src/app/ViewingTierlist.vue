<script setup lang="ts">
import { ref, computed, watch, useTemplateRef, onMounted, onUnmounted, nextTick, type ComponentPublicInstance } from 'vue'
import { onKeyDown } from '@vueuse/core';

import { useContextMenu, useFileExporter, useGlobal, useShortcuts, useTierlist, useToast, useWorkspace, useReranking, type PendingInsertion, type ContextMenuOptionArg } from '../store';
import { autoMarginSelected, autoMarginWholeTierlist, resetAllStyleWholeTierlist, resetStyleWholeTierlist } from '../store/style-actions';
import { currentDate, parseDate } from '../utils/time';
import { recordRerankingAnimation, recordChangeAnimation, captureStill, buildCaptureOpts, buildFontEmbedCSS, type RecordingProgress } from '../utils/video-recorder';
import { nextFrame, type CaptureOpts } from '../utils/frame-compositor';
import { picturesSettled } from '../utils/tier-painter';
import { getPokemonData, hasPokedexData } from '../utils/pokemon/pokedex';
import { loadSchedulerProjects, suggestEpisodeName } from '../utils/scheduler';

import EditViewWindow from './EditViewWindow.vue'
import EditMetricsWindow from './EditMetricsWindow.vue'
import InsertMetricsWindow from './InsertMetricsWindow.vue'
import InsertCsvMetricsWindow from './InsertCsvMetricsWindow.vue'
import EditFilterWindow from './EditFilterWindow.vue'
import EditThresholdsWindow from './EditThresholdsWindow.vue'
import EditRosterWindow from './EditRosterWindow.vue'
import SearchWindow from './SearchWindow.vue'
import ShortcutsWindow from './ShortcutsWindow.vue'
import TierListTableWindow from './TierListTableWindow.vue'
import Tierlist from '../components/TierList.vue'
import TimelineView from '../components/TimelineView.vue'
import QuickCalendarPopup from '../components/QuickCalendarPopup.vue'
import ExportChangeAnimationModal, { type ChangeAnimationExport, type ChangeAnimationSetup } from '../components/ExportChangeAnimationModal.vue'
import StatesWindow from '../components/StatesWindow.vue'
import TypeRankingsWindow from './TypeRankingsWindow.vue'
import TypeRankingsGraphic from '../components/TypeRankingsGraphic.vue'
import { useTypeRankings, formatTypeStat, TYPE_RANKINGS_SIZE } from '../store/type-rankings'
import { METRIC as METRIC_INFO } from '../store'
import { rankTypes, TYPE_STATS, type TypeStatKey } from '../utils/type-stats'
import { buildStpFontCSS } from '../utils/stp-graphics'
import ImprovementWindow from './ImprovementWindow.vue'
import ImprovementGraphic from '../components/ImprovementGraphic.vue'
import { useImprovement } from '../store/improvement'
import * as htmlToImage from 'html-to-image'

const emit = defineEmits<{
    close: [],
}>();

const global = useGlobal();
const tierlist = useTierlist();
const workspace = useWorkspace();
const contextMenu = useContextMenu();
const fileexporter = useFileExporter();
const toast = useToast();
const reranking = useReranking();
const shortcuts = useShortcuts();

const root = useTemplateRef("root");

// Drag-and-drop CSV import
const isDraggingOver = ref(false);
const droppedFile = ref<File | null>(null);
const cachedCsvDate = ref<string>("");
let dragLeaveTimer: ReturnType<typeof setTimeout> | null = null;

function onDragOver(e: DragEvent) {
    e.preventDefault();
    if (dragLeaveTimer) { clearTimeout(dragLeaveTimer); dragLeaveTimer = null; }
    if (e.dataTransfer?.types.includes('Files')) {
        isDraggingOver.value = true;
    }
}

function onDragLeave(e: DragEvent) {
    e.preventDefault();
    // Short timer to avoid flickering when dragging between child elements
    dragLeaveTimer = setTimeout(() => { isDraggingOver.value = false; }, 50);
}

function onDrop(e: DragEvent) {
    e.preventDefault();
    isDraggingOver.value = false;

    const files = e.dataTransfer?.files;
    if (!files || files.length === 0) return;

    const file = files[0];
    if (!file.name.toLowerCase().endsWith('.csv')) {
        toast.addToast('Only .csv files are supported', 'error');
        return;
    }

    // Open the CSV import window with the dropped file
    droppedFile.value = file;
    mode.value = Mode.INSERT_CSV_METRIC;
}

function onCsvWindowClose() {
    mode.value = Mode.VIEWING;
    droppedFile.value = null;
}

function onCsvImported(date: string) {
    // Cache the date from drag-and-drop imports for reuse in the same session
    if (droppedFile.value) {
        cachedCsvDate.value = date;
    }
}

// Calculate viewport scale for the tierlist wrapper
function updateViewportScale() {
    const scaleX = window.innerWidth / 1920;
    const scaleY = window.innerHeight / 1080;
    const scale = Math.min(scaleX, scaleY);
    document.documentElement.style.setProperty('--viewport-scale', String(scale));

    // Type Rankings: the graphic fits the space left of its control panel (16px margin around it).
    const panel = TYPE_RANKINGS_PANEL_WIDTH;
    // A tall graphic is only 640 wide (in the middle third of the 1920 view), so it can be shown larger.
    const graphicWidth = improvement.active ? 1920 : TYPE_RANKINGS_SIZE[typeRankings.layout].width;
    const splitScale = Math.min((window.innerWidth - panel - 32) / graphicWidth, (window.innerHeight - 32) / 1080);
    document.documentElement.style.setProperty('--type-rankings-panel-width', `${panel}px`);
    document.documentElement.style.setProperty('--type-rankings-scale', String(Math.max(0.1, splitScale)));
}

const TYPE_RANKINGS_PANEL_WIDTH = 400;

// Update scale on mount and resize
onMounted(() => {
    updateViewportScale();
    window.addEventListener('resize', updateViewportScale);

    // Show which display category is active on open
    const categoryToast: Record<string, [string, "info" | "error" | "warning"]> = {
        first: ["Viewing First Attempts", "error"],
        best: ["Viewing Followup Attempts", "info"],
        recent: ["Viewing Most Recent Attempts", "warning"],
    };
    const [msg, type] = categoryToast[tierlist.activeCategory] ?? categoryToast.first;
    toast.addToast(msg, type, { timeout: 2000, key: 'view-category' });

    // Automation hook: lets a headless driver record the pending re-ranking
    // to a path of its choosing, as "Export Re-Ranking as Video" does.
    window.stpExportRerankingVideo = exportRerankingVideo;
});
onUnmounted(() => {
    window.removeEventListener('resize', updateViewportScale);
    if (window.stpExportRerankingVideo === exportRerankingVideo) delete window.stpExportRerankingVideo;
});

const enum Mode {
    VIEWING,
    INSERT_METRIC,
    INSERT_CSV_METRIC,
    EDIT_METRIC,
    EDIT_VIEW,
    EDIT_FILTER,
    EDIT_THRESHOLDS,
    EDIT_ROSTER,
}

const mode = ref<Mode>(Mode.VIEWING);
const searchActive = ref(false);
const prevPopoutState = ref(false);
const tierlistTableActive = ref(false);
const quickCalendarActive = ref(false);
const changeAnimActive = ref(false);
/** Dates and order the change-animation modal reopens with (set by the step preview). */
const changeAnimResume = ref<ChangeAnimationSetup | null>(null);
const statesActive = ref(false);
const shortcutsWindowActive = ref(false);
const timelineActive = ref(false);
const timelineRef = ref<ComponentPublicInstance | null>(null);
const typeRankings = useTypeRankings();
const typeRankingsGraphic = ref<InstanceType<typeof TypeRankingsGraphic> | null>(null);
const typeRankingsExporting = ref(false);
watch(() => typeRankings.layout, () => updateViewportScale());
const improvement = useImprovement();
const improvementGraphic = ref<InstanceType<typeof ImprovementGraphic> | null>(null);
const improvementExporting = ref(false);
watch(() => improvement.active, () => updateViewportScale());
/** Both graphic views use the split layout (graphic left, panel right). */
const graphicMode = computed(() => (typeRankings.active || improvement.active) && !timelineActive.value);

watch([mode], () => {
    // Keep shortcuts active for toggle functionality
    contextMenu.shortcutsActive = true;
});

// Watch timeline active state to swap context menus
watch(timelineActive, (active) => {
    if (active) {
        // TimelineView sets its own menu on mount via setupContextMenu
    } else {
        // Restore main tierlist context menu
        setupMainContextMenu();
    }
});

function setupMainContextMenu() {
    contextMenu.setOptions(mainContextMenuOptions);
}

// Capture the current view as a saved State. Names it after the scheduler episode
// whose release date matches the current date-threshold (falling back to a
// date-based name), then saves the workspace so the state is durable immediately.
async function captureCurrentState() {
    const game = tierlist.activeTierlist.game;
    const date = tierlist.releaseDateTreshold;

    let episodeTitle: string | undefined;
    try {
        const projects = await loadSchedulerProjects();
        episodeTitle = suggestEpisodeName(projects, game, date) ?? undefined;
    } catch {
        episodeTitle = undefined;
    }

    const categoryLabel = tierlist.activeCategory === 'first' ? 'First'
        : tierlist.activeCategory === 'recent' ? 'Most Recent' : 'Followup';
    const name = episodeTitle ?? `${date} · ${categoryLabel}`;

    const state = tierlist.captureState(name, episodeTitle);

    const result = await workspace.saveWorkspace();
    if (!result.success) {
        toast.addToast(`State captured, but save failed: ${result.message}`, 'warning', { timeout: 3500 });
    } else {
        toast.addToast(`State captured: ${state.name}`, 'success', { timeout: 2500 });
    }
}

const mainContextMenuOptions: ContextMenuOptionArg[] = [
    // {
    //     label: () => global.hidden ? "Show Pokemon" : "Hide Pokemon",
    //     shortcut: 'R',
    //     action() {
    //         if (mode.value === Mode.EDIT_FILTER) return false
    //         global.hidden = !global.hidden;
    //     },
    // },
    {
        label: "Import CSV",
        id: 'import-csv',
        action() {
            mode.value = mode.value === Mode.INSERT_CSV_METRIC ? Mode.VIEWING : Mode.INSERT_CSV_METRIC;
        }
    },
    {
        label: "Insert Metrics",
        id: 'insert-metrics',
        // hidden: global.obsPresent,
        action() {
            mode.value = mode.value === Mode.INSERT_METRIC ? Mode.VIEWING : Mode.INSERT_METRIC;
        }
    },
    {
        label: "Edit Metrics",
        id: 'edit-metrics',
        // hidden: global.obsPresent,
        action() {
            mode.value = mode.value === Mode.EDIT_METRIC ? Mode.VIEWING : Mode.EDIT_METRIC;
        }
    },
    {
        label: "Edit View",
        id: 'edit-view',
        // hidden: global.obsPresent,
        action() {
            mode.value = mode.value === Mode.EDIT_VIEW ? Mode.VIEWING : Mode.EDIT_VIEW;
        }
    },
    {
        label: "Edit Filter",
        id: 'edit-filter',
        action() {
            mode.value = mode.value === Mode.EDIT_FILTER ? Mode.VIEWING : Mode.EDIT_FILTER;
        }
    },
    {
        label: "Thresholds",
        id: 'thresholds',
        action() {
            mode.value = mode.value === Mode.EDIT_THRESHOLDS ? Mode.VIEWING : Mode.EDIT_THRESHOLDS;
        }
    },
    {
        label: "Assign Species",
        id: 'assign-species',
        action() {
            mode.value = mode.value === Mode.EDIT_ROSTER ? Mode.VIEWING : Mode.EDIT_ROSTER;
        }
    },
    {
        label: () => timelineActive.value ? "Hide Timeline" : "Show Timeline",
        id: 'toggle-timeline',
        action() {
            timelineActive.value = !timelineActive.value;
            if (timelineActive.value) {
                toast.addToast('Timeline View', 'info', { timeout: 2000 });
            }
        },
    },
    {
        label: "Toggle Category",
        id: 'toggle-category',
        action() {
            if (tierlist.activeCategory === "first") {
                tierlist.activeCategory = "best";
                toast.addToast("Switched to Followup Attempts", "info", { timeout: 2000, key: 'view-category' })
            } else if (tierlist.activeCategory === "best") {
                tierlist.activeCategory = "recent";
                toast.addToast("Switched to Most Recent Attempts", "warning", { timeout: 2000, key: 'view-category' })
            } else {
                tierlist.activeCategory = "first";
                toast.addToast("Switched to First Attempts", "error", { timeout: 2000, key: 'view-category' })
            }
        },
    },
    {
        label: () => tierlistTableActive.value ? "Hide Table" : "Show Table",
        id: 'toggle-table',
        action() {
            tierlistTableActive.value = !tierlistTableActive.value;
            if (tierlistTableActive.value) {
                prevPopoutState.value = global.popoutActive;
                global.popoutActive = false;
            } else {
                global.popoutActive = prevPopoutState.value;
            }
        },
    },
    {
        label: () => typeRankings.active ? "Hide Type Rankings" : "Show Type Rankings",
        id: 'toggle-type-rankings',
        action() {
            typeRankings.active = !typeRankings.active;
            if (typeRankings.active) {
                timelineActive.value = false;
                improvement.active = false;
            }
        },
    },
    {
        label: () => improvement.active ? "Hide Metric Improvements" : "Show Metric Improvements",
        id: 'toggle-improvements',
        action() {
            if (improvement.active) {
                improvement.active = false;
                return;
            }
            improvement.open();
            timelineActive.value = false;
            typeRankings.active = false;
        },
    },
    {
        label: () => global.popoutActive ? "Hide Popout" : "Show Popout",
        id: 'toggle-popout',
        action() {
            global.popoutActive = !global.popoutActive;
        },
    },
    {
        label: () => global.showBoxArt ? "Hide Box Art" : "Show Box Art",
        id: 'toggle-box-art',
        action() {
            global.showBoxArt = !global.showBoxArt;
        },
    },
    {
        label: "Hide Selected",
        id: 'hide-selected',
        action() {
            for (const entry of tierlist.selectedPkmn) {
                tierlist.excludePokemonList.push(entry);
            }
            tierlist.selectedPkmn.clear();
        }
    },
    {
        label: () => global.animateReranking ? "Animate Re-Ranking: ON" : "Animate Re-Ranking: OFF",
        id: 'animate-reranking',
        action() {
            global.animateReranking = !global.animateReranking;
            toast.addToast(
                global.animateReranking ? `Animate Re-Ranking enabled (${shortcuts.bindingOf('play-reranking') || 'assign a shortcut'} to confirm)` : 'Animate Re-Ranking disabled',
                'info',
                { timeout: 2000 }
            );
            // Clear any pending insertions when disabling
            if (!global.animateReranking) {
                reranking.clearPending();
            }
        }
    },
    {
        label: 'Export Re-Ranking as Video',
        id: 'export-rerank-video',
        hidden: () => !global.animateReranking,
        action() {
            if (!window.electronVideo) {
                toast.addToast('Video export requires the desktop app', 'error');
                return;
            }
            if (!reranking.hasPending) {
                toast.addToast('No pending re-ranking to export', 'warning', { timeout: 2000 });
                return;
            }
            exportRerankingVideo();
        }
    },
    {
        label: "", // Separator
    },
    {
        label: 'Auto Margin: Selected',
        id: 'auto-margin',
        action() { autoMarginSelected(); },
    },
    {
        label: 'Auto Margin: Whole List',
        id: 'auto-margin-all',
        action() { autoMarginWholeTierlist(); },
    },
    { label: 'Reset Scale', id: 'reset-scale', keyOnly: true, action() { resetStyleWholeTierlist('scale'); } },
    { label: 'Reset Offset', id: 'reset-offset', keyOnly: true, action() { resetStyleWholeTierlist('offset'); } },
    { label: 'Reset Saturation', id: 'reset-saturation', keyOnly: true, action() { resetStyleWholeTierlist('saturation'); } },
    { label: 'Reset Flip', id: 'reset-flip', keyOnly: true, action() { resetStyleWholeTierlist('flip'); } },
    { label: 'Reset All Style', id: 'reset-all-style', keyOnly: true, action() { resetAllStyleWholeTierlist(); } },
    {
        label: "", // Separator
    },
    {
        label: 'Save Workspace',
        id: 'save-workspace',
        // hidden: global.obsPresent,
        action() { workspace.saveWorkspace(); }
    },
    {
        label: 'Reload Workspace',
        id: 'reload-workspace',
        action() { workspace.loadWorkspace(); }
    },
    {
        label: 'Close Tierlist',
        id: 'close-tierlist',
        action() { 
            contextMenu.hide();
            emit('close'); 
        }
    },
    {
        label: "", // Separator
        // hidden: global.obsPresent
    },
    {
        label: 'Export as PNG',
        id: 'export-png',
        action() {
            let startToastId = -1;
            // Export the wrapper element directly - it has fixed 1920x1080 dimensions
            fileexporter.exportElement(root.value!, 1, (message, state) => {
                switch (state) {
                    case 'start':
                        startToastId = toast.addToast(message, 'info', { timeout: -1, pending: true});
                        break;
                    case 'success':
                        toast.removeToast(startToastId);
                        toast.addToast(message, 'success');
                        break;
                    case 'error':
                        toast.removeToast(startToastId);
                        toast.addToast(message, 'error');
                        break;
                }
            });
        }
    },
    // {
    //     label: 'Export as PNG (old)',
    //     // hidden: global.obsPresent,
    //     action() {
    //         const filename = tierlist.activeTierlist.filename.replace('.json', '.png');
    //         exportElement(root.value!, filename);
    //     }
    {
        label: 'Export Change Animation',
        id: 'export-change-animation',
        action() {
            // Opens in the browser build too: the step preview works there, the exports say they need the desktop app.
            changeAnimResume.value = sequencePreview.value ? previewSetup(sequencePreview.value) : null;
            changeAnimActive.value = true;
        }
    },
    {
        label: 'Export Removal Animation',
        id: 'export-removal-animation',
        action() {
            if (!window.electronVideo) {
                toast.addToast('Video export requires the desktop app', 'error');
                return;
            }
            if (tierlist.selectedPkmn.size === 0) {
                toast.addToast('Select the Pokémon to remove first', 'warning', { timeout: 2500 });
                return;
            }
            exportRemovalAnimation();
        }
    },
    {
        label: 'Quick Date Filter',
        id: 'quick-date',
        action() {
            quickCalendarActive.value = !quickCalendarActive.value;
        }
    },
    {
        label: "", // Separator
    },
    {
        label: 'Capture State',
        id: 'capture-state',
        action() {
            captureCurrentState();
        }
    },
    {
        label: () => tierlist.activeStateId ? 'States (viewing one)' : 'States',
        id: 'states',
        action() {
            statesActive.value = !statesActive.value;
        }
    },
    {
        label: 'Set to Current Date',
        id: 'set-current-date',
        action() {
            const today = currentDate();
            tierlist.releaseDateTreshold = today;
            toast.addToast('Filter: Current Date', 'info');
        }
    },
    {
        label: 'Set to Max Date',
        id: 'set-max-date',
        action() {
            const maxDate = '2099-01-01';
            tierlist.releaseDateTreshold = maxDate;
            toast.addToast('Filter: Max Date', 'info');
        }
    },
    {
        label: 'Cycle Credits',
        id: 'cycle-credits',
        // hidden: global.obsPresent,
        action() { global.cycleCreditModes(); }
    },
    {
        label: "", // Separator
    },
    {
        label: 'Keyboard Shortcuts',
        id: 'shortcuts',
        action() {
            shortcutsWindowActive.value = !shortcutsWindowActive.value;
        }
    },
];

contextMenu.setOptions(mainContextMenuOptions);

onKeyDown((e) => shortcuts.matches('search', e), (e) => {
    if (e.target !== document.body) return;
    searchActive.value = !searchActive.value;
    e.preventDefault();
});

onKeyDown('Escape', (e) => {
    if (e.target !== document.body) return;
    if (e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
    mode.value = Mode.VIEWING;
    searchActive.value = false;
    tierlistTableActive.value = false;
    quickCalendarActive.value = false;
    statesActive.value = false;
    shortcutsWindowActive.value = false;
    timelineActive.value = false;
    typeRankings.active = false;
    improvement.active = false;
    e.preventDefault();
});

/// TYPE RANKINGS EXPORT ///

const nextPaint = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

/** The type rankings graphic as a PNG data URL (1920x1080, or 640x1080 when tall), as it is drawn now. */
async function captureTypeRankings(fontEmbedCSS: string): Promise<string> {
    await nextTick();
    await nextPaint();
    const el = typeRankingsGraphic.value?.root;
    if (!el) throw new Error('The type rankings graphic is not shown');
    await Promise.all(Array.from(el.querySelectorAll('img')).map(img => img.decode().catch(() => undefined)));
    const { width, height } = TYPE_RANKINGS_SIZE[typeRankings.layout];
    return htmlToImage.toPng(el, {
        width,
        height,
        pixelRatio: 1,
        cacheBust: false,
        fontEmbedCSS,
    });
}

function downloadUrl(filename: string, url: string) {
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
}

function typeRankingsPrefix(): string {
    return fileSlug(tierlist.activeTierlist.filename.replace(/\.json$/i, '') || tierlist.activeTierlist.name) + '-types-';
}

/** Saves the graphic for one statistic, or for all four, into a folder the user picks. */
async function exportTypeRankingsPng(all: boolean) {
    if (typeRankingsExporting.value) return;
    const stats: TypeStatKey[] = all ? (Object.keys(TYPE_STATS) as TypeStatKey[]) : [typeRankings.stat];
    const folder = window.electronDialog ? await window.electronDialog.selectFolder() : null;
    if (window.electronDialog && !folder) return;

    const previousStat = typeRankings.stat;
    typeRankingsExporting.value = true;
    const saved: string[] = [];
    const failures: string[] = [];
    try {
        const fontEmbedCSS = await buildStpFontCSS();
        for (const stat of stats) {
            typeRankings.stat = stat;
            const filename = `${typeRankingsPrefix()}${fileSlug(typeRankings.metric)}-${stat}${typeRankings.layout === 'tall' ? '-tall' : ''}.png`;
            try {
                const dataUrl = await captureTypeRankings(fontEmbedCSS);
                if (folder) {
                    const res = await window.electronDialog!.saveFile(folder, filename, dataUrl);
                    if (res.success) saved.push(filename); else failures.push(`${filename}: ${res.error}`);
                } else {
                    downloadUrl(filename, dataUrl);
                    saved.push(filename);
                }
            } catch (e) {
                failures.push(`${filename}: ${e}`);
            }
        }
    } finally {
        typeRankings.stat = previousStat;
        typeRankingsExporting.value = false;
    }
    if (failures.length) toast.addToast(`Export failed: ${failures.join('; ')}`, 'error', { timeout: 6000 });
    else toast.addToast(saved.length === 1 ? `Saved ${saved[0]}` : `Saved ${saved.length} type ranking graphics`, 'success', { timeout: 3000 });
}

/// METRIC IMPROVEMENTS EXPORT ///

/**
 * While an export runs: the card it draws (a Pokémon, or null for the list) instead of the
 * panel's choice. undefined otherwise.
 */
const improvementCard = ref<string | null | undefined>(undefined);

/** The improvement graphic as a 1920x1080 PNG data URL, as it is drawn now. */
async function captureImprovement(fontEmbedCSS: string): Promise<string> {
    await nextTick();
    await nextPaint();
    const el = improvementGraphic.value?.root;
    if (!el) throw new Error('The improvement graphic is not shown');
    await Promise.all(Array.from(el.querySelectorAll('img')).map(img => img.decode().catch(() => undefined)));
    // The graphic is only as tall as its content, so the PNG is cropped to it.
    return htmlToImage.toPng(el, { width: 1920, height: Math.ceil(el.offsetHeight), pixelRatio: 1, cacheBust: false, fontEmbedCSS });
}

function listFilePrefix(): string {
    return fileSlug(tierlist.activeTierlist.filename.replace(/\.json$/i, '') || tierlist.activeTierlist.name) + '-';
}

/**
 * Saves improvement graphics with `save` (filename, data URL): the list, or one card per
 * Pokémon in the list's order (`improvement-1-meganium.png`, ...). Shows the graphic while it
 * works and puts the view back afterwards.
 */
async function saveImprovementPngs(each: boolean, save: (filename: string, dataUrl: string) => Promise<string | null>, card: string | null = null) {
    const wasActive = improvement.active;
    const failures: string[] = [];
    let saved = 0;
    improvement.active = true;
    try {
        const fontEmbedCSS = await buildStpFontCSS();
        const jobs: { filename: string, card: string | null }[] = each
            ? improvement.rows.filter(r => !r.pending).map((r, i) => ({ filename: `improvement-${i + 1}-${fileSlug(r.pkmnName)}.png`, card: r.pkmnName }))
            : card
                ? [{ filename: `improvement-${fileSlug(card)}.png`, card }]
                : [{ filename: `improvement-${improvement.date1}-to-${improvement.date2}.png`, card: null }];
        for (const job of jobs) {
            improvementCard.value = job.card;
            try {
                const error = await save(listFilePrefix() + job.filename, await captureImprovement(fontEmbedCSS));
                if (error) failures.push(`${job.filename}: ${error}`); else saved++;
            } catch (e) {
                failures.push(`${job.filename}: ${e}`);
            }
        }
    } finally {
        improvementCard.value = undefined;
        improvement.active = wasActive;
        await nextTick();
    }
    return { saved, failures };
}

/**
 * The panel's buttons: Export PNG (what the panel shows: the list or one card) and Export each
 * Pokémon, into a folder the user picks (downloads in the browser).
 */
async function exportImprovementPngs(each: boolean) {
    if (improvementExporting.value) return;
    const folder = window.electronDialog ? await window.electronDialog.selectFolder() : null;
    if (window.electronDialog && !folder) return;
    improvementExporting.value = true;
    try {
        const { saved, failures } = await saveImprovementPngs(each, async (filename, dataUrl) => {
            if (!folder) { downloadUrl(filename, dataUrl); return null; }
            const res = await window.electronDialog!.saveFile(folder, filename, dataUrl);
            return res.success ? null : String(res.error);
        }, each ? null : improvement.focus);
        if (failures.length) toast.addToast(`Export failed: ${failures.join('; ')}`, 'error', { timeout: 6000 });
        else toast.addToast(saved === 1 ? 'Saved the improvement graphic' : `Saved ${saved} improvement cards`, 'success', { timeout: 3000 });
    } finally {
        improvementExporting.value = false;
    }
}

/** Every statistic of every metric by type, plus each type's rank by each statistic, as a CSV. */
function exportTypeRankingsCsv() {
    const statKeys = Object.keys(TYPE_STATS) as TypeStatKey[];
    const header = ['Metric', 'Type', 'Pokemon', 'Average', 'Median', 'Best', 'Best Pokemon', 'Worst', 'Worst Pokemon',
        ...statKeys.map(s => `Rank by ${TYPE_STATS[s].title.toLowerCase()}`)];
    const lines = [header];
    for (const metric of typeRankings.availableMetrics) {
        const breakdown = typeRankings.breakdownFor(metric);
        const ranks = statKeys.map(s => new Map(rankTypes(breakdown, s).map(r => [r.summary.type, r.rank])));
        const f = (v: number, s: TypeStatKey) => formatTypeStat(metric, v, s);
        for (const t of [...breakdown.types, ...(breakdown.overall ? [breakdown.overall] : [])]) {
            const isAll = t === breakdown.overall;
            lines.push([
                METRIC_INFO[metric].title, isAll ? 'All Pokemon' : t.type, String(t.n),
                f(t.average, 'average'), f(t.median, 'median'),
                f(t.best, 'best'), t.bestNames.join(' / '), f(t.worst, 'worst'), t.worstNames.join(' / '),
                ...ranks.map(r => isAll ? '' : String(r.get(t.type) ?? '')),
            ]);
        }
    }
    const csv = lines.map(row => row.map(cell => /[",\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell).join(',')).join('\r\n');
    const url = URL.createObjectURL(new Blob(['﻿' + csv], { type: 'text/csv' }));
    downloadUrl(`${typeRankingsPrefix()}breakdown.csv`, url);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
}

// Export re-ranking animation as transparent .mov video. With `outputPath`,
// it is written there instead of asking with a save dialog.
async function exportRerankingVideo(outputPath?: string): Promise<boolean> {
    if (!reranking.hasPending || !root.value) return false;

    const pending = [...reranking.pendingInsertions];
    const animPokemon = pending[pending.length - 1].pokemon;

    // Find old tier
    let oldTier = -1;
    for (let i = 0; i < tierlist.groupedEntries.length; i++) {
        if (tierlist.groupedEntries[i].some(e => e.pkmnName === animPokemon)) {
            oldTier = i;
            break;
        }
    }

    let recordingToastId = toast.addToast('Preparing video export...', 'info', { timeout: -1, pending: true });

    const success = await recordRerankingAnimation({
        wrapperEl: root.value,
        findOldEl() {
            if (oldTier < 0) return null;
            return root.value?.querySelector(`[data-pokemon="${CSS.escape(animPokemon)}"]`) as HTMLElement | null;
        },
        applyData() {
            reranking.committing = true;
            for (const ins of pending) {
                workspace.insertActiveTierlistEntry(ins.pokemon, ins.attempt);
            }
            reranking.committing = false;
            reranking.clearPending();
        },
        findNewEl() {
            return root.value?.querySelector(`[data-pokemon="${CSS.escape(animPokemon)}"]`) as HTMLElement | null;
        },
        outputPath,
        onProgress(p) {
            toast.removeToast(recordingToastId);
            if (p.phase === 'capturing') {
                recordingToastId = toast.addToast(p.message, 'info', { timeout: -1, pending: true });
            } else if (p.phase === 'encoding') {
                recordingToastId = toast.addToast(p.message, 'info', { timeout: -1, pending: true });
            } else if (p.phase === 'done') {
                toast.addToast(p.message, 'success');
            } else if (p.phase === 'error') {
                toast.addToast(p.message, 'error');
            }
        },
    });

    return success;
}

function tierRows(): HTMLElement[] {
    return [...(root.value?.querySelectorAll<HTMLElement>('.entry-row') ?? [])];
}

/**
 * How far each row was scrolled when a change-animation export started. Every view of the export
 * is put back there (a shorter row clamps it), so it shows what "Export as PNG" would.
 */
let exportScroll: number[] | null = null;

/** Wait for the tierlist to re-render and its sprites to load. */
async function settleView() {
    await nextTick();
    await nextFrame();
    if (!root.value) return;
    await picturesSettled(root.value);
    if (exportScroll) {
        tierRows().forEach((row, i) => row.scrollTo({ left: exportScroll?.[i] ?? 0, behavior: 'instant' }));
        await nextFrame();
    }
}

async function setViewDate(d: string) {
    tierlist.heldBack = null;
    tierlist.releaseDateTreshold = d;
    await settleView();
}

/** Toast handler for a recording's progress; `prefix` labels which video of a batch it is. */
function makeRecordingToaster(prefix = '') {
    let toastId = toast.addToast(`${prefix}Preparing change animation...`, 'info', { timeout: -1, pending: true });
    return {
        onProgress(p: RecordingProgress) {
            toast.removeToast(toastId);
            toastId = -1;
            if (p.phase === 'capturing' || p.phase === 'encoding') {
                toastId = toast.addToast(prefix + p.message, 'info', { timeout: -1, pending: true });
            } else if (p.phase === 'done') {
                if (!prefix) toast.addToast(p.message, 'success');
            } else if (p.phase === 'error') {
                toast.addToast(prefix + p.message, 'error');
            }
        },
        status(message: string) {
            toast.removeToast(toastId);
            toastId = toast.addToast(prefix + message, 'info', { timeout: -1, pending: true });
        },
        dismiss() {
            toast.removeToast(toastId);
            toastId = -1;
        },
    };
}

// ── Step preview: stop the change sequence after any reveal ──
// Shows exactly the state the sequence export draws after `step` reveals (0 = date 1), so stills
// can be exported from the middle of a sequence with the normal tools (highlight, Export as PNG).

type SequencePreview = ChangeAnimationSetup & {
    step: number
    /** Display date to go back to when the preview is closed. */
    returnDate: string
};
const sequencePreview = ref<SequencePreview | null>(null);

function previewSetup(p: SequencePreview): ChangeAnimationSetup {
    return { date1: p.date1, date2: p.date2, order: [...p.order], morphSec: p.morphSec };
}

/** The display date the tierlist shows at step `step`. */
function previewDate(p: SequencePreview): string {
    return p.step === 0 ? p.date1 : p.date2;
}

function applyPreviewStep() {
    const p = sequencePreview.value;
    if (!p) return;
    tierlist.releaseDateTreshold = previewDate(p);
    // Same states as exportChangeSequence: step 0 is plain date 1, step k is date 2 with
    // everything after the k-th Pokémon still at date 1.
    tierlist.heldBack = p.step > 0 && p.step < p.order.length
        ? { names: new Set(p.order.slice(p.step)), date: parseDate(p.date1) }
        : null;
}

function startSequencePreview(setup: ChangeAnimationSetup, step: number) {
    changeAnimActive.value = false;
    const returnDate = sequencePreview.value?.returnDate ?? tierlist.releaseDateTreshold;
    sequencePreview.value = { ...setup, order: [...setup.order], step: Math.max(0, Math.min(step, setup.order.length)), returnDate };
    applyPreviewStep();
}

function stepSequencePreview(delta: number) {
    const p = sequencePreview.value;
    if (!p) return;
    const step = Math.max(0, Math.min(p.step + delta, p.order.length));
    if (step === p.step) return;
    p.step = step;
    applyPreviewStep();
}

/** Leave the preview; `restore` puts the display date back to where it was before. */
function endSequencePreview(restore: boolean) {
    const p = sequencePreview.value;
    if (!p) return;
    sequencePreview.value = null;
    tierlist.heldBack = null;
    if (restore) tierlist.releaseDateTreshold = p.returnDate;
}

function reopenChangeAnimation() {
    if (!sequencePreview.value) return;
    changeAnimResume.value = previewSetup(sequencePreview.value);
    changeAnimActive.value = true;
}

/** Export the sequence from the step being previewed on (earlier files are skipped). */
function exportRestOfSequence() {
    const p = sequencePreview.value;
    if (!p || p.step >= p.order.length) return;
    exportChangeAnimation({ ...previewSetup(p), morphSec: p.morphSec ?? 1.6, mode: 'sequence', startStep: p.step,
        improvementCards: localStorage.getItem('stp-change-anim-improvement-cards') !== '0' });
}

// Any other change of date or tierlist ends the preview (the held-back state would be wrong).
watch(() => tierlist.releaseDateTreshold, (d) => {
    const p = sequencePreview.value;
    if (p && d !== previewDate(p)) endSequencePreview(false);
});
watch(() => tierlist.activeTierlist, () => endSequencePreview(false));

function exportChangeAnimation(payload: ChangeAnimationExport) {
    changeAnimActive.value = false;
    endSequencePreview(true);
    if (!window.electronVideo) {
        toast.addToast('Video export requires the desktop app', 'error');
        return;
    }
    if (payload.mode === 'sequence') exportChangeSequence(payload);
    else exportSingleChangeAnimation(payload);
}

// Export a "change animation" morphing the tierlist from date1's state to date2's state.
async function exportSingleChangeAnimation(payload: { date1: string, date2: string, morphSec: number }) {
    if (!root.value) return;

    // Preserve the current view + selection so we can restore it after capture.
    const originalDate = tierlist.releaseDateTreshold;
    const prevPopout = global.popoutActive;
    const prevSelected = new Set(tierlist.selectedPkmn);
    global.popoutActive = false;
    tierlist.selectedPkmn.clear();
    exportScroll = tierRows().map(row => row.scrollLeft);

    const toaster = makeRecordingToaster();

    try {
        await recordChangeAnimation({
            wrapperEl: root.value,
            applyFrom: () => setViewDate(payload.date1),
            applyTo: () => setViewDate(payload.date2),
            morphSec: payload.morphSec,
            onProgress: toaster.onProgress,
        });
    } finally {
        toaster.dismiss();
        // Restore the original view + selection.
        tierlist.releaseDateTreshold = originalDate;
        global.popoutActive = prevPopout;
        tierlist.selectedPkmn.clear();
        for (const n of prevSelected) tierlist.selectedPkmn.add(n);
        await settleView();
        exportScroll = null;
    }
}

/**
 * Export the selected Pokémon being taken off the tierlist: it starts as the tierlist looks now
 * (without the selection glow), the selected results fade out and the rest slide together to
 * close the gaps, ending where "Hide Selected" would. The view and selection are put back after,
 * so nothing stays hidden. The length is Export Change Animation's "Animation length".
 */
async function exportRemovalAnimation(outputPath?: string) {
    if (!root.value) return;
    const removed = [...tierlist.selectedPkmn];
    const prevExcluded = [...tierlist.excludePokemonList];
    const prevPopout = global.popoutActive;
    const storedSec = Number(localStorage.getItem('stp-change-anim-morph-sec'));
    const morphSec = Number.isFinite(storedSec) && storedSec >= 0.2 && storedSec <= 60 ? storedSec : 1.6;

    global.popoutActive = false;
    tierlist.selectedPkmn.clear();
    exportScroll = tierRows().map(row => row.scrollLeft);
    const toaster = makeRecordingToaster();

    try {
        await recordChangeAnimation({
            wrapperEl: root.value,
            async applyFrom() {
                tierlist.excludePokemonList = [...prevExcluded];
                await settleView();
            },
            async applyTo() {
                tierlist.excludePokemonList = [...prevExcluded, ...removed.filter(n => !prevExcluded.includes(n))];
                await settleView();
            },
            morphSec,
            outputPath,
            onProgress: toaster.onProgress,
        });
    } finally {
        toaster.dismiss();
        tierlist.excludePokemonList = prevExcluded;
        global.popoutActive = prevPopout;
        for (const n of removed) tierlist.selectedPkmn.add(n);
        await settleView();
        exportScroll = null;
    }
}

/** Lowercase, filesystem-safe version of a Pokémon / type name for export filenames. */
function fileSlug(name: string): string {
    return name
        .replace(/♀/g, '-f').replace(/♂/g, '-m')
        .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') || 'pokemon';
}

/** Every displayed species in reading order (best result first). */
function displayedRanking(): string[] {
    return tierlist.groupedEntries.flat().map(e => e.pkmnName);
}

/**
 * The full graphics package for a video that features several Pokémon released on the same
 * date: one change video per Pokémon (revealed one by one, in `order`), plus stills. Each
 * name below is prefixed with the tierlist's file name, e.g. `gen3-firered-postgame-0-start.png`:
 *
 *   0-start.png                   the tierlist before the first reveal
 *   1-<pkmn>.mov                  reveals the first Pokémon
 *   1a-<pkmn>.png                 ...then highlights it
 *   1b-below-<neighbor>.png       highlights the result one rank below it
 *   1c-above-<neighbor>.png       highlights the result one rank above it
 *   2-<pkmn>.mov, 2a..2c          ...and so on for each Pokémon
 *   type-<type>.png               the final tierlist filtered to each type among the revealed
 *
 * Leaves the view on date 2.
 */
async function exportChangeSequence(payload: ChangeAnimationExport) {
    if (!root.value || !window.electronDialog) return;
    const wrapperEl = root.value;
    const { date1, date2, order } = payload;
    // Resuming from the step preview: files up to `startStep` were exported before.
    const startStep = Math.max(0, Math.min(payload.startStep ?? 0, order.length));
    if (order.length === 0) {
        toast.addToast('No Pokémon change between these dates', 'warning');
        return;
    }

    const folder = await window.electronDialog.selectFolder();
    if (!folder) return;
    const sep = folder.includes('\\') ? '\\' : '/';
    // Every file starts with the tierlist's file name (e.g. `gen3-firered-postgame-1-mew.mov`),
    // so the packages of two lists of one game (round 1 and postgame) can share a folder.
    const listPrefix = fileSlug(tierlist.activeTierlist.filename.replace(/\.json$/i, '') || tierlist.activeTierlist.name) + '-';
    const joinPath = (name: string) => folder.replace(/[\\/]+$/, '') + sep + listPrefix + name;

    const prevPopout = global.popoutActive;
    const prevTypes = [...tierlist.includeTypeList];
    global.popoutActive = false;
    tierlist.selectedPkmn.clear();
    exportScroll = tierRows().map(row => row.scrollLeft);

    const heldDate = parseDate(date1);
    // State k: date 2 with everything after the k-th Pokémon of `order` still held back at date 1.
    async function applyStep(k: number) {
        tierlist.releaseDateTreshold = date2;
        tierlist.heldBack = k < order.length ? { names: new Set(order.slice(k)), date: heldDate } : null;
        await settleView();
    }

    const failures: string[] = [];
    let saved = 0;
    let toaster = makeRecordingToaster();
    let captureOpts: CaptureOpts | undefined;

    async function saveStill(filename: string, highlight?: string) {
        tierlist.selectedPkmn.clear();
        if (highlight) tierlist.selectedPkmn.add(highlight);
        await settleView();
        try {
            const dataUrl = await captureStill(wrapperEl, captureOpts);
            const res = await window.electronDialog!.saveFile(folder!, listPrefix + filename, dataUrl);
            if (res.success) saved++;
            else failures.push(`${listPrefix}${filename}: ${res.error}`);
        } catch (e) {
            failures.push(`${listPrefix}${filename}: ${e}`);
        } finally {
            tierlist.selectedPkmn.clear();
        }
    }

    try {
        captureOpts = buildCaptureOpts(await buildFontEmbedCSS());

        if (startStep === 0) {
            toaster.status('Saving start still...');
            await setViewDate(date1);
            await saveStill('0-start.png');
        }

        for (let i = startStep; i < order.length; i++) {
            const n = i + 1;
            const name = order[i];
            const slug = fileSlug(name);
            toaster.dismiss();
            toaster = makeRecordingToaster(`[${n}/${order.length}] `);

            const ok = await recordChangeAnimation({
                wrapperEl,
                applyFrom: () => i === 0 ? setViewDate(date1) : applyStep(i),
                applyTo: () => applyStep(n),
                outputPath: joinPath(`${n}-${slug}.mov`),
                captureOpts,
                morphSec: payload.morphSec,
                onProgress: toaster.onProgress,
            });
            if (!ok) {
                failures.push(`${listPrefix}${n}-${slug}.mov`);
                break;
            }
            saved++;

            // The recorder leaves the tierlist in the end state (Pokémon n revealed).
            toaster.status('Saving highlight stills...');
            await applyStep(n);
            await saveStill(`${n}a-${slug}.png`, name);
            const ranking = displayedRanking();
            const idx = ranking.indexOf(name);
            const below = idx >= 0 ? ranking[idx + 1] : undefined;
            const above = idx > 0 ? ranking[idx - 1] : undefined;
            if (below) await saveStill(`${n}b-below-${fileSlug(below)}.png`, below);
            if (above) await saveStill(`${n}c-above-${fileSlug(above)}.png`, above);
        }

        // One still of the final tierlist per type among the revealed Pokémon.
        if (failures.length === 0) {
            const game = tierlist.activeTierlist.game;
            if (!hasPokedexData(game)) {
                toast.addToast(`No type data for ${game}; skipped the type stills`, 'warning', { timeout: 4000 });
            } else {
                const types: string[] = [];
                for (const name of order) {
                    const data = getPokemonData(game, name);
                    for (const t of [data?.type_1, data?.type_2]) {
                        if (t && !types.includes(t)) types.push(t);
                    }
                }
                toaster.status('Saving type stills...');
                await setViewDate(date2);
                for (const type of types) {
                    tierlist.includeTypeList = [type];
                    await saveStill(`type-${fileSlug(type)}.png`);
                }
                tierlist.includeTypeList = prevTypes;
            }
        }

        // Metric Improvements: the list and one card per Pokémon, in the reveal order.
        if (failures.length === 0 && payload.improvementCards) {
            toaster.status('Saving improvement cards...');
            const prev = { date1: improvement.date1, date2: improvement.date2, orderText: improvement.orderText };
            improvement.date1 = date1;
            improvement.date2 = date2;
            improvement.orderText = order.join('\n');
            try {
                const save = async (filename: string, dataUrl: string) => {
                    const res = await window.electronDialog!.saveFile(folder!, filename, dataUrl);
                    return res.success ? null : String(res.error);
                };
                for (const each of [false, true]) {
                    const r = await saveImprovementPngs(each, save);
                    saved += r.saved;
                    failures.push(...r.failures);
                }
            } finally {
                Object.assign(improvement, prev);
            }
        }
    } finally {
        toaster.dismiss();
        // Leave the view on date 2, as it now stands after the video.
        tierlist.heldBack = null;
        tierlist.includeTypeList = prevTypes;
        tierlist.releaseDateTreshold = date2;
        tierlist.selectedPkmn.clear();
        global.popoutActive = prevPopout;
        await settleView();
        exportScroll = null;
    }

    if (failures.length > 0) {
        toast.addToast(`Export stopped with errors (${saved} file(s) saved): ${failures.join('; ')}`, 'error', { timeout: 8000 });
    } else {
        toast.addToast(`Exported ${saved} files to ${folder}`, 'success', { timeout: 5000 });
    }
}

// Last animation data for replay
let lastReplay: { insertions: PendingInsertion[]; pokemon: string } | null = null;

// Start the re-ranking animation, or replay the last one
onKeyDown((e) => shortcuts.matches('play-reranking', e), async (e) => {
    e.preventDefault();
    if (!global.animateReranking) return;
    if (reranking.isAnimating) return;

    // If no pending insertions, try replaying the last animation
    if (!reranking.hasPending) {
        if (!lastReplay) {
            toast.addToast('No pending re-ranking to apply', 'warning', { timeout: 2000 });
            return;
        }

        // Undo: remove the last attempt(s) that were inserted
        for (const ins of lastReplay.insertions) {
            const entry = workspace.activeTierlist.entries[ins.pokemon];
            if (entry) {
                entry.attempts.pop();
                if (entry.attempts.length === 0) {
                    delete workspace.activeTierlist.entries[ins.pokemon];
                }
            }
        }

        // Wait for Vue to re-render so the Pokemon is back at its old position
        await nextTick();
        await nextTick();

        // Re-queue them as pending
        for (const ins of lastReplay.insertions) {
            reranking.addPendingInsertion(ins.pokemon, ins.attempt);
        }

        toast.addToast('Replaying last re-ranking...', 'info', { timeout: 1500 });
    }

    // Figure out which pokemon we're animating (last pending insertion)
    const pending = [...reranking.pendingInsertions];
    const lastInsertion = pending[pending.length - 1];
    const animPokemon = lastInsertion.pokemon;

    // Save for replay
    lastReplay = { insertions: pending, pokemon: animPokemon };

    // Find the old position (if the pokemon already exists in the tierlist)
    let oldTier = -1;
    for (let i = 0; i < tierlist.groupedEntries.length; i++) {
        if (tierlist.groupedEntries[i].some(e => e.pkmnName === animPokemon)) {
            oldTier = i;
            break;
        }
    }

    // Start the animation — data stays unchanged, the entry is still at its old position
    // The TierList component will apply the data between COLLAPSE_GAP and OPEN_SPACE
    reranking.startAnimation(animPokemon, oldTier, -1);
});


</script>


<template>
    <div
        class="wrapper"
        :class="{ 'exporting': fileexporter.exportInProgress, 'obs-mode': global.obsPresent, 'type-rankings-mode': graphicMode, 'type-rankings-tall': graphicMode && !improvement.active && typeRankings.layout === 'tall' }"
        ref="root"
        @dragover="onDragOver"
        @dragleave="onDragLeave"
        @drop="onDrop"
    >
        <TimelineView v-if="timelineActive" ref="timelineRef" @close="timelineActive = false" />
        <ImprovementGraphic v-else-if="improvement.active" ref="improvementGraphic" :pokemon="improvementCard !== undefined ? improvementCard : improvement.focus" />
        <TypeRankingsGraphic v-else-if="typeRankings.active" ref="typeRankingsGraphic" />
        <Tierlist v-else :context-menu-options="mainContextMenuOptions" @restore-context-menu="setupMainContextMenu" />
        <!-- Drop overlay -->
        <div v-if="isDraggingOver" class="drop-overlay">
            <div class="drop-overlay-content">
                <div class="drop-overlay-icon">CSV</div>
                <div class="drop-overlay-text">Drop CSV file to import results</div>
            </div>
        </div>
    </div>

    <Teleport to="#app">
        <TierListTableWindow :visible="tierlistTableActive"          @close="tierlistTableActive = false" />
        <TypeRankingsWindow
            :visible="typeRankings.active"
            :exporting="typeRankingsExporting"
            @close="typeRankings.active = false"
            @export-png="exportTypeRankingsPng(false)"
            @export-all="exportTypeRankingsPng(true)"
            @export-csv="exportTypeRankingsCsv"
        />
        <ImprovementWindow
            :visible="improvement.active && improvementCard === undefined"
            :exporting="improvementExporting"
            @close="improvement.active = false"
            @export-list="exportImprovementPngs(false)"
            @export-each="exportImprovementPngs(true)"
        />
        <InsertMetricsWindow :visible="mode === Mode.INSERT_METRIC"  @close="mode = Mode.VIEWING" />
        <InsertCsvMetricsWindow :visible="mode === Mode.INSERT_CSV_METRIC" :initialFile="droppedFile" :cachedDate="cachedCsvDate" @close="onCsvWindowClose" @imported="onCsvImported" />
        <EditMetricsWindow   :visible="mode === Mode.EDIT_METRIC"    @close="mode = Mode.VIEWING" />
        <EditViewWindow      :visible="mode === Mode.EDIT_VIEW"      @close="mode = Mode.VIEWING" />
        <EditFilterWindow    :visible="mode === Mode.EDIT_FILTER"    @close="mode = Mode.VIEWING" />
        <EditThresholdsWindow :visible="mode === Mode.EDIT_THRESHOLDS" @close="mode = Mode.VIEWING" />
        <EditRosterWindow    :visible="mode === Mode.EDIT_ROSTER"    @close="mode = Mode.VIEWING" />
        <SearchWindow        :visible="searchActive"                 @close="searchActive = false" />
        <ShortcutsWindow     :visible="shortcutsWindowActive"        @close="shortcutsWindowActive = false" />
        <QuickCalendarPopup  :visible="quickCalendarActive"          @close="quickCalendarActive = false" />
        <ExportChangeAnimationModal
            :visible="changeAnimActive"
            :date1="tierlist.releaseDateTreshold"
            :resume="changeAnimResume"
            @close="changeAnimActive = false"
            @export="exportChangeAnimation"
            @preview="startSequencePreview"
        />
        <!-- Step preview controls; outside the wrapper, so exports don't show them. -->
        <div v-if="sequencePreview && !fileexporter.exportInProgress" class="sequence-preview-bar">
            <button class="spb-button" :disabled="sequencePreview.step === 0" title="Previous step" @click="stepSequencePreview(-1)">◀</button>
            <span class="spb-label">
                <template v-if="sequencePreview.step === 0">Start: before any reveal ({{ sequencePreview.date1 }})</template>
                <template v-else>
                    {{ sequencePreview.step }}/{{ sequencePreview.order.length }}:
                    <b>{{ sequencePreview.order[sequencePreview.step - 1] }}</b> revealed
                    <span v-if="sequencePreview.step < sequencePreview.order.length" class="spb-next">
                        · next {{ sequencePreview.order[sequencePreview.step] }}
                    </span>
                </template>
            </span>
            <button class="spb-button" :disabled="sequencePreview.step >= sequencePreview.order.length" title="Next step" @click="stepSequencePreview(1)">▶</button>
            <button class="spb-button spb-text" title="Back to the change animation window, with this order" @click="reopenChangeAnimation">Order…</button>
            <button
                class="spb-button spb-text"
                :disabled="sequencePreview.step >= sequencePreview.order.length"
                :title="`Export the sequence from reveal ${sequencePreview.step + 1} on (files ${sequencePreview.step + 1}-… and the type stills)`"
                @click="exportRestOfSequence"
            >Export rest</button>
            <button class="spb-button" title="Stop previewing (back to the date you were on)" @click="endSequencePreview(true)">×</button>
        </div>
        <StatesWindow
            :visible="statesActive"
            @close="statesActive = false"
            @capture="captureCurrentState"
        />
    </Teleport>
</template>


<style scoped>
.wrapper {
    width: 1920px;
    height: 1080px;
    padding: 20px;
    display: inline-block;
    text-align: center;
    
    /* Scale from center for proper centering */
    transform-origin: center center;
}

/* Responsive scaling for viewing - center and scale to fit */
.wrapper:not(.exporting):not(.obs-mode) {
    position: fixed;
    top: 50%;
    left: 50%;
    /* Center the element, then scale from its center */
    transform: translate(-50%, -50%) scale(var(--viewport-scale, 0.5));
}

/* Type Rankings: the graphic centred in the space left of the control panel */
.wrapper.type-rankings-mode:not(.exporting) {
    position: fixed;
    top: 50%;
    left: calc((100vw - var(--type-rankings-panel-width, 400px)) / 2);
    transform: translate(-50%, -50%) scale(var(--type-rankings-scale, 0.5));
}
/* A tall graphic is the left 640px of the 1920 view: move the view right so the graphic is centred. */
.wrapper.type-rankings-mode.type-rankings-tall:not(.exporting) {
    left: calc((100vw - var(--type-rankings-panel-width, 400px)) / 2 + 640px * var(--type-rankings-scale, 0.5));
}

/* For OBS, render at natural size without scaling - OBS handles the display scaling */
.wrapper.obs-mode:not(.exporting) {
    position: absolute;
    top: 0;
    left: 0;
    transform: none;
}

/* When exporting, maintain original size and positioning */
.wrapper.exporting {
    position: static;
    transform: none;
    top: auto;
    left: auto;
}

/* Change-sequence step preview controls */
.sequence-preview-bar {
    position: fixed;
    top: 8px;
    left: 50%;
    transform: translateX(-50%);
    z-index: 900;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
    background-color: rgba(30, 30, 30, 0.95);
    border: 1px solid #007acc;
    border-radius: 6px;
    box-shadow: 0 4px 14px rgba(0, 0, 0, 0.5);
    color: #eee;
    font: 14px 'Play', sans-serif;
    white-space: nowrap;
}

.spb-label { padding: 0 6px; }
.spb-next { color: #999; }

.spb-button {
    background-color: #333;
    border: 1px solid #444;
    border-radius: 4px;
    color: #ccc;
    min-width: 28px;
    height: 26px;
    padding: 0 6px;
    cursor: pointer;
}

.spb-button:hover:not(:disabled) { background-color: #444; color: #fff; }
.spb-button:disabled { opacity: 0.35; cursor: not-allowed; }

/* Drop overlay */
.drop-overlay {
    position: absolute;
    inset: 0;
    background: rgba(0, 0, 0, 0.75);
    border: 4px dashed rgba(255, 203, 5, 0.8);
    border-radius: 20px;
    z-index: 1000;
    display: flex;
    align-items: center;
    justify-content: center;
    pointer-events: none;
}

.drop-overlay-content {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 16px;
}

.drop-overlay-icon {
    font-size: 64px;
    font-weight: 700;
    font-family: 'Teko', sans-serif;
    color: #ffcb05;
    background: rgba(255, 203, 5, 0.15);
    border-radius: 16px;
    padding: 16px 32px;
    line-height: 1;
}

.drop-overlay-text {
    font-size: 28px;
    font-family: 'Play', sans-serif;
    color: #ffffff;
    opacity: 0.9;
}
</style>
