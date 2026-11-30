/** A client for an app whose store owns query evaluation.
 * @module
 */
import type { Vocab } from '@yaks/vocab'
import { editQuery } from './edit-query.ts'
import {
  type Remote,
  remote as browser,
  type RemoteOpts as BrowserOpts,
} from './remote-browser.ts'

export type { Edit, Remote } from './remote-browser.ts'
export { type FileMetadata, metadata } from './remote-browser.ts'

export type RemoteOpts = Omit<BrowserOpts, 'editPlanner'> & {
  shape?: () => Promise<Vocab>
}

export let remote = ({ shape, ...opts }: RemoteOpts): Remote =>
  browser({
    ...opts,
    editPlanner: shape && (async () => {
      let vocab = await shape()
      return (line) => editQuery(line, vocab)
    }),
  })
