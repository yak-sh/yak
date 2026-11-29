// Read the metadata of an upload by its content address, through the app's store.
import type { Bundle } from '@yaks/graph'
import { line } from '@yaks/query'

export type FileMetadata = {
  taken_at?: string
  camera_make?: string
  camera_model?: string
  orientation?: number
  latitude?: number
  longitude?: number
  altitude?: number
  caption?: string
  keywords?: string[]
  people?: string[]
  author?: string
  created_at?: string
  modified_at?: string
}

/** Read an original upload's metadata in one query. Null means no visible scan
 * yet. An empty object means the scan found no supported fields. */
export let metadata = async (
  query: (filter: string) => Promise<unknown>,
  blob: string,
): Promise<FileMetadata | null> => {
  let [row] = await query(line`.entity.eid=${blob} .blob .metadata`) as Bundle[]
  return row?.metadata as FileMetadata | undefined ?? null
}
