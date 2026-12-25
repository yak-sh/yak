import { stub } from '@std/testing/mock'
import { equal, test } from '@yaks/testing'
import { CallError } from '@yaks/tools/errors'
import { settingsDrafts } from './settings-drafts-browser.ts'

// The door's answer: a page whose session ended is sent on to sign-in.
let reading = async (answer: () => Response) => {
  let place = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', {
    value: new URL('https://yaks.app/admin/calls'),
    configurable: true,
  })
  using _ = stub(globalThis, 'fetch', () => Promise.resolve(answer()))
  try {
    let error = await new Promise<unknown>((report) => {
      settingsDrafts({ scope: '/admin/calls', report, stash: false })
    })
    return error instanceof CallError ? ['refused', error.message] : [
      'failed',
      (error as Error).message,
    ]
  } finally {
    if (place) Object.defineProperty(globalThis, 'location', place)
    else delete (globalThis as { location?: unknown }).location
  }
}

let sent = (to: string, body: string) => {
  let response = new Response(body, { status: 200 })
  Object.defineProperties(response, {
    redirected: { value: true },
    url: { value: to },
  })
  return response
}

test('a settings draft read sent on to sign-in asks the person to sign in again', async () => {
  equal(
    await reading(() =>
      sent('https://yaks.app/login?return=%2F', '<!doctype html>')
    ),
    [
      'refused',
      'Sign in again to sync your settings draft. A recovery copy is kept on this device.',
    ],
  )
  equal(await reading(() => new Response('', { status: 503 })), [
    'failed',
    'Your settings draft could not sync. A recovery copy is kept on this device.',
  ])
})
