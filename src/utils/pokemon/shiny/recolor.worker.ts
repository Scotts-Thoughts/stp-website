// Copied unchanged from the unified frontend (src/renderer/core/shiny/recolor.worker.ts); see shinyArt.ts.
import { recolor, type Override } from "./recolor";
import type { ColorPair } from "./palette";

/**
 * Runs the recolour engine off the page's thread (shinyArt.ts): a full-size picture takes 0.5-2 s, which would
 * freeze the overlay on stream. Takes the picture's pixels, sends back the recoloured ones.
 */
export interface RecolorJob {
    id: number;
    width: number;
    height: number;
    data: Uint8ClampedArray;
    pairs: ColorPair[];
    override: Override;
    /** The species' HOME colour pairs, which guide the match (recolor.ts). */
    guide?: ColorPair[];
}

self.onmessage = (event: MessageEvent<RecolorJob>) => {
    const { id, width, height, data, pairs, override, guide } = event.data;
    try {
        const out = recolor({ width, height, data }, pairs, override, guide).image.data;
        (self as unknown as Worker).postMessage({ id, data: out }, [out.buffer]);
    } catch (error) {
        (self as unknown as Worker).postMessage({ id, error: error instanceof Error ? error.message : String(error) });
    }
};
