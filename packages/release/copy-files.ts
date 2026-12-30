// Connect the copy package's release plan to the app's files and space budget.
import {
  appWords,
  COLD,
  coldAsk,
  coldReader,
  COPY,
  type CopyFiles,
  type Edited,
  type Feedback,
  isCopyFile,
  isWorded,
  noting,
  type Odd,
  type Page,
  translateFiles,
  translating,
} from '@yaks/copy'
import { sha256 } from '@yaks/graph/sha256'
import { ModelError } from '@yaks/model'
import { addressed, type Files } from '@yaks/platform/versions'
import type { Objects } from '@yaks/blob'
import type { App, Space } from '@yaks/platform/directory-types'
import { refuse } from '@yaks/tools/arguments'
import { spanned } from '@yaks/workerd/hops'
import { TRANSLATED } from './stages.ts'
import { type Change, hashed } from './written.ts'

let MODEL = '@cf/zai-org/glm-5.3-flash'
/** What a host lends an app's copy: its bucket, the files an app serves, why a
 * space has no room for a write ('' when it has), and the model a space's
 * budget pays for. */
export type Copies = {
  raw: Objects
  serving: (app: App) => Promise<Files>
  full: (space: Space, sent: Change[]) => Promise<string>
  model: (
    space: Space,
    visitor?: string,
  ) => Promise<{ run: (model: string, input: Asked) => Promise<unknown> }>
}

/** One request of the copy model. */
export type Asked = {
  messages: { role: string; content: string }[]
  response_format: { type: 'json_object' }
  max_tokens: number
  chat_template_kwargs?: { enable_thinking: boolean }
}

// What is read of the model's reply: its text, and why it stopped.
type Answered = {
  response?: unknown
  choices?: { finish_reason?: string }[]
}

let decoder = new TextDecoder()
let encoder = new TextEncoder()

/** A file's text among `files`, or '' where they hold none at `path`. */
export let copyText = async (
  raw: Objects,
  files: Files,
  path: string,
): Promise<string> =>
  Object.hasOwn(files, path)
    ? decoder.decode(await raw.get(addressed(files[path])))
    : ''

/** `files` with `texts` written into them, refused where the space is full. */
export let writeCopyFiles = async (
  host: Pick<Copies, 'raw' | 'full'>,
  space: Space,
  files: Files,
  texts: CopyFiles,
): Promise<Files> => {
  let written = await hashed(
    Object.entries(texts).map(([path, text]) => ({
      path,
      bytes: encoder.encode(text),
    })),
  )
  if (!written.length) return files
  let full = await host.full(space, written)
  if (full) throw refuse('space_full', full)
  let { raw } = host
  await Promise.all(
    written.map((file) => raw.put(addressed(file.sha), file.bytes)),
  )
  return {
    ...files,
    ...Object.fromEntries(written.map(({ path, sha }) => [path, sha])),
  }
}

// One request of the copy model, on the space's budget: its reply's text.
let asking =
  (host: Pick<Copies, 'model'>, space: Space, visitor?: string) =>
  async (
    input: Asked,
  ): Promise<string> => {
    let model = await host.model(space, visitor)
    try {
      // The model's time, which a deploy's budget leaves out
      // (@yaks/operator/operator-timing `TRANSLATED`).
      // Its tokens are sized for the answer, so none go to reasoning.
      let result = await spanned(
        TRANSLATED,
        () =>
          model.run(MODEL, {
            ...input,
            chat_template_kwargs: { enable_thinking: false },
          }),
      ) as Answered | null
      let text = result?.response
      if (typeof text != 'string' || !text.trim()) {
        let why = result?.choices?.[0]?.finish_reason
        throw new Error(
          `The copy model returned no text${why ? ` (finished: ${why})` : ''}`,
        )
      }
      return text
    } catch (error) {
      if (error instanceof ModelError && error.code == 'limit') {
        throw refuse('limit', error.message)
      }
      throw error
    }
  }

/** The lines of a page a cold reader (@yaks/copy `coldReader`) finds odd,
 * read on the space's budget: one request of the copy model. */
export let coldRead = (
  host: Pick<Copies, 'model'>,
  space: Space,
  page: Page,
): Promise<Odd[]> =>
  coldReader((instructions, text) =>
    asking(host, space)({
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      max_tokens: 1024,
    })
  )(page)

/** The note an edit's release carries, drafted from the edit and its page on
 * the space's budget: one request of the copy model. */
export let copyNote = (
  host: Pick<Copies, 'model'>,
  space: Space,
  edit: Edited,
): Promise<string> => noting(asking(host, space))(edit)

// A cold read is kept by what it asked (the model, its instructions and the
// words), so the same words are read once, whichever preview asks again.
let READS = 'cold-reads/'

/** The lines of an app's words (@yaks/copy `appWords`) a cold reader finds
 * odd, read from `files` before any page of them renders: {@link coldRead}
 * once for each set of words and who it is for, and kept after. */
export let coldReadFiles = async (
  host: Pick<Copies, 'raw' | 'model'>,
  space: Space,
  files: Files,
  audience?: string,
): Promise<Odd[]> => {
  let { raw } = host
  let worded = Object.keys(files).filter(isWorded)
  let page: Page = {
    text: appWords(Object.fromEntries(
      await Promise.all(
        worded.map(async (path) =>
          [path, await copyText(raw, files, path)] as const
        ),
      ),
    )),
    for: audience,
  }
  if (!page.text) return []
  let key = READS + sha256(JSON.stringify([MODEL, COLD, coldAsk(page)]))
  let kept = await raw.read(key)
  if (kept) return JSON.parse(decoder.decode(kept))
  let odd = await coldRead(host, space, page)
  await raw.put(key, encoder.encode(JSON.stringify(odd)))
  return odd
}

/** A release's files with its changed words translated into each locale it
 * keeps, on the space's budget. */
export let releaseCopy = async (
  host: Copies,
  space: Space,
  app: App,
  candidate: Files,
  feedback?: Feedback & { visitor?: string },
  live?: Files,
): Promise<Files> => {
  let paths = Object.keys(candidate).filter(isCopyFile)
  if (!paths.some((path) => path != COPY)) return candidate
  let { raw } = host
  live ??= await host.serving(app)
  let standing = Object.keys(live).filter(isCopyFile)
  if (
    !feedback && paths.length == standing.length &&
    paths.every((path) => candidate[path] == live[path])
  ) return candidate
  let texts = async (paths: string[], files: Files) =>
    Object.fromEntries(
      await Promise.all(paths.map(async (path) =>
        [path, await copyText(raw, files, path)] as const
      )),
    )
  let [before, after] = await Promise.all([
    texts(standing, live),
    texts(paths, candidate),
  ])
  let translate = translating(asking(host, space, feedback?.visitor))
  return await writeCopyFiles(
    host,
    space,
    candidate,
    await translateFiles(before, after, translate, feedback),
  )
}
