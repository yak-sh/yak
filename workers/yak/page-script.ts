import {
  pageScript as script,
  scriptsName as named,
} from '@yaks/platform/page-script'
import { failing } from '@yaks/workerd/defects'
import { sharing } from '@yaks/workerd/shared'

export type { Scripts } from '@yaks/platform/page-script'

export let pageScript = (
  assets: Parameters<typeof script>[0],
  at: string,
  version: number,
  scripts: Parameters<typeof script>[3],
) => script(assets, at, version, scripts, failing('page script'), sharing)

/** The name of the page scripts this deploy weaves, or null, reported, when
 * they could not be read. */
export let scriptsName = (assets: Parameters<typeof named>[0]) =>
  named(assets, sharing).catch((e) => {
    failing('page script')(e)
    return null
  })
