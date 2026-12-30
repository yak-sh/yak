// The app host lends its stores, blob bindings, and page renderer to selling.
import { privateModels } from './config.ts'
import { ready } from './providers.ts'
import * as sale from '@yaks/selling/sale-routes'
import { imageVariant } from '@yaks/blob/blob-images'
import { outside } from '@yaks/workerd/defects'
import type { Answer, Asked } from './apps.ts'
import { blobPrefix } from '@yaks/blob/blob-prefix'
import type { Env } from './env.ts'
import { blobBytes } from '@yaks/serving/file-reads'
import { r2Objects } from '@yaks/platform/bucket'
import { page } from '@yaks/site/document'
import { keyed } from './platform-keys.ts'
import { sellingAt, storeOfSale } from './sell.ts'
import { asset } from '@yaks/platform/site-assets'
import { uploaded } from './uploads.ts'
import { signing } from '@yaks/serving/app-uploads'

let uploadAt =
  (env: Env): sale.SaleHost['upload'] => (space, app, bytes, file) =>
    uploaded(env, space, app, storeOfSale(env, space, app), bytes, file)

let bound = (env: Env): sale.SaleHost => ({
  ...sellingAt(env),
  upload: uploadAt(env),
  bytes: (space, app, sha, range, method) =>
    blobBytes(env, app, blobPrefix(space, app), sha, range, method),
  resize: (space, app, base) =>
    imageVariant(
      app.eid,
      base,
      env.IMAGES,
      signing(env),
      undefined,
      undefined,
      { store: r2Objects(env.BLOBS), prefix: blobPrefix(space, app) },
      outside(env.CLOCK),
    ),
  references: (space, app) => ({
    bucket: env.BLOBS,
    // A draft's rows began as the live app's and name its customers' photos,
    // which a draft erasing an order would erase, so it keeps its own.
    scope: blobPrefix(space, app) +
      (app.branch == null ? '' : `@${app.branch}/`),
    images: env.IMAGES,
    ready: async () => ready(await keyed(env), 'openai', privateModels),
  }),
  page: (params, ...parts) => page(env, params, ...parts),
  givingScript: () => asset(env, '_giving.js'),
})

export let saleDoor: Answer = (at) =>
  sale.saleDoor({ ...at, env: bound(at.env) })
export let showGiving = (at: Asked, shown: URL) =>
  sale.showGiving({ ...at, env: bound(at.env) }, shown)
export let fundSettings = (
  at: Omit<Parameters<typeof sale.fundSettings>[0], 'env'> & { env: Env },
  ...args: [
    Parameters<typeof sale.fundSettings>[1],
    Parameters<typeof sale.fundSettings>[2],
  ]
) => sale.fundSettings({ ...at, env: bound(at.env) }, ...args)
export let keepArtifact = (
  env: Env,
  ...args: Tail<Parameters<typeof sale.keepArtifact>>
) => sale.keepArtifact(uploadAt(env), ...args)

type Tail<T> = T extends [unknown, ...infer Rest] ? Rest : never
