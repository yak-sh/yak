// The app gateway lends the platform's document doors
// (@yaks/documents/document-door) its authorized store, models and rasterizer.
import * as door from '@yaks/documents/document-door'
import type { Hit } from '@yaks/documents/document-search'
import { KERNEL } from '@yaks/platform/meta'
import { caught } from '@yaks/workerd/defects'
import type { Answer } from './apps.ts'
import { appStore } from './directory.ts'
import { modelAccess, modelRun } from './models.ts'

export let documents: Answer = (asked) =>
  door.documents({
    ...asked,
    search: (body) =>
      appStore(asked.env.STORE, asked.space, asked.app, asked.env).consume(
        '/documents/search',
        async (res) => {
          if (!res.ok) {
            throw new Error(
              'Search failed: ' + res.status + ' ' + await res.text(),
            )
          }
          return res.json() as Promise<Hit[]>
        },
        { method: 'POST', body: JSON.stringify(body) },
        KERNEL,
      ),
    modelAccess: () => modelAccess(asked),
    answer: async (input) =>
      await modelRun({
        ...asked,
        path: '/ai/run',
        req: new Request(asked.req.url, {
          method: 'POST',
          headers: asked.req.headers,
          body: JSON.stringify({ model: door.ANSWER, input }),
        }),
      }),
    failed: (error) =>
      caught(error, { request: asked.path, app: asked.app.slug }),
  })

export let pdf: Answer = (asked) =>
  door.pdfDoor({ ...asked, raster: asked.env.RASTER })
