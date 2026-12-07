// Connect the copy package's release plan to the app's files and space budget.
import {
  coldReader,
  COPY,
  type CopyFiles,
  type Feedback,
  isCopyFile,
  type Odd,
  type Page,
  translateFiles,
  translating,
} from '@yaks/copy'
import { ModelError } from '@yaks/model'
import { addressed, type Files } from '@yaks/platform/versions'
import type { Objects } from '@yaks/blob'
import type { App, Space } from './directory.ts'
import type { Env } from './env.ts'
import { r2RawObjects } from './lib/objects.ts'
import { metered } from './metered.ts'
import { keyed } from './platform-keys.ts'
import { refuse } from './tool.ts'
import { fullAt, hashed } from './tools.ts'
import { served } from './written.ts'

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
    let result = await run.run(MODEL, input)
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
