// Paths a checkout can regenerate: dependencies, compiler output, caches,
// declared scratch, and the example modules a test run writes beside a page and leaves
// when it is killed (@yaks/testing's `beside`). Every other ignored path can
// hold unique work.

/// cache('node_modules/a/mod.js') -> true
/// cache('.cache/deno-test/gen/a.js') -> true
/// cache('packages/a/.README.md.plan.4242.example.ts') -> true
/// cache('packages/a/notes.example.ts') -> false
/// cache('.env') -> false
/** Whether an ignored path can be made again, so nothing is lost with it. */
export let cache = (path: string): boolean =>
  path.split('/').some((part) =>
    ['node_modules', '.scratch', '.types', '.cache', 'target'].includes(part) ||
    /^\..+\.\d+\.example\.[jt]sx?$/.test(part)
  )
