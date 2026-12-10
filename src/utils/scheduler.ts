// Bridge to the YouTube Production Scheduler (a sibling Electron app) so a captured
// tierlist "state" can be auto-named after the episode being produced.
//
// The scheduler stores one project (episode) per real release date, and those dates
// are globally unique across every game — so a tierlist's current date-threshold maps
// cleanly onto a single episode title. Unscheduled backlog projects use releaseDate
// "null" and are ignored here.

import type { SchedulerProject } from './electron-fs';

let cache: SchedulerProject[] | null = null;

/**
 * Load (and memoize) the scheduler's project list. Only works in the Electron
 * desktop app; returns [] in the browser or if the file can't be read.
 */
export async function loadSchedulerProjects(): Promise<SchedulerProject[]> {
    if (cache) return cache;
    if (window.electronScheduler) {
        try {
            const projects = await window.electronScheduler.readProjects();
            cache = Array.isArray(projects) ? projects : [];
        } catch {
            cache = [];
        }
    } else {
        cache = [];
    }
    return cache;
}

/** Force the next load to re-read from disk (e.g. after the schedule changes). */
export function invalidateSchedulerCache(): void {
    cache = null;
}

function normalizeGame(game: string): string {
    return String(game).toLowerCase().replace(/[^a-z0-9]/g, '');
}

function isRealDate(d: unknown): d is string {
    return typeof d === 'string' && d !== '' && d !== 'null';
}

/**
 * Find the episode title for a graphic captured at `date` for `game`.
 * Prefers an exact same-game date match, then the most recent same-game episode
 * on or before that date, then any episode on that exact date. Returns null when
 * nothing sensible matches (caller falls back to a date-based name).
 */
export function suggestEpisodeName(
    projects: SchedulerProject[],
    game: string,
    date: string,
): string | null {
    if (!projects.length || !isRealDate(date)) return null;

    const ng = normalizeGame(game);
    const sameGame = projects.filter(p => isRealDate(p.releaseDate) && normalizeGame(p.game) === ng);

    // Exact same-game match (the usual case: threshold set to an episode's release date).
    const exact = sameGame.find(p => p.releaseDate === date);
    if (exact) return exact.title;

    // Nearest same-game episode on or before the date ("as of" this graphic).
    const before = sameGame
        .filter(p => p.releaseDate <= date)
        .sort((a, b) => (a.releaseDate < b.releaseDate ? 1 : -1));
    if (before.length) return before[0].title;

    // No same-game episode at/before this date — don't guess across games
    // (that would confidently mislabel). Caller falls back to a date-based name.
    return null;
}

/**
 * Re-read the project list from the scheduler, e.g. each time the date picker opens,
 * so an episode scheduled while the tier list is open still shows up. Never throws;
 * resolves to [] when there is no scheduler.
 */
export async function refreshSchedulerProjects(): Promise<SchedulerProject[]> {
    invalidateSchedulerCache();
    try {
        return await loadSchedulerProjects();
    } catch {
        return [];
    }
}

/** A scheduled episode of one game, for the date picker's calendar. */
export type SchedulerRelease = {
    title: string;
    /** YYYY-MM-DD */
    date: string;
};

/**
 * The scheduled episodes of `game` that have a real release date, oldest first.
 * Empty when there is no scheduler (every public user), which keeps the plain calendar.
 */
export function schedulerReleasesForGame(projects: SchedulerProject[], game: string): SchedulerRelease[] {
    if (!Array.isArray(projects) || !projects.length || !game) return [];
    const ng = normalizeGame(game);
    const out: SchedulerRelease[] = [];
    for (const p of projects) {
        if (!p || typeof p !== 'object') continue;
        if (!isRealDate(p.releaseDate) || !/^\d{4}-\d{2}-\d{2}$/.test(p.releaseDate)) continue;
        if (typeof p.game !== 'string' || normalizeGame(p.game) !== ng) continue;
        out.push({ title: typeof p.title === 'string' && p.title ? p.title : '(Untitled)', date: p.releaseDate });
    }
    return out.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
}

// The scheduler's own game colours (its src/data/games.js), so a release looks the same in both apps.
const SCHEDULER_GAME_COLORS: Record<string, string> = {
    red: '#FF1111',
    blue: '#3B4CCA',
    yellow: '#FFDE00',
    crystal: '#4DAAAA',
    emerald: '#00A859',
    firered: '#FF7327',
    platinum: '#5c5e61',
    heartgold: '#DAA520',
    black: '#2e2e2e',
    white: '#C5E7F2',
    white2: '#FFFFFF',
    black2: '#3D3D3D',
    x: '#025DA6',
    sun: '#F1912B',
};

/** The game's colour in the scheduler, or a neutral blue for games it has no colour for. */
export function schedulerGameColor(game: string): string {
    return SCHEDULER_GAME_COLORS[normalizeGame(game ?? '')] ?? '#4a7fb5';
}

function speciesWords(name: string): string {
    return String(name).toLowerCase().replace(/[’']/g, '').replace(/[^a-z0-9À-ɏ♀♂]+/g, ' ').trim();
}

/**
 * The species named in an episode title ("Starmie-line", "vs-Weezing-Muk"), in the
 * order the title names them, picked from `names` (the tier list's own entries).
 */
export function speciesInTitle(title: string, names: string[], max = 3): string[] {
    const haystack = ` ${speciesWords(title)} `;
    const found: { name: string, at: number, len: number }[] = [];
    for (const name of names) {
        const words = speciesWords(name);
        if (!words) continue;
        const at = haystack.indexOf(` ${words} `);
        if (at >= 0) found.push({ name, at, len: words.length });
    }
    // At one position keep the longest name ("Mr Mime" over "Mime"), then go in title order.
    found.sort((a, b) => a.at - b.at || b.len - a.len);
    const out: string[] = [];
    let lastEnd = -1;
    for (const f of found) {
        if (f.at < lastEnd) continue;
        out.push(f.name);
        lastEnd = f.at + f.len + 1;
        if (out.length >= max) break;
    }
    return out;
}
