import { assertRejects } from '@std/assert'
import { test } from '@yaks/testing'
import type { Quote } from '@yaks/host/payments'
import { runtime } from './runtime.ts'

// A live seller whose platform refuses the checkout: the refusal's own
// sentence reaches the error the app reports, not a bare status.
test('a refused checkout carries the platform’s reason', async () => {
  let APP = {
    fetch: (path: string) =>
      Promise.resolve(
        path.startsWith('/query')
          ? Response.json([{
            print_service: {
              preview: false,
              product: 'text',
              margin: 0,
              contact: 'a@b.c',
            },
          }])
          : Response.json({
            error: {
              code: 'arguments',
              message: 'success and cancel stay inside this app',
            },
          }, { status: 400 }),
      ),
  }
  let ports = await runtime(
    { APP, LULU_KEY: 'k', LULU_SECRET: 's' },
    {
      name: 'PrintBound',
      base: new URL('https://print.example/'),
      success: (order) => `receipt?order=${order}`,
      cancel: 'studio',
    },
  )
  await assertRejects(
    () => ports.checkout({ id: 'q' } as Quote, { source: 's', seller: 's' }),
    Error,
    '/pay/checkout failed (400): success and cancel stay inside this app',
  )
})
