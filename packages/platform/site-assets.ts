import { type Host, url } from './host.ts'

declare const YAK_NAMED: Record<string, string> | undefined
declare const YAK_IMPORTS: Record<string, string[]> | undefined

export let NAMES: Record<string, string> = typeof YAK_NAMED == 'undefined'
  ? {}
  : YAK_NAMED
export let IMPORTS: Record<string, string[]> = typeof YAK_IMPORTS == 'undefined'
  ? {}
  : YAK_IMPORTS

/** Where a page fetches one of the site's files: its content-made address,
 * which the browser keeps for good, or its source's where none was made. */
export let asset = (
  env: Host,
  name: string,
  names = NAMES,
  base: string = url(env, '/'),
): string => base + (names[name] ?? name)

/** The store client's content-made name below an app's `api/` (apps.ts
 * `api`), or null where none was made. */
export let client = (names = NAMES): string | null =>
  names['_client.js']?.replace(/^_yak\/_/, '') ?? null
