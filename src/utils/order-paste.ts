import { getSpeciesRootName, looseNameKey } from './pokemon';

/** One non-empty line of a pasted order and what it matched. */
export type PastedLine = {
    /** The line as pasted, trimmed. */
    text: string
    /** The Pokémon it matched, or null. */
    match: string | null
    /**
     * exact: the name, however spelled. species: a form or species of one changed Pokémon
     * ("Charizard" for "Mega Charizard X"). guess: a close misspelling. duplicate: matched a
     * Pokémon an earlier line already placed. other: a Pokémon in the tierlist that isn't
     * changing between the dates. unknown: nothing matched.
     */
    kind: 'exact' | 'species' | 'guess' | 'duplicate' | 'other' | 'unknown'
};

export type PasteResult = {
    lines: PastedLine[]
    /** The full reveal order: the pasted Pokémon in pasted order, then the forgotten ones. */
    order: string[]
    /** Changed Pokémon no line mentions, in their default (worst → best) order. */
    forgotten: string[]
};

/**
 * The name part of a pasted line. Copes with numbered lists ("3. Pikachu", "#3 Pikachu",
 * "3) Pikachu"), bullets, and rows copied from a spreadsheet (first cell only).
 */
export function cleanLine(line: string): string {
    return line
        .split('\t')[0]
        .replace(/^\s*(?:[-*•·]\s*)?(?:#?\d+\s*[.):-]?\s+)?/, '')
        .trim();
}

/** Splits pasted text into lines; one line of commas counts as a list too. */
export function splitPasted(text: string): string[] {
    let lines = text.split(/\r?\n/);
    if (lines.filter(l => l.trim()).length === 1 && text.includes(',')) lines = text.split(',');
    return lines.map(cleanLine).filter(Boolean);
}

function editDistance(a: string, b: string): number {
    const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
        let diag = prev[0];
        prev[0] = i;
        for (let j = 1; j <= b.length; j++) {
            const up = prev[j];
            prev[j] = Math.min(prev[j] + 1, prev[j - 1] + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
            diag = up;
        }
    }
    return prev[b.length];
}

/** The one candidate `pred` picks, or null when none or several do. */
function only<T>(items: T[], pred: (item: T) => boolean): T | null {
    const hits = items.filter(pred);
    return hits.length === 1 ? hits[0] : null;
}

/**
 * Matches each pasted line to one of `changed` (the Pokémon the animation reveals) and
 * builds the reveal order from it. `allNames` (every entry in the tierlist) only tells a
 * Pokémon that isn't changing apart from a typo.
 */
export function orderFromPaste(text: string, changed: string[], allNames: string[] = []): PasteResult {
    const keyed = changed.map(name => ({ name, key: looseNameKey(name), root: looseNameKey(getSpeciesRootName(name)) }));
    const otherKeys = new Set(allNames.filter(n => !changed.includes(n)).map(looseNameKey));
    const placed = new Set<string>();
    const lines: PastedLine[] = [];

    for (const line of splitPasted(text)) {
        const key = looseNameKey(line);
        let match: string | null = null;
        let kind: PastedLine['kind'] = 'unknown';
        if (!key) { lines.push({ text: line, match, kind }); continue; }

        const exact = keyed.find(k => k.key === key);
        const species = exact ? null : only(keyed, k => k.root === key || looseNameKey(getSpeciesRootName(line)) === k.key);
        // A short name tolerates one wrong letter, a longer one two.
        const maxTypos = key.length <= 5 ? 1 : 2;
        const guess = exact || species || otherKeys.has(key) ? null
            : only(keyed, k => editDistance(k.key, key) <= maxTypos);
        const hit = exact ?? species ?? guess;

        if (hit) {
            match = hit.name;
            kind = placed.has(hit.name) ? 'duplicate' : exact ? 'exact' : species ? 'species' : 'guess';
            placed.add(hit.name);
        } else if (otherKeys.has(key)) {
            kind = 'other';
        }
        lines.push({ text: line, match, kind });
    }

    const pasted = [...placed];
    const forgotten = changed.filter(n => !placed.has(n));
    return { lines, order: [...pasted, ...forgotten], forgotten };
}
