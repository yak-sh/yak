// The words a worker process speaks (./worker.ts).
import { equal, test } from '@yaks/testing'
import { speaking } from './worker.ts'

test("a worker speaks its whole stack's words, and runs only its own effects", () => {
  let mail = '@yaks/mail'
  let post = { use: '@yaks/resend', facets: ['graph' as const] }
  let config = speaking({
    plugins: [
      mail,
      '@yaks/resend',
      { use: '@yaks/blob', with: { store: {} } },
      { use: '@yaks/serving', facets: ['routes'] },
    ],
    workers: { letters: { realtime: true, plugins: [mail, post] } },
  }, 'letters')
  equal(config.workers, {
    letters: {
      realtime: true,
      plugins: [
        mail,
        post,
        { use: '@yaks/resend', facets: ['vocab'] },
        { use: '@yaks/blob', facets: ['vocab'] },
      ],
    },
  })
})
