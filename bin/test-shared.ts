// Its own module, apart from ./test-runtime.ts: importing that preload takes
// the importer offline, and the runner is not a test. It downloads what it
// builds before any test starts (./sqlite.ts).

/** Set in a runtime's environment: the run's module cache. */
export let SHARED = 'TASKS_TEST_DENO_DIR'
