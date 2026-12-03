import { pageScript as script } from '@yaks/platform/page-script'
import { failing } from './defects.ts'
import { sharing } from './lib/shared.ts'

export type { Scripts } from '@yaks/platform/page-script'

export let pageScript = (
  assets: Parameters<typeof script>[0],
  at: string,
  version: number,
  scripts: Parameters<typeof script>[3],
) => script(assets, at, version, scripts, failing('page script'), sharing)
