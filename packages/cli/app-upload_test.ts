import { equal, test } from '@yaks/testing'
import { address } from '@yaks/blob'
import { appUpload } from './app-upload.ts'
import type { Rpc } from './rpc.ts'

test('a local public upload requests a digest and sends the same bytes, printing the public URL', async () => {
  let asked: unknown
  let put: unknown
  let output = ''
  let ask: Rpc = (_method, params) => {
    asked = params
    return Promise.resolve({
      structuredContent: {
        result: [{
          output: {
            value: {
              url: 'https://example.com/api/upload',
              headers: { authorization: 'Bearer scoped' },
            },
          },
        }],
      },
    })
  }
  await appUpload(
    { app: 'box', local: '/a/cover.png', path: 'image/cover.png' },
    {
      ask,
      json: false,
      out: (line) => output = line,
    },
    () => Promise.resolve(new Blob(['png'])),
    async (url, init) => {
      put = [
        url,
        init?.method,
        new Headers(init?.headers).get('authorization'),
        await new Response(init?.body).text(),
      ]
      return Response.json({
        url: 'https://example.com/box/image/cover.png',
        path: 'image/cover.png',
      })
    },
  )
  equal(asked, {
    name: 'app_upload_link',
    arguments: {
      app: 'box',
      path: 'image/cover.png',
      name: 'cover.png',
      mime: 'image/png',
      bytes: 3,
      sha256: address('png'),
    },
  })
  equal(put, ['https://example.com/api/upload', 'PUT', 'Bearer scoped', 'png'])
  equal(output, 'https://example.com/box/image/cover.png')
})
