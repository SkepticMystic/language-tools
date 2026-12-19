---
'svelte-check': patch
---

perf: run `--showConfig` in `svelte-check --tsgo` only for configs with `references`, or when the program has no Svelte files
