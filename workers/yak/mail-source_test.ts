// Preserved inbound originals use a private namespace, outside published files.
import { equal, test, throws } from '@yaks/testing'
import { memoryBucket } from '../../packages/blob/testing.ts'
import type { Incoming } from '@yaks/host/senders'
import type { Env } from './env.ts'
import { keepMail, type MailCapture } from '@yaks/cloudflare-mail/source'
import { r2RawObjects } from '@yaks/platform/bucket'

let mail: Incoming = {
  from: 'relay@example.com',
  to: 'Space.App@yaks.app',
  headers: new Headers(),
  text: 'hello',
  html: '<p>hello</p>',
  attachments: [{
    name: 'original.bin',
    type: 'application/x-unknown',
    bytes: new Uint8Array([0, 255]),
  }],
}

test('original mail and unsupported attachments remain recoverable without public files', async () => {
  let { bucket: BLOBS } = memoryBucket()
  let objects = r2RawObjects(BLOBS)
  let key = await keepMail(objects, mail)
  equal(key.startsWith('mail-source/space.app%40yaks.app/'), true)
  equal(await keepMail(objects, mail), key)
  let saved = new TextDecoder().decode(
    await (await BLOBS.get(key))!.arrayBuffer(),
  )
  let source = JSON.parse(saved) as MailCapture
  equal(source.html, mail.html)
  equal(
    new Uint8Array(
      await (await BLOBS.get(source.attachments[0].key))!.arrayBuffer(),
    ),
    mail.attachments[0].bytes,
  )
})

test('a source storage failure rejects intake instead of acknowledging lost data', async () => {
  let { bucket: BLOBS } = memoryBucket()
  BLOBS.put = () => Promise.reject(new Error('unavailable'))
  await throws(() => keepMail(r2RawObjects(BLOBS), mail), 'unavailable')
})

let { fresh } = await import('./probe.ts')
let { arrives, rfc822 } = await import(
  '../../packages/cloudflare-mail/testing.ts'
)
let sources = memoryBucket()
let k = await fresh({}, (env) => {
  env.BLOBS = sources.bucket as Env['BLOBS']
})
let raw = rfc822({
  'Content-Type': 'text/html',
  'X-Unselected': 'original',
}, '<p>Original HTML</p>')

test('the email door preserves the complete source even when its mailbox refuses it', async () => {
  try {
    let reply = await arrives(k, {
      from: 'sender@example.com',
      to: 'absent@yaks.app',
      raw,
    })
    equal(reply.status, 400)
    let key = [...sources.held.keys()].find((key) => key.endsWith('.json'))!
    equal(key.startsWith('mail-source/absent%40yaks.app/'), true)
    let saved = JSON.parse(
      new TextDecoder().decode(sources.held.get(key)),
    ) as MailCapture
    equal(new TextDecoder().decode(sources.held.get(saved.sources[0].key)), raw)
    equal(saved.html?.trim(), '<p>Original HTML</p>')
  } finally {
    await k.stop()
  }
})
