// Save in edit mode (edit-mode.ts): the snippets a member drafted on an app's
// page, set in its copy.json (@yaks/copy) and released. A private static app
// can carry its declaration and publish the changed files in one commit.
// Both paths record a version and merge against the release they replace.
//
// Undo is app_rollback's path: the release Save made goes back to the one it
// replaced, while it is still the live one.
import {
  changeNote,
  compatible,
  COPY,
  type Feedback,
  language,
  localeFile,
  LOCALES,
  locales,
  parse,
  same,
  set,
  type Value,
  valueAt,
} from '@yaks/copy'
import { visitorKey } from '@yaks/workerd/rate'
import { seedy } from '@yaks/platform/file-rules'
import { appCodes } from '@yaks/member/app-authority'
import {
  addressed,
  BUILT,
  deployedOver,
  type Files,
} from '@yaks/platform/versions'
import type { Door } from '@yaks/durable-object/door'
import { Stale } from '@yaks/graph/errors'
import { sha256 } from '@yaks/graph/sha256'
import { background, caught } from '@yaks/workerd/defects'
import type { App, Space } from '@yaks/platform/directory-types'
import type { Objects } from '@yaks/blob'
import { copyText, writeCopyFiles } from './copy-files.ts'
import { hashed } from './written.ts'
import { atRelease, filesOf, staged } from './release-files.ts'
import type { Who } from '@yaks/platform/caller'
import { clock } from '@yaks/workerd/timing'
import { refuse } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import {
  released,
  releaseNotice,
  releaseUpdate,
  type Releasing,
} from './app-release.ts'
import {
  overtaken,
  record,
  releaseMessage,
  releaseOf,
  versions,
  waiting,
} from './release-record.ts'
import { served } from './written.ts'
import { proposeAppChange } from './app-proposal-tool.ts'

/** What a host lends a save, as the person making it. */
export type Saving = {
  releasing: Releasing
  /** what a proposal is lent */
  proposing: () => Parameters<typeof proposeAppChange>[0]
  /** hand a translation note to the app's owners: a member's own to the
   * first, to be read when they next look, a visitor's to each */
  noted: (note: {
    space: Space
    app: App
    owners: string[]
    id: string
    said: string
    member: boolean
  }) => Promise<unknown>
}

/** What a save answers: the version it released, or the live one where
 * nothing it was sent differed, and the keys it changed. */
export type Saved = { version: number | null; keys: string[] }

/** A fault in the deployed app, independent of the member’s edit. */
export class MalformedCopy extends CallError {}

let deployedCopy = (text: string) => {
  try {
    return parse(text)
  } catch (e) {
    throw new MalformedCopy('arguments', (e as Error).message)
  }
}

/** The snippets and lists of `sent` that change the copy file. */
export let changing = (text: string, sent: Record<string, Value>): string[] => {
  let copy = deployedCopy(text)
  return Object.keys(sent).filter((key) => !same(valueAt(copy, key), sent[key]))
}

// What a release or proposal says: the person's note, or, where they left it
// blank, the words that changed.
let described = (
  note: unknown,
  text: string,
  sent: Record<string, Value>,
  keys: string[],
) => {
  if (note != null && (typeof note != 'string' || note.trim())) {
    return releaseMessage(note)
  }
  let copy = deployedCopy(text)
  return changeNote(keys.map((key) => [valueAt(copy, key), sent[key]]))
}

let text = (value: unknown) => typeof value == 'string'

/** Snippets as a request sends them: an object of key to its text, or to a
 * list's items' text. */
export let snippets = (value: unknown): Record<string, Value> => {
  let ok = value != null && typeof value == 'object' && !Array.isArray(value) &&
    Object.entries(value).every(([key, sent]) =>
      key.trim() &&
      (text(sent) || Array.isArray(sent) && sent.every(text))
    )
  if (!ok || !Object.keys(value as object).length) {
    throw refuse(
      'arguments',
      'copy is an object of snippet key to its text, or a list of texts',
    )
  }
  return value as Record<string, Value>
}

let decoder = new TextDecoder()
let encoder = new TextEncoder()

let carried = (app: App, files: Files) =>
  app.worker === '' && !!app.declaration &&
  !Object.keys(files).some((p) =>
    p.startsWith(BUILT) || p == 'package.json' ||
    p == 'wrangler.json' || p == 'wrangler.jsonc' ||
    !app.seeded && seedy(p)
  )

let changedCopy = async (text: string, sent: Record<string, Value>) => {
  let next = set(text, sent)
  let [file] = await hashed([{ path: COPY, bytes: encoder.encode(next) }])
  return { next, file }
}

let roomFor = async (
  host: Saving,
  space: Space,
  file: Awaited<ReturnType<typeof changedCopy>>['file'],
) => {
  let full = await host.releasing.copies().full(space, [file])
  if (full) throw refuse('space_full', full)
}

// A private unpublished app has no edge pages to purge. The app row's
// compare-and-swap replaces the release and records its history together.
// A concurrent release or save makes us read and merge against its result.
let savedPrivately = async (
  host: Saving,
  space: Space,
  app: App,
  who: Who,
  store: Door,
  sent: Record<string, Value>,
  note: unknown,
): Promise<Saved | undefined> => {
  let raw = host.releasing.raw
  let c = host.releasing.clock ?? clock()
  for (;;) {
    let live = await waiting(host.releasing.directory, space, app, who)
    if (live.access != 'private' || live.published || !live.source) return
    let index = await atRelease(raw, live.source)
    if (!index || Object.hasOwn(index, LOCALES)) return
    let files = live.commit
      ? await served(raw, live, host.releasing.git)
      : filesOf(index)
    if (!carried(live, files)) return
    let copy = index[COPY]
    let text = copy?.text ??
      (copy ? decoder.decode(await raw.get(copy.key)) : '')
    let keys = changing(text, sent)
    if (!keys.length) return { version: live.version ?? null, keys }
    let message = described(note, text, sent, keys)
    let { file, next } = await changedCopy(text, sent)
    await roomFor(host, space, file)
    let source = releaseOf(space, live)
    let candidate = { ...live, source }
    let stage = staged(raw, { ...files, [COPY]: file.sha }, source)
    let [head, pinned] = await Promise.all([
      host.releasing.directory.deployHead(live),
      c.time('snapshot', () => stage.finish({}, live.source, { [COPY]: next })),
      raw.put(addressed(file.sha), file.bytes),
      host.releasing.declarations.of(space, live).then((words) =>
        host.releasing.declarations.keep(
          space,
          candidate,
          live.declaration!,
          words,
        )
      ),
    ])
    let version = head.newest + 1
    try {
      await c.time(
        'record',
        () =>
          record(
            host.releasing.directory,
            who,
            candidate,
            version,
            pinned.files,
            '',
            {
              head,
              declaration: live.declaration!,
              sourceWas: live.source,
              accessWas: live.access,
              speaks: head.speaks,
              message,
              git: host.releasing.recording,
            },
          ),
      )
    } catch (error) {
      if (!overtaken(error, live)) throw error
      host.releasing.directory.reread()
      if (error instanceof Stale && error.prop == 'access') return
      continue
    }
    background(releaseNotice(store, version, {
      request: 'POST /api/save',
      space: space.slug,
      app: app.slug,
    }))
    background(
      releaseUpdate(host.releasing, space, live, who, message).catch((
        error,
      ) =>
        caught(error, {
          request: 'save update',
          space: space.slug,
          app: app.slug,
        })
      ),
    )
    return { version, keys }
  }
}

type Edition = { locale?: unknown; source?: unknown; version?: unknown }

let editsOf = async (
  raw: Objects,
  live: Files,
  sent: Record<string, Value>,
  edition: Edition,
) => {
  let config = edition.locale == null
    ? null
    : locales(await copyText(raw, live, LOCALES))
  let lang = edition.locale == null ? undefined : language(edition.locale)
  if (
    edition.locale != null &&
    (!lang || !config || !Object.hasOwn(config.languages, lang))
  ) {
    throw refuse('arguments', 'Choose one of the app’s translation languages.')
  }
  let path = lang ? localeFile(lang) : COPY
  let text = await copyText(raw, live, path)
  let keys = changing(text, sent)
  if (!keys.length) return { keys, texts: {}, text }
  let texts = { [path]: set(text, sent, path) }
  if (lang && config) {
    let source = deployedCopy(await copyText(raw, live, COPY))
    let seen = snippets(edition.source)
    let marks = new Map(Object.entries(config.languages[lang].sources ?? {}))
    for (let key of keys) {
      let original = valueAt(source, key)
      if (
        original === undefined || !Object.hasOwn(seen, key) ||
        !same(original, seen[key])
      ) {
        throw refuse(
          'stale',
          'The source text changed. Reload to see it beside your draft.',
        )
      }
      if (!compatible(original, sent[key])) {
        throw refuse(
          'arguments',
          'Keep the source’s named slots and the number of list items.',
        )
      }
      marks.set(key, { source: original, human: true })
    }
    config.languages[lang].sources = Object.fromEntries(marks)
    texts[LOCALES] = JSON.stringify(config, null, 2) + '\n'
  }
  return { keys, texts, text }
}

/** Save the person's copy and translate changed source keys in that release. */
export let saved = async (
  host: Saving,
  space: Space,
  app: App,
  who: Who,
  store: Door,
  sent: Record<string, Value>,
  note: unknown,
  edition: Edition = {},
): Promise<Saved> => {
  if (edition.locale == null && app.access == 'private' && !app.published) {
    let quick = await savedPrivately(host, space, app, who, store, sent, note)
    if (quick) return quick
  }
  let raw = host.releasing.raw
  let edits = (live: Files) => editsOf(raw, live, sent, edition)
  let { keys, text } = await edits(
    await served(raw, app, host.releasing.git),
  )
  if (!keys.length) return { version: app.version ?? null, keys }
  let { version } = await released(host.releasing, space, app, who, store, {
    message: described(note, text, sent, keys),
    purgeInBackground: true,
    over: async (live) => {
      let draft = await edits(live)
      return await writeCopyFiles(
        host.releasing.copies(),
        space,
        live,
        draft.texts,
      )
    },
  })
  return { version, keys }
}

/** Keep the pencil's edits as a proposal against the release they were
 * merged into. The usual reviewer releases these same files. */
export let proposedCopy = async (
  host: Saving,
  space: Space,
  app: App,
  who: Who,
  sent: Record<string, Value>,
  note: unknown,
  edition: Edition & { role?: unknown } = {},
): Promise<
  Saved | Awaited<ReturnType<typeof proposeAppChange>> & { keys: string[] }
> => {
  let raw = host.releasing.raw
  let live = await served(raw, app, host.releasing.git)
  let { keys, texts, text } = await editsOf(raw, live, sent, edition)
  if (!keys.length) return { version: app.version ?? null, keys }
  let files = Object.entries(texts).map(([path, content]) => ({
    path,
    content,
  }))
  let proposal = await proposeAppChange(
    host.proposing(),
    { space, app, who },
    {
      role: edition.role,
      copy: true,
      request: described(note, text, sent, keys),
      files,
    },
  )
  return { ...proposal, keys }
}

/** Add a language and release its full translation. */
export let addLanguage = async (
  host: Saving,
  space: Space,
  app: App,
  who: Who,
  store: Door,
  sent: { locale?: unknown; source?: unknown },
): Promise<{ version: number | null; lang: string }> => {
  let lang = language(sent.locale)
  if (!lang || localeFile(lang) == LOCALES) {
    throw refuse('arguments', 'Enter a language tag such as sv, es or pt-BR.')
  }
  let raw = host.releasing.raw
  let added = async (live: Files) => {
    if (!Object.hasOwn(live, COPY)) {
      throw refuse('missing', 'This app has no copy.json.')
    }
    let config = locales(await copyText(raw, live, LOCALES)) ?? {
      default: language(sent.source) ?? 'en',
      languages: {},
    }
    if (lang == config.default || Object.hasOwn(config.languages, lang)) return
    config.languages[lang] = {}
    return JSON.stringify(config, null, 2) + '\n'
  }
  if (!await added(await served(raw, app, host.releasing.git))) {
    return { version: app.version ?? null, lang }
  }
  let { version } = await released(host.releasing, space, app, who, store, {
    message: `Add ${lang} copy`,
    purgeInBackground: true,
    over: async (live) => {
      let config = await added(live)
      return config
        ? await writeCopyFiles(host.releasing.copies(), space, live, {
          [LOCALES]: config,
        })
        : live
    },
  })
  return { version, lang }
}

/** A note is data for a single translation, with the app's opt-in and budget. */
export let suggested = async (
  host: Saving,
  space: Space,
  app: App,
  who: Who,
  store: Door,
  req: Request,
  sent: Edition & { key?: unknown; note?: unknown },
): Promise<{ version: number }> => {
  let lang = language(sent.locale)
  let key = typeof sent.key == 'string' ? sent.key : ''
  let note = typeof sent.note == 'string' ? sent.note.trim() : ''
  if (!lang || !key || key.length > 300 || !note || note.length > 1000) {
    throw refuse(
      'arguments',
      'Name a translated snippet and write a note of up to 1,000 characters.',
    )
  }
  let member = appCodes(who)
  let raw = host.releasing.raw
  let verify = async (live: Files) => {
    let config = locales(await copyText(raw, live, LOCALES))
    if (
      !config || !Object.hasOwn(config.languages, lang) ||
      (!member && !config.suggestions) ||
      valueAt(parse(await copyText(raw, live, COPY)), key) === undefined
    ) {
      throw refuse(
        'missing',
        'Translation suggestions are unavailable for this snippet.',
      )
    }
  }
  await verify(await served(raw, app, host.releasing.git))
  let owners = await host.releasing.directory.owners(space)
  let [owner] = owners
  if (!owner) {
    throw refuse('missing', 'The app has no owner to receive this note.')
  }
  let feedback: Feedback = { lang, key, note }
  let result = await released(
    host.releasing,
    space,
    app,
    {
      person: member ? who.person : owner,
      role: member ? who.role : 'owner',
      actor: app.eid,
    },
    store,
    {
      message: `Apply translation feedback for ${lang} copy`,
      expectedVersion: typeof sent.version == 'number'
        ? sent.version
        : app.version ?? undefined,
      purgeInBackground: true,
      copyFeedback: {
        ...feedback,
        ...member ? {} : { visitor: visitorKey(who, req) },
      },
      over: async (live) => {
        await verify(live)
        let id = 'copy-' +
          sha256(JSON.stringify([app.version, lang, key, note]))
        let said = `Translation feedback for ${lang} snippet ${
          JSON.stringify(key)
        }: ${JSON.stringify(note)}`
        await host.noted({ space, app, owners, id, said, member })
        return live
      },
    },
  )
  return { version: result.version }
}

/** The release `version` made, taken back to the one it replaced, while it
 * is still live. Answers the version live now. */
export let undone = async (
  host: Saving,
  space: Space,
  app: App,
  who: Who,
  store: Door,
  version: unknown,
): Promise<{ version: number }> => {
  if (!Number.isSafeInteger(version)) {
    throw refuse('arguments', 'version is the version Save released')
  }
  if (app.version != version) {
    throw refuse('stale', `v${version} is no longer live`)
  }
  let all = await versions(host.releasing.directory, app)
  let live = all.find((v) => v.version == version)
  let want = live &&
    deployedOver(all, await host.releasing.directory.switches(app), live)
  if (!want) {
    throw refuse('missing', `v${version} replaced no version to go back to`)
  }
  let back = await released(host.releasing, space, app, who, store, {
    target: want,
    expectedVersion: version as number,
    keep: true,
  })
  return { version: back.version }
}

/** The saves as a page's doors call them, each over what `lend` makes of its
 * caller. */
export let pageSaves = <C>(lend: (caller: C) => Saving): {
  MalformedCopy: typeof MalformedCopy
  snippets: typeof snippets
  saved: Over<C, typeof saved>
  proposedCopy: Over<C, typeof proposedCopy>
  addLanguage: Over<C, typeof addLanguage>
  suggested: Over<C, typeof suggested>
  undone: Over<C, typeof undone>
} => {
  let over =
    <A extends unknown[], R>(save: (host: Saving, ...args: A) => R) =>
    (caller: C, ...args: A): R => save(lend(caller), ...args)
  return {
    MalformedCopy,
    snippets,
    saved: over(saved),
    proposedCopy: over(proposedCopy),
    addLanguage: over(addLanguage),
    suggested: over(suggested),
    undone: over(undone),
  }
}

type Over<C, F> = F extends (host: Saving, ...args: infer A) => infer R
  ? (caller: C, ...args: A) => R
  : never
