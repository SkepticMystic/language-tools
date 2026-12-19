// The on-disk transform cache (`src/transform-cache.ts`)
import assert from 'node:assert/strict';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fingerprintCode } from '../dist/transform-cache.js';
import { createProject, writeFile } from './utils.mjs';

describe('fingerprintCode', () => {
    it('changes with the version of a dependency', () => {
        const dir = createProject({ dep: '1.0.0' });
        const pkg = path.join(dir, 'node_modules', 'pkg');
        writeFile(
            path.join(pkg, 'package.json'),
            JSON.stringify({ name: 'pkg', dependencies: { dep: '^1.0.0' } })
        );
        writeFile(path.join(pkg, 'dist', 'index.js'), 'export {};');
        const before = fingerprintCode([pkg]);
        assert.equal(fingerprintCode([pkg]), before);
        writeFile(
            path.join(dir, 'node_modules', 'dep', 'package.json'),
            JSON.stringify({ name: 'dep', version: '1.1.0' })
        );
        assert.notEqual(fingerprintCode([pkg]), before);
    });
});
