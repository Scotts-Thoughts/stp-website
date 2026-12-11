/**
 * Typing rules for the time and date boxes (EntryInput.vue): you type digits and the value
 * fills in around them, the way amounts fill in accounting software. Typing the separators
 * yourself works too; nothing you type is rejected with an error, a box that doesn't hold a
 * complete value when you leave it just goes back to what it had.
 *
 *   real time  12345   -> 1:23:45.00   (digits fill from the right: H:MM:SS)
 *              1234567 -> 1:23:45.67   (a 6th and 7th digit are the centiseconds)
 *              1:23:45.6, 23:45, 10:02:03 also work (10 h and more need the colons)
 *   game time  432     -> 4:32         (digits fill from the right: H:MM)
 *              4:32:10, 12:05 also work
 *   date       20261212   -> 2026-12-12
 *              2026-12-12, 2026/12/5, 2026-1-5 also work
 *
 * Values come out in the shapes the windows already store: real time "H:MM:SS.cc",
 * game time "H:MM" (or "H:MM:SS" when seconds were typed), dates "YYYY-MM-DD".
 */

import { formatTimeFull } from './time';

export type EntryKind = 'realtime' | 'gametime' | 'date';

const MAX_DIGITS: Record<EntryKind, number> = { realtime: 7, gametime: 5, date: 8 };
const SEPARATORS: Record<EntryKind, RegExp> = { realtime: /[:.]/, gametime: /[:.]/, date: /[-/.]/ };

export const ENTRY_PLACEHOLDER: Record<EntryKind, string> = {
    realtime: 'H:MM:SS.cc',
    gametime: 'H:MM',
    date: 'YYYY-MM-DD',
};

const pad2 = (n: number) => String(n).padStart(2, '0');
const digitsOf = (buffer: string) => buffer.replace(/\D/g, '');
/** Time digits without leading zeros: an amount, not a code. */
const timeDigits = (buffer: string) => digitsOf(buffer).replace(/^0+/, '');

function hasSeparator(kind: EntryKind, buffer: string): boolean {
    return SEPARATORS[kind].test(buffer);
}

/** Whether `ch` can go into a box of this kind at all (other keys are ignored). */
export function acceptsChar(kind: EntryKind, ch: string, buffer: string): boolean {
    if (/\d/.test(ch)) return true;
    if (kind === 'gametime' && ch === '-' && buffer === '') return true; // "-1", no time
    if (kind === 'date') return /[-/.]/.test(ch);
    return ch === ':' || ch === '.';
}

/** `buffer` with `text` typed after it, dropping what the box can't take. */
export function appendTyped(kind: EntryKind, buffer: string, text: string): string {
    for (const ch of text) {
        if (!acceptsChar(kind, ch, buffer)) continue;
        if (/\d/.test(ch) && !hasSeparator(kind, buffer)) {
            const count = kind === 'date' ? digitsOf(buffer + ch).length : timeDigits(buffer + ch).length;
            if (count > MAX_DIGITS[kind]) continue;
        }
        buffer += ch;
    }
    return buffer;
}

/** What the box shows while you type. */
export function entryDisplay(kind: EntryKind, buffer: string): string {
    if (buffer === '') return '';
    if (buffer.startsWith('-') || hasSeparator(kind, buffer)) return buffer;

    if (kind === 'date') {
        const d = digitsOf(buffer);
        return [d.slice(0, 4), d.slice(4, 6), d.slice(6, 8)].filter(Boolean).join('-');
    }
    const d = timeDigits(buffer);
    if (kind === 'gametime') {
        const p = d.padStart(3, '0');
        return `${Number(p.slice(0, -2))}:${p.slice(-2)}`;
    }
    // The first five digits are H MM SS (filled from the right), any after them centiseconds.
    const p = d.slice(0, 5).padStart(5, '0');
    const hms = `${Number(p[0])}:${p.slice(1, 3)}:${p.slice(3, 5)}`;
    return d.length > 5 ? `${hms}.${d.slice(5)}` : hms;
}

/** Milliseconds from hours, minutes, seconds and a fraction of a second written as digits. */
function toMs(h: number, m: number, s: number, fraction = ''): number {
    const ms = fraction ? Math.round(Number(`0.${fraction}`) * 1000) : 0;
    return ((h * 60 + m) * 60 + s) * 1000 + ms;
}

function formatGameTime(ms: number): string {
    const totalSeconds = Math.round(ms / 1000);
    const h = Math.floor(totalSeconds / 3600);
    const m = Math.floor(totalSeconds / 60) % 60;
    const s = totalSeconds % 60;
    return s ? `${h}:${pad2(m)}:${pad2(s)}` : `${h}:${pad2(m)}`;
}

/** Splits "1:23:45.67" into its numbers, or null if a part isn't a number. */
function splitTyped(buffer: string): { parts: number[]; fraction: string } | null {
    const [left, fraction = '', extra] = buffer.split('.');
    if (extra !== undefined || fraction.length > 3) return null;
    const parts = left.split(':').map(p => (p === '' ? 0 : Number(p)));
    if (parts.length > 3 || parts.some(n => !Number.isFinite(n))) return null;
    return { parts, fraction };
}

/**
 * The value the box holds, in the stored shape, or null while it isn't a complete value
 * (an empty box, a date with fewer than 8 digits, an impossible date).
 */
export function entryValue(kind: EntryKind, buffer: string): string | null {
    if (buffer === '') return null;

    if (kind === 'date') {
        let y: number, m: number, d: number;
        const parts = buffer.split(/[-/.]/).filter(p => p !== '');
        if (parts.length === 3 && parts[0].length === 4) {
            [y, m, d] = parts.map(Number);
        } else {
            const digits = digitsOf(buffer);
            if (digits.length !== 8) return null;
            [y, m, d] = [Number(digits.slice(0, 4)), Number(digits.slice(4, 6)), Number(digits.slice(6, 8))];
        }
        const date = new Date(Date.UTC(y, m - 1, d));
        if (m < 1 || m > 12 || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) return null;
        return `${y}-${pad2(m)}-${pad2(d)}`;
    }

    if (buffer.startsWith('-')) return kind === 'gametime' ? '-1' : null;

    let ms: number;
    if (hasSeparator(kind, buffer)) {
        const typed = splitTyped(buffer);
        if (!typed) return null;
        const { parts, fraction } = typed;
        if (parts.length === 3) ms = toMs(parts[0], parts[1], parts[2], fraction);
        else if (parts.length === 2) ms = kind === 'gametime' && !fraction ? toMs(parts[0], parts[1], 0) : toMs(0, parts[0], parts[1], fraction);
        else ms = toMs(0, 0, parts[0], fraction);
    } else {
        const d = timeDigits(buffer);
        if (kind === 'gametime') {
            const p = d.padStart(3, '0');
            ms = toMs(Number(p.slice(0, -2)), Number(p.slice(-2)), 0);
        } else {
            const p = d.slice(0, 5).padStart(5, '0');
            ms = toMs(Number(p[0]), Number(p.slice(1, 3)), Number(p.slice(3, 5)), d.slice(5).padEnd(2, '0').slice(0, 2));
        }
    }
    return kind === 'gametime' ? formatGameTime(ms) : formatTimeFull(ms, false);
}
