// `operator_attachment`: a file a person sent their Operator, copied into one
// of their apps.
import type { Bucket } from '@yaks/blob'
import type { Door } from '@yaks/durable-object/door'
import { vouched } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import type { AppUploads } from '@yaks/serving/app-uploads'
import type { Tool } from '@yaks/session'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { refuse } from '@yaks/tools/arguments'
import type { FileSource } from './operator-files.ts'

/** What a host lends the copy: the app a call names, admitted to write, its
 * store, and how its uploads are kept. */
export type CopyHost<E, C> = {
  env: E & { BLOBS: Pick<Bucket, 'get'> }
  inApp: (
    ctx: C,
    args: Record<string, unknown>,
  ) => Promise<{ space: Space; app: App; who: Parameters<typeof vouched>[0] }>
  store: (space: Space, app: App) => Door
  uploads: () => Promise<Pick<AppUploads<E>, 'acceptsOf' | 'filed'>>
}

/** The tool, offered where a request's files can be read. */
export let attachmentTools =
  <E, C>(host: CopyHost<E, C>) => (ctx: C, files?: FileSource): Tool[] =>
    files
      ? [{
        name: 'operator_attachment',
        title: 'Copy an attachment into an app',
        step: {
          doing: 'Copying an attachment into %{app}…',
          done: 'Copied an attachment into %{app}',
          icon: 'upload',
        },
        description:
          "Copy a file from this request into an app by its zero-based index. On a follow-up without files, the index uses the preceding request that carried files. The app extracts its text for search. Answers blob, the id a row's file property takes (an app's `blob`, served at ./api/blob/<blob>), with the attachment eid, the url it is served at, its name, mime and bytes. The app's notes say which row it belongs on.",
        parameters: {
          type: 'object',
          properties: { index: { type: 'integer' }, app: { type: 'string' } },
          required: ['index', 'app'],
        },
        run: async (args, context) => {
          let file = (await files(context!))[Number(args.index)]
          if (!file) {
            throw refuse(
              'arguments',
              'Choose an attachment index from the request.',
            )
          }
          let { space, app, who } = await host.inApp(ctx, args)
          let kept = await host.env.BLOBS.get(file.key)
          if (!kept) throw new Error('Operator attachment is missing')
          let graph = metaOf(
            host.store(space, app),
            vouched({ ...who, actor: space.eid, via: context!.session }),
          )
          let { acceptsOf, filed } = await host.uploads()
          let saved = await filed(
            host.env,
            space,
            app,
            graph,
            { stream: kept.body, size: file.size },
            file.mime,
            file.name,
            await acceptsOf(host.env, space, app),
          )
          await graph.apply(saved.bundles, KERNEL)
          return JSON.stringify({
            blob: saved.sha,
            attachment: saved.use,
            url: saved.url,
            name: file.name,
            mime: saved.mime,
            bytes: file.size,
          })
        },
      }]
      : []
