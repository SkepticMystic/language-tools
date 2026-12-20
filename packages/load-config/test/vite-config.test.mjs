import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, describe, it } from 'node:test';
import { loadConfig } from '../dist/src/index.js';

/**
 * A stand-in for Vite: `loadConfigFromFile` imports the config file, `resolveConfig` does too and
 * then runs the plugins' `configResolved` hooks. Both record their calls in `globalThis.viteCalls`.
 */
const VITE_STUB = `
import { pathToFileURL } from 'node:url';

async function load(env, configFile) {
    const mod = await import(pathToFileURL(configFile).href + '?t=' + Math.random());
    const config = typeof mod.default === 'function' ? await mod.default(env) : mod.default;
    return { path: configFile, config, dependencies: [] };
}

async function flatten(plugins) {
    let items = [plugins];
    do {
        items = (await Promise.all(items)).flat(Infinity);
    } while (items.some((item) => typeof item?.then === 'function'));
    return items.filter(Boolean);
}

export async function loadConfigFromFile(env, configFile, root, logLevel) {
    globalThis.viteCalls.push({ fn: 'loadConfigFromFile', env, configFile, root, logLevel });
    if (globalThis.viteLoadError) throw globalThis.viteLoadError;
    return load(env, configFile);
}

export async function resolveConfig(inlineConfig, command) {
    globalThis.viteCalls.push({ fn: 'resolveConfig', inlineConfig, command });
    const { config } = await load({ command, mode: 'development' }, inlineConfig.configFile);
    const plugins = await flatten(config.plugins);
    for (const plugin of plugins) plugin.configResolved?.({});
    return { plugins };
}
`;

const KIT_PLUGIN = `{ name: 'vite-plugin-sveltekit-setup', api: { options: { compilerOptions: { runes: true } } } }`;
const SVELTE_PLUGIN = `(() => {
    const api = {};
    return {
        name: 'vite-plugin-svelte:config',
        api,
        configResolved() {
            api.options = { compilerOptions: { dev: true } };
        }
    };
})()`;

const dirs = [];
after(() => {
    for (const dir of dirs) fs.rmSync(dir, { recursive: true, force: true });
});

/** A project with the Vite stub (without `loadConfigFromFile` if `legacyVite`) and this config */
function project(viteConfig, { legacyVite = false } = {}) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'load-config-'));
    dirs.push(dir);
    const vite = path.join(dir, 'node_modules', 'vite');
    fs.mkdirSync(vite, { recursive: true });
    fs.writeFileSync(
        path.join(vite, 'package.json'),
        JSON.stringify({ name: 'vite', type: 'module', exports: { '.': './index.js' } })
    );
    fs.writeFileSync(
        path.join(vite, 'index.js'),
        legacyVite
            ? VITE_STUB.replace('export async function loadConfigFromFile', 'async function _')
            : VITE_STUB
    );
    fs.writeFileSync(path.join(dir, 'vite.config.mjs'), viteConfig);
    globalThis.viteCalls = [];
    globalThis.viteLoadError = undefined;
    return dir;
}

const calledFunctions = () => globalThis.viteCalls.map((call) => call.fn);

describe('loadConfig with a vite.config', () => {
    it("reads SvelteKit's options from the config file's plugins, without resolving the config", async () => {
        // nested and in a promise, as `sveltekit()` returns them
        const dir = project(
            `export default { plugins: [${SVELTE_PLUGIN}, Promise.resolve([[${KIT_PLUGIN}]])] };`
        );

        const result = await loadConfig(dir, { traverse: false });

        assert.equal(result?.configSource, 'vite');
        assert.equal(result?.configFilePath, path.join(dir, 'vite.config.mjs'));
        assert.deepEqual(result?.config, { compilerOptions: { runes: true } });
        assert.deepEqual(calledFunctions(), ['loadConfigFromFile']);
        assert.deepEqual(globalThis.viteCalls[0].env, {
            command: 'build',
            mode: 'development',
            isSsrBuild: false,
            isPreview: false
        });
    });

    it('evaluates a config function with the env resolveConfig gives it', async () => {
        const dir = project(
            `export default (env) => ({ plugins: env.command === 'build' && env.mode === 'development' ? [${KIT_PLUGIN}] : [] });`
        );

        const result = await loadConfig(dir, { traverse: false });

        assert.deepEqual(result?.config, { compilerOptions: { runes: true } });
        assert.deepEqual(calledFunctions(), ['loadConfigFromFile']);
    });

    it("resolves the config for vite-plugin-svelte's options, which only configResolved sets", async () => {
        const dir = project(`export default { plugins: [${SVELTE_PLUGIN}] };`);

        const result = await loadConfig(dir, { traverse: false });

        assert.deepEqual(result?.config, { compilerOptions: { dev: true } });
        assert.deepEqual(calledFunctions(), ['loadConfigFromFile', 'resolveConfig']);
    });

    it('resolves the config with a Vite without loadConfigFromFile', async () => {
        const dir = project(`export default { plugins: [${KIT_PLUGIN}] };`, { legacyVite: true });

        const result = await loadConfig(dir, { traverse: false });

        assert.deepEqual(result?.config, { compilerOptions: { runes: true } });
        assert.deepEqual(calledFunctions(), ['resolveConfig']);
    });

    it('returns the error when the config fails to load', async () => {
        const dir = project(`export default { plugins: [${KIT_PLUGIN}] };`);
        globalThis.viteLoadError = new Error('broken config');

        const result = await loadConfig(dir, { traverse: false });

        assert.equal(result && 'error' in result && result.error, globalThis.viteLoadError);
        assert.equal(result?.configSource, 'vite');
    });

    it('returns the error when a plugin promise rejects, and leaves none unhandled', async () => {
        const dir = project(
            `export default { plugins: [Promise.reject(new Error('plugin failed')), Promise.resolve(${KIT_PLUGIN})] };`
        );

        const result = await loadConfig(dir, { traverse: false });

        assert.equal(result && 'error' in result && result.error.message, 'plugin failed');
    });
});
