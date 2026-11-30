import { assertEquals } from '@std/assert'
import { test } from '@yaks/testing'
import { gitCredential } from './git-credential.ts'

let request = (host: string, path: string) =>
  `protocol=https\nhost=${host}\npath=${path}\n\n`

test('the Git helper exchanges the signed-in account for a grant for this space', async () => {
  let password = await gitCredential(
    request('jeff.yaks.app', '.git'),
    () => Promise.resolve('oauth-credential'),
    (token) => (method, params) => {
      assertEquals(token, 'oauth-credential')
      assertEquals(method, 'tools/call')
      assertEquals(params, {
        name: 'grant',
        arguments: { space: 'jeff', hours: 1 / 12 },
      })
      return Promise.resolve({
        content: [{ type: 'text', text: 'yak login yaks_example' }],
      })
    },
  )
  assertEquals(password, 'username=yak\npassword=yaks_example\n')
})

test('the Git helper ignores unrelated hosts and paths without reading credentials', async () => {
  let touched = () => {
    throw new Error('attempted to read credentials')
  }
  for (
    let input of [
      request('jeff.yaks.app.example.org', '.git'),
      request('jeff.yaks.app', 'docs/example'),
      request('yaks.app', '.git'),
    ]
  ) {
    assertEquals(await gitCredential(input, touched, touched), undefined)
  }
})
