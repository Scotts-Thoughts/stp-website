/**
 * The look of the Battle Simulator's exported graphics ("STP" style, its
 * crates/gui/src/theme.rs and graphics.rs), for graphics this app exports.
 * Keep the values in step with the Battle Simulator when its style changes.
 */

export const STP = {
    panel: '#10121A',
    panel2: '#1A1D29',
    /** Card opacity (theme ALPHA). */
    alpha: 0.88,
    text: '#F3F4F7',
    text2: '#D8DCE6',
    muted: '#9AA1B2',
    faint: '#5C6478',
    ink: '#14161E',
    kicker: '#C3C8D3',
    good: '#4CD07D',
    bad: '#F58C82',
    gold: '#F2C14E',
    silver: '#C9D1DC',
    bronze: '#D4925F',
    raised: '#262B3B',
} as const;

/** The modern type colours (graphics.rs type_colour), before legible(). */
const TYPE_HEX: Record<string, string> = {
    Normal: '#A8A77A', Fire: '#EE8130', Water: '#6390F0', Electric: '#F7D02C', Grass: '#7AC74C',
    Ice: '#96D9D6', Fighting: '#C22E28', Poison: '#A33EA1', Ground: '#E2BF65', Flying: '#A98FF3',
    Psychic: '#F95587', Bug: '#A6B91A', Rock: '#B6A136', Ghost: '#735797', Dragon: '#6F35FC',
    Dark: '#705746', Steel: '#B7B7CE', Fairy: '#D685AD',
};

type RGB = [number, number, number];

function parse(hex: string): RGB {
    const v = parseInt(hex.replace('#', ''), 16);
    return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

export function toHex([r, g, b]: RGB): string {
    return '#' + [r, g, b].map(x => Math.round(x).toString(16).padStart(2, '0')).join('').toUpperCase();
}

export function mix(a: string, b: string, t: number): string {
    const x = parse(a), y = parse(b);
    return toHex([0, 1, 2].map(i => x[i] + (y[i] - x[i]) * t) as RGB);
}

export function withAlpha(hex: string, alpha: number): string {
    const [r, g, b] = parse(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function luminance(hex: string): number {
    const ch = (v: number) => {
        const c = v / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const [r, g, b] = parse(hex);
    return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b);
}

/** A colour mixed with white until it reads on the dark card at 5:1 (theme legible()). */
export function legible(hex: string): string {
    const card = luminance(STP.panel);
    let out = hex;
    for (let i = 0; i <= 32; i++) {
        out = mix(hex, '#FFFFFF', 0.8 * i / 32);
        if ((luminance(out) + 0.05) / (card + 0.05) >= 5) break;
    }
    return out;
}

/** Dark or light text, whichever reads on `hex` (theme ink_on). */
export function inkOn(hex: string): string {
    return luminance(hex) > 0.3 ? STP.ink : '#FFFFFF';
}

/** A type's colour as the Battle Simulator draws it (legible on the card). */
export function typeColour(type: string): string {
    return legible(TYPE_HEX[type] ?? '#68A090');
}

/** The bar fill: the colour tinted 2% toward white, darkening 35% toward black at its base. */
export function barGradient(hex: string, direction = '90deg'): string {
    return `linear-gradient(${direction}, ${mix(hex, '#000000', 0.35)}, ${mix(hex, '#FFFFFF', 0.02)})`;
}

/** Medal plate colour for a rank: gold, silver, bronze, then plain. */
export function medal(rank: number): string {
    return rank === 1 ? STP.gold : rank === 2 ? STP.silver : rank === 3 ? STP.bronze : STP.raised;
}

/**
 * Play Regular and Bold as one family ('stp-play', weights 400 and 700) inlined as data URLs,
 * so html-to-image draws them in the exported PNG.
 */
export async function buildStpFontCSS(): Promise<string> {
    const base = import.meta.env.BASE_URL || '/';
    const faces = [
        { weight: 400, url: `${base}fonts/Play-Regular.ttf` },
        { weight: 700, url: `${base}fonts/Play-Bold.ttf` },
    ];
    try {
        const css = await Promise.all(faces.map(async ({ weight, url }) => {
            const blob = await (await fetch(url)).blob();
            const dataUrl = await new Promise<string>(resolve => {
                const reader = new FileReader();
                reader.onloadend = () => resolve(reader.result as string);
                reader.readAsDataURL(blob);
            });
            return `@font-face { font-family: 'stp-play'; font-weight: ${weight}; src: url(${dataUrl}) format('truetype'); }`;
        }));
        return css.join('\n');
    } catch {
        return '';
    }
}
