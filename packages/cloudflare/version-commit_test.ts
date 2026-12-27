import { equal, test } from '@yaks/testing'
import { versionCommit } from './version-commit.ts'

let sha = '739f56b25cae820c8541a8b4a1ade2f7a6c7e9be'

test('a version answers the commit its deploy message names', async () => {
  let asked: string[] = []
  let go = ((url: string | URL | Request) => {
    asked.push(String(url))
    return Promise.resolve(Response.json({
      success: true,
      result: {
        id: 'v1',
        annotations: { 'workers/message': `${sha} Subject` },
      },
    }))
  }) as typeof fetch
  let env = { CF_ACCOUNT: 'acct', CF_WORKERS_TOKEN: 't' }
  equal(await versionCommit(env, 'yak', 'v1', go), sha)
  equal(asked, [
    'https://api.cloudflare.com/client/v4/accounts/acct/workers/scripts/yak/versions/v1',
  ])
})
