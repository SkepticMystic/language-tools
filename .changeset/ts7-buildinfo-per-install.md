---
'svelte-check': patch
---

perf: start a new buildinfo in `svelte-check --tsgo` when Svelte or svelte2tsx is reinstalled. This renames the buildinfo files (to `<config hash>.<installs hash>.tsbuildinfo`) and deletes the ones they replace
