import { recolor, type Override } from "./recolor";
import type { ColorPair, PaletteFile } from "./palette";
import type { RecolorJob } from "./recolor.worker";
import RecolorWorker from "./recolor.worker?worker&inline";
import overrides from "./overrides.json";

/**
 * Shiny Pokémon art for shiny runs ("Blastoise-shiny").
 *
 * First choice: the official shiny artwork, in public/images/pokemon_thumbnail_shiny/ under the
 * same file names as pokemon_thumbnail/. The tierlist's thumbnails are the official artwork, so
 * the official shiny version of the same drawing is exact. scripts/build-shiny-thumbnails.py
 * makes them from PokeAPI's official artwork and keeps only the ones whose normal picture is the
 * same drawing as the thumbnail (which covers nearly every species of gens 1-5).
 *
 * Fallback, for the pictures that have none (some forms, a few species drawn differently, the
 * Yellow sprites): the picture recoloured into the game's shiny colours by Scott's stp-shiny
 * engine.
 *
 * The engine and its data are copied unchanged from the unified frontend
 * (A:\Programs\stp-unified-frontend\src\renderer\core\shiny), which copies them from
 * K:\Programs\stp-shiny: recolor.ts, color.ts, palette.ts, recolor.worker.ts, overrides.json
 * and palettes/*.json. Change them there and copy them back here, so all three stay the same.
 * This file is the tierlist's own version of the unified frontend's shinyArt.ts: it maps the
 * tierlist's game names, loads pictures the way auto-margin.ts does (an <img> drawn on a
 * canvas, which works from the packaged app's file:// pages), and keeps every result for the
 * session, since a tierlist shows only a handful of shinies.
 */

/** Tierlist game name -> colour table (palettes/<key>.json). */
const PALETTE_KEYS: Record<string, string> = {
    'Gold': 'gold',
    'Silver': 'silver',
    'Crystal': 'crystal',
    'Ruby': 'ruby-sapphire',
    'Sapphire': 'ruby-sapphire',
    'Emerald': 'emerald',
    'FireRed': 'firered-leafgreen',
    'LeafGreen': 'firered-leafgreen',
    'Diamond': 'diamond-pearl',
    'Pearl': 'diamond-pearl',
    'Platinum': 'platinum',
    'HeartGold': 'heartgold-soulsilver',
    'SoulSilver': 'heartgold-soulsilver',
    'Black': 'black-white',
    'White': 'black-white',
    'Black 2': 'black-white',
    'White 2': 'black-white',
};

/**
 * The colour table for a tierlist's game. Games without their own table (gen 1, which has no
 * shinies, and gen 6 onwards) use the species' HOME shiny colours, the modern ones.
 */
export function shinyPaletteKey(game: string | null | undefined): string {
    return PALETTE_KEYS[(game ?? '').trim()] ?? 'home';
}

const paletteFiles = import.meta.glob<PaletteFile>("./palettes/*.json", { import: "default" });
const palettes = new Map<string, Promise<PaletteFile | null>>();

function palette(key: string): Promise<PaletteFile | null> {
    let p = palettes.get(key);
    if (!p) {
        const load = paletteFiles[`./palettes/${key}.json`];
        p = load ? load().catch(() => null) : Promise.resolve(null);
        palettes.set(key, p);
    }
    return p;
}

/** overrides.json: { "<dex>": { "default": Override, "<game key>": Override } }; the game's entry wins. */
function overrideFor(dex: number, key: string): Override {
    const o = (overrides as unknown as Record<string, Record<string, Override>>)[String(dex)];
    return o?.[key] ?? o?.default ?? {};
}

// --- the worker -------------------------------------------------------------------------------
// A full-size picture takes 0.5-2 s to recolour, so it runs off the page's thread.
let worker: Worker | null | undefined;
let nextJob = 1;
const jobs = new Map<number, { resolve: (data: Uint8ClampedArray) => void; reject: (error: Error) => void }>();

function getWorker(): Worker | null {
    if (worker !== undefined) return worker;
    try {
        worker = new RecolorWorker();
        worker.onmessage = (event: MessageEvent<{ id: number; data?: Uint8ClampedArray; error?: string }>) => {
            const job = jobs.get(event.data.id);
            if (!job) return;
            jobs.delete(event.data.id);
            if (event.data.data) job.resolve(event.data.data);
            else job.reject(new Error(event.data.error ?? "recolour failed"));
        };
        worker.onerror = (event) => {
            // A worker that can't start: fail what's waiting and do the rest on the page's thread.
            console.warn(`[shiny] recolour worker failed (${event.message}); recolouring on the page instead`);
            for (const job of jobs.values()) job.reject(new Error("worker failed"));
            jobs.clear();
            worker?.terminate();
            worker = null;
        };
    } catch {
        worker = null;
    }
    return worker;
}

function recolorPixels(width: number, height: number, data: Uint8ClampedArray, pairs: ColorPair[], override: Override, guide?: ColorPair[]): Promise<Uint8ClampedArray> {
    const onPage = () => recolor({ width, height, data }, pairs, override, guide).image.data;
    const w = getWorker();
    if (!w) return Promise.resolve(onPage());
    return new Promise<Uint8ClampedArray>((resolve, reject) => {
        const id = nextJob++;
        jobs.set(id, { resolve, reject });
        // The worker gets a copy, so the page still has the pixels if the worker fails.
        const copy = data.slice();
        const job: RecolorJob = { id, width, height, data: copy, pairs, override, guide };
        w.postMessage(job, [copy.buffer]);
    }).catch(onPage);
}

// --- pictures ---------------------------------------------------------------------------------

function loadImage(src: string): Promise<HTMLImageElement> {
    return new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => resolve(img);
        img.onerror = () => reject(new Error(`couldn't load ${src}`));
        img.src = src;
    });
}

async function build(src: string, dex: number, key: string): Promise<string | null> {
    const pal = await palette(key);
    const pairs = pal?.species[String(dex)];
    if (!pairs?.length) return null;
    const guide = key === "home" ? undefined : (await palette("home"))?.species[String(dex)];
    const img = await loadImage(src);
    const width = img.naturalWidth, height = img.naturalHeight;
    if (!width || !height) return null;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(img, 0, 0);
    const pixels = ctx.getImageData(0, 0, width, height);
    const out = await recolorPixels(width, height, pixels.data, pairs, overrideFor(dex, key), guide);
    if (out.length !== width * height * 4) return null;
    ctx.putImageData(new ImageData(new Uint8ClampedArray(out), width, height), 0, 0);
    const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, "image/png"));
    return blob ? URL.createObjectURL(blob) : null;
}

const results = new Map<string, Promise<string | null>>();
const pending = new Set<Promise<string | null>>();

/**
 * The shiny version of the species picture at `src` (national dex number `dex`) in colour table
 * `key`: a blob URL, or null when there's no colour table for that species or the picture
 * can't be read. Made once per picture and game, then kept for the session. Never rejects.
 */
export function shinyArtUrl(src: string, dex: number, key: string): Promise<string | null> {
    const id = `${key}|${dex}|${src}`;
    const known = results.get(id);
    if (known) return known;
    const result = build(src, dex, key).catch((error) => {
        console.warn(`[shiny] couldn't recolour ${src}: ${error instanceof Error ? error.message : String(error)}`);
        return null;
    });
    results.set(id, result);
    pending.add(result);
    void result.finally(() => pending.delete(result));
    return result;
}

/** Resolves once every shiny picture asked for so far is made, so an export never catches one half done. */
export async function shinyArtSettled(): Promise<void> {
    if (!pending.size) return;
    while (pending.size) await Promise.all([...pending]);
    // Give the page a moment to swap the new pictures in and decode them.
    await new Promise(resolve => setTimeout(resolve, 100));
}

const officialChecks = new Map<string, Promise<string | null>>();

/** The official shiny artwork for a default-thumbnail picture, or null when there's none. */
function officialShinyUrl(src: string): Promise<string | null> {
    const shinySrc = src.replace('/pokemon_thumbnail/', '/pokemon_thumbnail_shiny/');
    if (shinySrc === src) return Promise.resolve(null);
    let check = officialChecks.get(shinySrc);
    if (!check) {
        check = loadImage(shinySrc).then(() => shinySrc, () => null);
        officialChecks.set(shinySrc, check);
    }
    return check;
}

/**
 * The picture a shiny run shows for the species picture at `src`: the official shiny artwork
 * where there is one, else the recolour (shinyArtUrl). Null when neither can be made. Never rejects.
 */
export function shinyPictureUrl(src: string, dex: number, key: string): Promise<string | null> {
    const result = officialShinyUrl(src).then(url => url ?? shinyArtUrl(src, dex, key));
    pending.add(result);
    void result.finally(() => pending.delete(result));
    return result;
}
