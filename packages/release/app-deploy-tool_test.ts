// What a deploy asks of the caller before it acts on the live release.
import { test, throws } from '@yaks/testing'
import type { Reach } from '@yaks/platform/tool-reach'
import { deploy } from './app-deploy-tool.ts'
import type { AppWork } from './app-tools.ts'

let reach = { admin: () => Promise.resolve(false) } as unknown as Reach
let work = { deploying: {} } as unknown as AppWork

test('only the platform admin repairs or relinks a live release', async () => {
  for (
    let args of [{ repair_vocab: '{}' }, { clean_page_links: 'report' }]
  ) {
    await throws(() => deploy(reach, work, args), 'platform admin required')
  }
})
