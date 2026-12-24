// Describe whether a query word is declared in an app's selected draft.
import { gathered, type Objects } from '@yaks/blob'
import { CallError, commandRef, refusalWords } from '@yaks/tools/errors'
import type { App } from '@yaks/platform/directory-types'
import type { Directory } from '@yaks/platform/directory'
import type { Who } from '@yaks/platform/caller'
import { manifest, VOCABS } from '@yaks/platform/manifest'
import { drafting, draftsOf, guessed } from './written.ts'

export let draftWord = async (raw: Objects, dir: Directory, app: App, who: Who, address: string, word: string) => {
    let draft = await guessed(dir, app, await draftsOf(dir, app), who)
    if (!draft) return
    let { files, root, view } = await drafting(
      raw,
      dir,
      app,
      draft,
    )
    let path = VOCABS.find((name) => Object.hasOwn(files, name))
    if (!path) return
    let targetArgs = { app: address, draft: draft.eid }
    let inspect = refusalWords(
      'Read the draft with ',
      commandRef('app_files', {
        ...targetArgs,
        op: 'read',
        path,
      }),
      '.',
    )
    let source = await view.open(`${root}/${path}`)
    if (!source || source.size > 1_048_576) {
      return refusalWords(
        `.${word} is missing from the live vocabulary. `,
        inspect,
      )
    }
    let bytes = await gathered({
      stream: await source.read(),
      size: source.size,
    })
    try {
      let doc = manifest(new TextDecoder().decode(bytes), path)
      let def = Object.hasOwn(doc.$defs ?? {}, word)
        ? doc.$defs?.[word]
        : undefined
      if (
        def && def.tool !== true && def.lens !== true && def.effect !== true &&
          def.rule !== true ||
        Object.hasOwn(doc.kinds ?? {}, word)
      ) {
        return refusalWords(
          `.${word} is declared in the draft's ${path}. Release it with `,
          commandRef('app_deploy', targetArgs),
          ', then retry the query.',
        )
      }
    } catch (error) {
      if (!(error instanceof CallError)) throw error
      return refusalWords(`The draft's ${path} could not be parsed. `, inspect)
    }
    return refusalWords(
      `.${word} is missing from the draft's ${path}. `,
      inspect,
    )
}
