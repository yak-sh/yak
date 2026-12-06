// Read release intent from Git so Workers Builds needs no tracker credentials.

type Git = (...args: string[]) => Promise<{ code: number; out: string }>

// A marked fix is a `Fixes-Platform-Bug: <bug eid or T-id>` line anywhere in
// a commit's message, not only in its trailers: Git reads trailers from the
// last paragraph alone, and a Co-Authored-By set apart by a blank line hides
// a mark above it.
let marked =
  /^Fixes-Platform-Bug:\s*(T-\d+|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})\s*$/gim

/** The platform fixes marked in commit messages. */
export let fixesIn = (messages: string): string[] => [
  ...new Set(messages.matchAll(marked).map((match) => match[1])),
]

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
  let log = (...range: string[]) => git('log', '--format=%B', ...range)
  let head = () => log('-1', 'HEAD')
  let read = serving ? await log(`${serving}..HEAD`) : await head()
  if (read.code && serving) read = await head()
  return read.code ? [] : fixesIn(read.out)
}
