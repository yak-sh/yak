// Connect the copy package's release plan to the app's files and space budget.
import {
  appWords,
  COLD,
  coldAsk,
  coldReader,
  COPY,
  type CopyFiles,
  type Feedback,
  isCopyFile,
  isWorded,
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
import type { Env } from './env.ts'
import { r2RawObjects } from '@yaks/platform/bucket'
import { metered } from './metered.ts'
import { keyed } from './platform-keys.ts'
import { refuse } from '@yaks/tools/arguments'
import { spanned } from '@yaks/workerd/hops'
import { TRANSLATED } from '@yaks/platform/operator-timing'
import { fullAt, hashed } from './tools.ts'
import { served } from '@yaks/platform/written'

let MODEL = '@cf/zai-org/glm-5.3-flash'
let decoder = new TextDecoder()
let encoder = new TextEncoder()

export let copyText = async (raw: Objects, files: Files, path: string) =>
  Object.hasOwn(files, path)
    ? decoder.decode(await raw.get(addressed(files[path])))
    : ''

export let writeCopyFiles = async (
  env: Env,
  space: Space,
  files: Files,
  texts: CopyFiles,
) => {
  let written = await hashed(
    Object.entries(texts).map(([path, text]) => ({
      path,
      bytes: encoder.encode(text),
    })),
  )
  if (!written.length) return files
  let full = await fullAt(env, space, written)
  if (full) throw refuse('space_full', full)
  let raw = r2RawObjects(env.BLOBS)
  await Promise.all(
    written.map((file) => raw.put(addressed(file.sha), file.bytes)),
  )
  return {
    ...files,
    ...Object.fromEntries(written.map(({ path, sha }) => [path, sha])),
  }
}

type Request = {
  messages: { role: string; content: string }[]
  response_format: { type: 'json_object' }
  max_tokens: number
}

// One request of the copy model, on the space's budget: its reply's text.
let asking = (env: Env, space: Space, visitor?: string) =>
async (
  input: Request,
): Promise<string> => {
  let run = metered(
    await keyed(env),
    () => Promise.resolve(space),
    undefined,
    visitor,
  )
  try {
    // The model's time, which a deploy's budget leaves out
    // (@yaks/platform/operator-timing `TRANSLATED`).
    let result = await spanned(TRANSLATED, () => run.run(MODEL, input))
    if (
      result == null || typeof result != 'object' ||
      !('response' in result) || typeof result.response != 'string'
    ) {
      throw new Error('The copy model returned no text')
    }
    return result.response
  } catch (error) {
    if (error instanceof ModelError && error.code == 'limit') {
      throw refuse('limit', error.message)
    }
    throw error
  }
}

/** The lines of a page a cold reader (@yaks/copy `coldReader`) finds odd,
 * read on the space's budget: one request of the copy model. */
export let coldRead = (env: Env, space: Space, page: Page): Promise<Odd[]> =>
  coldReader((instructions, text) =>
    asking(env, space)({
      messages: [
        { role: 'system', content: instructions },
        { role: 'user', content: text },
      ],
      response_format: { type: 'json_object' },
      max_tokens: 1024,
    })
  )(page)

// A cold read is kept by what it asked (the model, its instructions and the
// words), so the same words are read once, whichever preview asks again.
let READS = 'cold-reads/'

/** The lines of an app's words (@yaks/copy `appWords`) a cold reader finds
 * odd, read from `files` before any page of them renders: {@link coldRead}
 * once for each set of words and who it is for, and kept after. */
export let coldReadFiles = async (
  env: Env,
  space: Space,
  files: Files,
  audience?: string,
): Promise<Odd[]> => {
  let raw = r2RawObjects(env.BLOBS)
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
  let odd = await coldRead(env, space, page)
  await raw.put(key, encoder.encode(JSON.stringify(odd)))
  return odd
}

export let releaseCopy = async (
  env: Env,
  space: Space,
  app: App,
  candidate: Files,
  feedback?: Feedback & { visitor?: string },
  live?: Files,
) => {
  let paths = Object.keys(candidate).filter(isCopyFile)
  if (!paths.some((path) => path != COPY)) return candidate
  let raw = r2RawObjects(env.BLOBS)
  live ??= await served(raw, app, env)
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
  let translate = translating(asking(env, space, feedback?.visitor))
  return await writeCopyFiles(
    env,
    space,
    candidate,
    await translateFiles(before, after, translate, feedback),
  )
}
