import { FrameCompositor, nextFrame, type CaptureOpts, type SpriteOptions } from './frame-compositor';

/**
 * The one way a tierlist is painted for export.
 *
 * "Export as PNG", the stills of the change-animation export, and every frame of the change,
 * scroll and re-ranking videos go through TierPainter, so the same view gives the same pixels no
 * matter which of them made it, and one can be cut or faded against another in an editor. Don't
 * add an export that renders the tierlist some other way (e.g. html-to-image on the whole root):
 * it would place the sprites at different sub-pixel positions and everything would shift.
 *
 * Paint order, bottom to top, as the browser stacks the live page: tier rows, sprites, edge
 * fades and threshold labels, alternative-move icons, selected (glowing) sprites, popovers.
 */

export const SPRITES = '[data-pokemon]';
const LABELS = '.threshold-label, .threshold-input';
const POPOVERS = '.ranked-popover';
const ICON = '.alternative-move-icon';
const PICTURE = '.pkmn-image';

export type TierLayers = {
    below: HTMLCanvasElement;
    /** The left edge fade of each scrolled row, at full strength, and how strong it is. */
    leftFades: Map<HTMLElement, { layer: HTMLCanvasElement; opacity: number }>;
    above: HTMLCanvasElement;
    popovers: HTMLCanvasElement | null;
};

type PaintOptions = Pick<SpriteOptions, 'clipParent'> & {
    /** Painted over the labels and sprites, right below the popovers. */
    overLabels?: () => void;
};

/**
 * An icon sits above the neighbouring sprites and the labels (z-index), unless its sprite is a
 * stacking context of its own (fading, glowing, transformed): then it's painted with the sprite.
 */
function hasLooseIcon(el: HTMLElement): boolean {
    if (!el.querySelector(ICON) || el.classList.contains('active')) return false;
    const cs = getComputedStyle(el);
    return cs.opacity === '1' && cs.filter === 'none' && cs.transform === 'none';
}

/** The left edge fades in over the first 60px of scroll, like the live one. */
export function leftFadeOpacity(scroll: number): number {
    return Math.min(Math.max(scroll, 0) / 60, 1);
}

/** One of TierList.vue's edge fades, whatever the live (debounced) scroll state says. */
function makeEdgeFade(rowWrapper: HTMLElement, side: 'left' | 'right'): HTMLElement {
    const fade = document.createElement('div');
    fade.className = `fade-${side}`;
    // The rules are scoped to the component: carry its data-v-… attribute over.
    for (const name of rowWrapper.getAttributeNames()) {
        if (name.startsWith('data-v-')) fade.setAttribute(name, '');
    }
    fade.style.setProperty('display', 'block', 'important');   // `.exporting` hides the live ones
    fade.style.transition = 'none';
    rowWrapper.appendChild(fade);
    return fade;
}

export class TierPainter {
    readonly comp: FrameCompositor;

    /** `root` is the 1920x1080 .wrapper, already in its `.exporting` state. */
    constructor(readonly root: HTMLElement, captureOpts: CaptureOpts) {
        this.comp = new FrameCompositor(root, captureOpts);
    }

    sprites(): HTMLElement[] {
        return [...this.root.querySelectorAll<HTMLElement>(SPRITES)];
    }

    async ensureSprites(els: HTMLElement[]): Promise<void> {
        await this.comp.ensureSprites(els);
        const withIcon = els.filter(el => el.querySelector(ICON));
        await this.comp.ensureSprites(withIcon, { hide: () => ICON });
        await this.comp.ensureSprites(withIcon, { hide: () => PICTURE });
    }

    /**
     * Capture everything but the sprites, as the tierlist is laid out right now. A row that
     * overflows gets its right fade, and a left one as far as it is scrolled (`scrolling`, a row
     * about to be scrolled by the caller, gets one even at the start).
     */
    async captureLayers(opts: { scrolling?: HTMLElement } = {}): Promise<TierLayers> {
        const temp: HTMLElement[] = [];
        const addFade = (row: HTMLElement, side: 'left' | 'right') => {
            const fade = makeEdgeFade(row.parentElement!, side);
            temp.push(fade);
            return fade;
        };
        try {
            const overflowing = [...this.root.querySelectorAll<HTMLElement>('.entry-row')].filter(row => row.scrollWidth > row.clientWidth);
            const leftFades: TierLayers['leftFades'] = new Map();
            for (const row of overflowing) {
                if (row.scrollLeft <= 0 && row !== opts.scrolling) continue;
                const fade = addFade(row, 'left');
                leftFades.set(row, { layer: await this.comp.captureLayer({ only: [fade] }), opacity: leftFadeOpacity(row.scrollLeft) });
                fade.remove();
            }
            const above = [...this.root.querySelectorAll(LABELS), ...overflowing.map(row => addFade(row, 'right'))];
            const popovers = [...this.root.querySelectorAll(POPOVERS)];
            return {
                below: await this.comp.captureLayer({ hide: [...this.sprites(), ...above, ...popovers] }),
                leftFades,
                above: await this.comp.captureLayer({ only: above }),
                popovers: popovers.length > 0 ? await this.comp.captureLayer({ only: popovers }) : null,
            };
        } finally {
            for (const el of temp) el.remove();
        }
    }

    /**
     * Paint a whole frame: the layers, and the sprites (in paint order) where the DOM has them.
     * With `from`, the layers crossfade from those to `layers` by `mix` (0..1).
     */
    paint(layers: TierLayers, sprites: HTMLElement[], opts: PaintOptions & { from?: TierLayers; mix?: number } = {}): void {
        const comp = this.comp;
        const from = opts.from ?? layers;
        const mix = opts.from ? opts.mix ?? 1 : 1;
        const { clipParent } = opts;
        const active = sprites.filter(el => el.classList.contains('active'));
        const resting = sprites.filter(el => !el.classList.contains('active'));
        const loose = new Set(resting.filter(hasLooseIcon));

        comp.clear();
        if (mix < 1) comp.drawLayer(from.below);
        comp.drawLayer(layers.below, 0, 0, mix);
        comp.drawSprites(resting, { clipParent, hide: el => loose.has(el) ? ICON : undefined });
        for (const [row, { layer }] of new Map([...from.leftFades, ...layers.leftFades])) {
            const a = from.leftFades.get(row)?.opacity ?? 0;
            const b = layers.leftFades.get(row)?.opacity ?? 0;
            comp.drawLayer(layer, 0, 0, a + (b - a) * mix);
        }
        comp.drawMixed(from.above, layers.above, mix);
        comp.drawSprites(loose, { clipParent, hide: () => PICTURE });
        comp.drawSprites(active, { clipParent });
        opts.overLabels?.();
        const popovers = mix < 1 ? from.popovers : layers.popovers;
        if (popovers) comp.drawLayer(popovers);
    }
}

/** Wait until every picture in `root` has loaded (or failed), so its layout is final. */
export async function picturesSettled(root: HTMLElement): Promise<void> {
    await Promise.all([...root.querySelectorAll('img')].map(img => img.complete ? null
        : new Promise(r => { img.addEventListener('load', r, { once: true }); img.addEventListener('error', r, { once: true }); })));
    await nextFrame();
}
