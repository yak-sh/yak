// The release the Wire tells its log it serves: Cloudflare's per-deploy
// version id, or the human VERSION where that binding is absent, as it is in
// the probes. What the log does with it is packages/mcp/stream_test.ts's.
import { equal, test } from '@yaks/testing'
import { VERSION } from '@yaks/directory/running'
import { Wire } from './stream.ts'
import { state } from './testing.ts'

let spoken = async (env: { CF_VERSION_METADATA?: { id: string } }) => {
  let ctx = state('', false)
  let wire = new Wire(ctx, env)
  await wire.log.attach(
    new Request('http://wire/open', { headers: { 'mcp-session-id': 'abc' } }),
  )
  wire.log.close()
  return await ctx.storage.get('spoke')
}

test('a stream is remembered under the deploy that served it', async () => {
  equal(await spoken({ CF_VERSION_METADATA: { id: 'deploy-2' } }), {
    abc: 'deploy-2',
  })
  equal(await spoken({}), { abc: VERSION })
})
