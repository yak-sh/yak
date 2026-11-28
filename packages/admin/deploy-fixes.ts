// Read release intent from Git so Workers Builds needs no tracker credentials.

type Git = (...args: string[]) => Promise<{ code: number; out: string }>

let format = '%(trailers:key=Fixes-Platform-Bug,valueonly,unfold)'
let reference =
  /^(?:T-\d+|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i

/** Production fixes among the commits the next promotion carries. Workers
 * Builds can skip a commit's own build, so the whole pending range counts. */
export let pendingFixes = async (
  git: Git,
  serving?: string,
): Promise<string[]> => {
  if (
    serving &&
    (await git('rev-parse', '--is-shallow-repository')).out == 'true' &&
    (await git('merge-base', '--is-ancestor', serving, 'HEAD')).code
  ) {
    await git(
      'fetch',
      '--quiet',
      '--no-tags',
      '--deepen=64',
      '--filter=tree:0',
      'origin',
      'HEAD',
    )
  }
  let log = (...range: string[]) => git('log', `--format=${format}`, ...range)
  let head = () => log('-1', 'HEAD')
  let read = serving ? await log(`${serving}..HEAD`) : await head()
  if (read.code && serving) read = await head()
  return read.code ? [] : [
    ...new Set(
      read.out.split('\n').map((line) => line.trim()).filter((id) =>
        reference.test(id)
      ),
    ),
  ]
}
