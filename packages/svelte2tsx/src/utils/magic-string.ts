import MagicString from 'magic-string';

/**
 * Prepends a string at the given index in a way that the source map maps the appended string
 * to the given character, not the previous character (as MagicString's other methods would).
 */
export function preprendStr(
    str: MagicString,
    index: number,
    toAppend: string,
    removeExisting?: boolean
): MagicString {
    const prepends = updatePrepends(str, index, toAppend, removeExisting);
    toAppend = prepends.join('');
    str.overwrite(index, index + 1, toAppend + str.original.charAt(index), { contentOnly: true });
    return str;
}

/**
 * Overwrites a string at the given range but also keeps the other preprends from `prependStr`
 * if not explicitly told otherwise.
 */
export function overwriteStr(
    str: MagicString,
    start: number,
    end: number,
    toOverwrite: string,
    removeExisting?: boolean
): MagicString {
    const prepends = updatePrepends(str, start, toOverwrite, removeExisting);
    toOverwrite = prepends.join('');
    str.overwrite(start, end, toOverwrite, { contentOnly: true });
    return str;
}

function updatePrepends(
    str: MagicString,
    index: number,
    toAppend: string,
    removeExisting?: boolean
): string[] {
    (str as any).__prepends__ = (str as any).__prepends__ || new Map<number, string[]>();
    const prepends = removeExisting ? [] : (str as any).__prepends__.get(index) || [];
    prepends.push(toAppend);
    (str as any).__prepends__.set(index, prepends);
    return prepends;
}

/**
 * Returns the prepends that were added at the given index (if any).
 */
export function getCurrentPrepends(str: MagicString, index: number): string[] {
    return (str as any).__prepends__?.get(index) || [];
}

/**
 * `new MagicString(text)`, with its chunk lookups (`byStart` and `byEnd`, keyed by offset) in
 * arrays the size of the text instead of objects: V8 keeps the few, scattered integer keys of an
 * object in slow dictionary elements, and svelte2tsx splits chunks at thousands of offsets.
 */
export function createMagicString(text: string): MagicString {
    const str = new MagicString(text);
    const internals = str as unknown as MagicStringInternals;
    internals.byStart = toOffsetArray(internals.byStart, text.length);
    internals.byEnd = toOffsetArray(internals.byEnd, text.length);
    return str;
}

function toOffsetArray(byOffset: Record<number, Chunk>, length: number): Chunk[] {
    // Preallocated: fast (holey) elements, also when the text is long
    const array: Chunk[] = new Array(length + 1);
    for (const key of Object.keys(byOffset)) {
        array[Number(key)] = byOffset[Number(key)];
    }
    return array;
}

/**
 * The segments of MagicString's `hires` source map as offsets, without computing the map: per
 * character (line breaks included) for unedited chunks, at the start and at each further line
 * start for edited ones. Run-length encoded: run `r` stands for the `lengths[r]` segments
 * `generated[r] + i` → `original[r] + i`. An unedited chunk is one run (its text is the same on
 * both sides), each segment of an edited chunk a run of length 1.
 */
export function getHiresRuns(str: MagicString) {
    const generated: number[] = [];
    const original: number[] = [];
    const lengths: number[] = [];
    const internals = str as unknown as MagicStringInternals;
    let position = internals.intro.length;
    for (let chunk: Chunk | null = internals.firstChunk; chunk; chunk = chunk.next) {
        position += chunk.intro.length;
        const content = chunk.content;
        if (chunk.edited) {
            if (content.length) {
                generated.push(position);
                original.push(chunk.start);
                lengths.push(1);
                let lineEnd = content.indexOf('\n');
                while (lineEnd !== -1 && lineEnd < content.length - 1) {
                    generated.push(position + lineEnd + 1);
                    original.push(chunk.start);
                    lengths.push(1);
                    lineEnd = content.indexOf('\n', lineEnd + 1);
                }
            }
        } else if (content.length) {
            generated.push(position);
            original.push(chunk.start);
            lengths.push(content.length);
        }
        position += content.length + chunk.outro.length;
    }
    return { generated, original, length: lengths };
}

/**
 * The internals of MagicString that `createMagicString` and `getHiresRuns` rely on. MagicString is
 * bundled, so its version is fixed: check these when upgrading it (the span map tests cover them).
 */
interface MagicStringInternals {
    intro: string;
    firstChunk: Chunk;
    byStart: Record<number, Chunk>;
    byEnd: Record<number, Chunk>;
}

interface Chunk {
    start: number;
    intro: string;
    content: string;
    outro: string;
    edited: boolean;
    next: Chunk | null;
}
