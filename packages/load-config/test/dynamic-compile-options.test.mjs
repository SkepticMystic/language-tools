import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { loadConfig } from '../dist/src/index.js';

/** A stand-in for Vite's `resolveConfig`: imports the config, then runs `configResolved` hooks */
const VITE_STUB = `
import { pathToFileURL } from 'node:url';

export async function resolveConfig(inlineConfig) {
    const { default: config } = await import(pathToFileURL(inlineConfig.configFile).href);
    const plugins = (await Promise.all(config.plugins)).flat(Infinity);
    for (const plugin of plugins) plugin.configResolved?.({});
    return { plugins };
}
`;

/** vite-plugin-svelte's config plugin, with these resolved options */
const sveltePlugin = (options) => `(() => {
    const api = {};
    return {
        name: 'vite-plugin-svelte:config',
        api,
        configResolved() {
            api.options = ${options};
        }
    };
})()`;

const KIT_PLUGIN = `{ name: 'vite-plugin-sveltekit-setup', api: { options: { compilerOptions: { experimental: { async: true } } } } }`;
const DYNAMIC = `({ filename }) => (filename.includes('node_modules') ? undefined : { runes: true })`;

const dirs = [];
after(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

function project(viteConfig) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'load-config-'));
    dirs.push(dir);
    const vite = path.join(dir, 'node_modules', 'vite');
    fs.mkdirSync(vite, { recursive: true });
    fs.writeFileSync(
        path.join(vite, 'package.json'),
        JSON.stringify({ name: 'vite', type: 'module', exports: { '.': './index.js' } })
    );
    fs.writeFileSync(path.join(vite, 'index.js'), VITE_STUB);
    fs.writeFileSync(path.join(dir, 'vite.config.mjs'), viteConfig);
    return dir;
}

describe('loadConfig: dynamicCompileOptions', () => {
    it("adds vite-plugin-svelte's to SvelteKit's options, which leave them out", async () => {
        const dir = project(
            `export default { plugins: [${sveltePlugin(`{ dynamicCompileOptions: ${DYNAMIC} }`)}, ${KIT_PLUGIN}] };`
        );

        const result = await loadConfig(dir, { traverse: false });

        const { dynamicCompileOptions, ...rest } = result?.config ?? {};
        assert.deepEqual(rest, { compilerOptions: { experimental: { async: true } } });
        assert.deepEqual(dynamicCompileOptions?.({ filename: '/app/src/App.svelte' }), {
            runes: true
        });
    });

    it("returns SvelteKit's options as they are without them", async () => {
        const dir = project(`export default { plugins: [${sveltePlugin('{}')}, ${KIT_PLUGIN}] };`);

        const result = await loadConfig(dir, { traverse: false });

        assert.deepEqual(result?.config, { compilerOptions: { experimental: { async: true } } });
    });

    it("keeps them in vite-plugin-svelte's options without SvelteKit", async () => {
        const dir = project(
            `export default { plugins: [${sveltePlugin(`{ dynamicCompileOptions: ${DYNAMIC} }`)}] };`
        );

        const result = await loadConfig(dir, { traverse: false });

        assert.equal(typeof result?.config.dynamicCompileOptions, 'function');
    });
});
