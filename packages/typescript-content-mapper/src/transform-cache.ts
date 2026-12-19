import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

/**
 * A directory for an on-disk cache of transform results, for runs of short-lived TypeScript
 * processes (svelte-check sets it for incremental runs). TypeScript has no cache of its own for
 * mapped files: it parses every file of a program on every run, so it asks for every Svelte file
 * again even when nothing changed.
 */
export const CACHE_ENV = 'SVELTE_TS_CONTENT_MAPPER_CACHE';

/** Bump when the stored format or the meaning of a key part changes */
const FORMAT = 'svelte-ts-content-mapper-cache-2';

/** The cache's directories in the root, one per `codeFingerprint`; other names are left alone */
const DIR_PREFIX = 'mapper-';
const DIR_NAME = /^mapper-[0-9a-f]{16}$/;

export interface TransformCache {
    /** The result stored in `slot`, if it was made from these `inputs` */
    get<T>(slot: string, inputs: string): T | undefined;
    /** Stores `result`, made from `inputs`, in `slot` (asynchronously) */
    set(slot: string, inputs: string, result: unknown): void;
}

/**
 * One file per slot (a file of a project), holding the hash of the inputs it was made from (the
 * content, the options, Svelte and TypeScript) and the result. A new result for a slot replaces
 * the old one, so the cache doesn't grow with edits or upgrades; entries of deleted files stay.
 * The entries are in a directory per `codeFingerprint` (the code of the mapper and svelte2tsx):
 * the directories of other code are removed, in the background.
 *
 * Writes go to a temporary file that is renamed, so a reader (another process, or this one after
 * TS killed it mid-write) sees a whole entry or none. Anything unreadable is a miss.
 */
export function createTransformCache(root: string, codeFingerprint: string): TransformCache {
    const name = DIR_PREFIX + codeFingerprint.slice(0, 16);
    const dir = path.join(root, name);
    try {
        fs.mkdirSync(dir, { recursive: true });
        removeOtherVersions(root, name);
    } catch {
        // a miss on every read, failed writes are ignored
    }
    const entryFile = (slot: string) => path.join(dir, hash(slot) + '.json');
    return {
        get(slot, inputs) {
            let text: string;
            try {
                text = fs.readFileSync(entryFile(slot), 'utf-8');
            } catch {
                return undefined;
            }
            const newline = text.indexOf('\n');
            if (newline < 0 || text.slice(0, newline) !== hash(codeFingerprint, inputs)) {
                return undefined;
            }
            try {
                return JSON.parse(text.slice(newline + 1));
            } catch {
                return undefined;
            }
        },
        set(slot, inputs, result) {
            const file = entryFile(slot);
            const text = hash(codeFingerprint, inputs) + '\n' + JSON.stringify(result);
            const temp = `${file}.${process.pid}.${++tempCounter}.tmp`;
            fs.writeFile(temp, text, (error) => {
                if (error) {
                    return;
                }
                fs.rename(temp, file, (renameError) => {
                    if (renameError) {
                        fs.rm(temp, { force: true }, () => {});
                    }
                });
            });
        }
    };
}

let tempCounter = 0;

/** Removes the entries of other versions of the mapper or svelte2tsx (nothing to wait for) */
function removeOtherVersions(root: string, keep: string) {
    fs.readdir(root, (error, names) => {
        for (const other of error ? [] : names) {
            if (other !== keep && DIR_NAME.test(other)) {
                fs.rm(path.join(root, other), { recursive: true, force: true }, () => {});
            }
        }
    });
}

/** Hashes the parts, unambiguously (each one is length-prefixed) */
export function hash(...parts: string[]): string {
    const hasher = crypto.createHash('sha256');
    for (const part of parts) {
        hasher.update(`${part.length}:`);
        hasher.update(part);
    }
    return hasher.digest('hex');
}

/**
 * Identifies the code that makes the results: the contents of the JavaScript files of the given
 * package directories (top level and `dist/`), so that a rebuilt svelte2tsx or mapper (also an
 * unreleased one, whose version doesn't change) doesn't reuse old results; and the package.json
 * of their dependencies, so that a dependency of a different version doesn't either.
 */
export function fingerprintCode(packageDirs: string[]): string {
    const hasher = crypto.createHash('sha256');
    hasher.update(FORMAT);
    for (const dir of [...packageDirs, ...packageDirs.flatMap(dependencyDirs)]) {
        for (const sub of ['', 'dist']) {
            let names: string[];
            try {
                names = fs.readdirSync(path.join(dir, sub)).sort();
            } catch {
                continue;
            }
            for (const name of names) {
                if (!/\.(c|m)?js$/.test(name) && name !== 'package.json') {
                    continue;
                }
                const file = path.join(dir, sub, name);
                try {
                    hasher.update(`\0${file}\0`);
                    hasher.update(fs.readFileSync(file) as Uint8Array);
                } catch {
                    // not a file
                }
            }
        }
    }
    return hasher.digest('hex');
}

/** The directories of the installed `dependencies` of the package in `dir` */
function dependencyDirs(dir: string): string[] {
    let dependencies: string[];
    try {
        const packageJson = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf-8'));
        dependencies = Object.keys(packageJson.dependencies ?? {});
    } catch {
        return [];
    }
    const lookupPaths = createRequire(path.join(dir, 'package.json')).resolve.paths;
    return dependencies.flatMap((name) => {
        const found = (lookupPaths(name) ?? [])
            .map((nodeModules) => path.join(nodeModules, name))
            .find((candidate) => fs.existsSync(path.join(candidate, 'package.json')));
        return found ? [found] : [];
    });
}
