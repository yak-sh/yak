// Which of an app's tests this repository leaves to the app's own runner: the
// suite (./test.ts) does not run them, and the type check (./check-types.ts)
// does not check them, since that runner supplies their globals.
import { tested } from '@yaks/testing/find'

/// appOnly("test('a', async ({ as }) => {})") -> true
/// appOnly("Deno.test('a', async ({ store }) => {})") -> true
/// appOnly("Deno.test('a', () => {})") -> false
/// appOnly("import { test } from '@yaks/testing'\ntest('a', () => {})") -> false
/** Whether an app's test, by its source, runs only in the app's own runner
 * (@yaks/release `testProgram`): it calls the `test` global, or its callback
 * takes the app's branch or made-up people. A test written on the platform and
 * carried into git can be one. Every deploy of the app runs it. */
export let appOnly = (source: string): boolean =>
  !/\bfrom\s*['"]@yaks\/testing['"/]/.test(source) &&
  (/^test\(/m.test(source) && !/\bimport\b[^'"]*\btest\b/.test(source) ||
    /\btest\(\s*(['"`])(?:\\.|(?!\1)[^\\])*\1,\s*(?:async\s*)?\(\{[^}]*\b(?:store|as|mail|role)\b/
      .test(source))

/// appRun('apps/a/b_test.ts', () => "test('a', () => {})") -> true
/// appRun('apps/a/b.ts', () => "test('a', () => {})") -> false
/// appRun('packages/a/b_test.ts', () => "test('a', () => {})") -> false
/** Whether a path is an app's test that only the app's runner runs. */
export let appRun = (
  path: string,
  read: (path: string) => string = Deno.readTextFileSync,
): boolean => /(^|\/)apps\//.test(path) && tested(path) && appOnly(read(path))
