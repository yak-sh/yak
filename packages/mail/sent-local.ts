import type { Host } from '@yaks/host'
import { type History, reachOf, sentTo, type Source } from './sent.ts'

/** Read local and lent histories in one window, including address aliases the
 * lenders verified in their directories. Eids never go to discovery. */
export let correspondence = async (
  graph: Source,
  handles: string[],
  host?: Pick<Host, 'correspondence'> | null,
): Promise<History> => {
  let opened = Object.values(host?.correspondence ?? {})
  if (!opened.length) return sentTo(graph, handles)
  let { at } = await reachOf([graph], handles)
  let addresses = [...at.values()].flat()
  if (!addresses.length) return sentTo(graph, handles)
  let remote = await Promise.all(opened.map((open) => open(addresses)))
  return sentTo(
    [graph, ...remote.flatMap((one) => one.sources)],
    [...handles, ...remote.flatMap((one) => one.handles)],
  )
}
