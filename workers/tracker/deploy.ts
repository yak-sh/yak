#!/usr/bin/env -S deno run -A
// The tracker's deploy door: @yaks/cloudflare/confirm, with the tracker's own
// canary, a probe its queue carries and its object groups.
import { confirm } from '@yaks/cloudflare/confirm'
import * as system from '@yaks/process/system'
import { canary, Failed } from '@yaks/tracker/hosted'
import { ready, root } from './wrangler.ts'

let url = system.env.get('TRACKER_URL')
if (!url) throw Error('build needs TRACKER_URL')
await ready()
system.exit(
  await confirm({
    root,
    name: 'tracker',
    canary: (hash, secret) => canary(url, hash, secret),
    failed: (error) => error instanceof Failed,
  }),
)
