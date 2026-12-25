// The directory's relayed effects, run by the kernel over the directory's door.
import type { Event } from '@yaks/effects'
import { mint } from '@yaks/graph'
import { token } from '@yaks/graph/guard'
import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import { KERNEL } from '@yaks/store/meta'
import { directoryRelay } from './directory-relay.ts'
import type { Env } from './env.ts'
import { fresh } from './probe.ts'
import { meta } from './speaks.ts'

let env!: Env
let k = await fresh({}, (given: Env) => void (env = given))
let at = (eid: string): Event => ({
  kind: 'created',
  entity: { eid },
  name: '',
  at: new Date().toISOString(),
})

test('the kernel has the code of each effect the workers relay', async () => {
  let relay = directoryRelay(env)
  let failed: string[] = []
  for (
    let name of [
      'sign_up',
      'operator_funds',
      'issue_plan_invoice',
      'reward_referral',
      'badge_referral_update',
      'app_feedback',
      'support_reply',
      'support_title',
      'chat_dm_arrived',
      'chat_linked',
      'attribute_writes',
      'notify_trash',
      'make_sample',
      'clear_sample',
      'clear_face_templates',
      'sweep_install',
      'member_letter_prove',
      'member_letter_send',
      'outreach_write',
      'outreach_read',
      'report_refusals',
      'push_receipts',
      'forget_replays',
      'embed_texts',
    ]
  ) {
    let { error } = await relay.effect(name, at(mint()), false)
    if (error) failed.push(`${name}: ${error.message}`)
  }
  equal(failed, [])
})

test("the directory's bookkeeping door clears a value and keeps no copy", async () => {
  let eid = mint(), said = { id: 'm1', text: 'hello', author: { id: 'u' } }
  await meta(env).apply([{
    entity: { eid },
    chat_dm: { via: 'none', account: 'u', said },
  }], KERNEL)
  let [held] = await meta(env).query(line`.entity.eid=${eid}&.chat_dm`, {
    trusted: true,
    live: true,
  })
  await meta(env).book!([{
    entity: { eid },
    chat_dm: { said: null },
    $was: {
      chat_dm: { said: token((held.chat_dm as { said: unknown }).said) },
    },
  }])
  let [now] = await meta(env).query(line`.entity.eid=${eid}&.chat_dm`, {
    trusted: true,
    live: true,
  })
  equal(!!(now.chat_dm as { said?: unknown }).said, false)
  equal(await meta(env).trash!([eid]), [])
  await k.settled()
})
