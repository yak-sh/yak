// What an app beside the chat is made of (@yaks/operator/app-canvas
// `appMaking`), as the page graph's door reads it for the person (./page-graph-door.ts):
// what its draft declares and the pages it holds, read from the draft as it
// stands (written.ts `drafting`), its workflow in its live store, and its
// draft's preview link and when it was last written. No store holds this, so
// it is read whole, and read again whenever what it is read from moves: where
// its drafts stand, which the directory answers as a read of the person
// (@yaks/operator/app-canvas `appDrafted`), and its builders and their edges in its own store.
import type { Kept } from '@yaks/api/reached'
import { workflow } from '@yaks/builders/workflow'
import type { Directory } from '@yaks/directory/directory'
import type { Bundle } from '@yaks/graph'
import { digest } from '@yaks/graph/sha256'
import type { AppTarget } from '@yaks/identity/admission'
import { vouched, type Who } from '@yaks/platform/caller'
import type { App, Space } from '@yaks/platform/directory-types'
import { appDrafted } from '@yaks/platform/names'
import { type Built, line } from '@yaks/query'
import type { Frame } from '@yaks/reach'
import { madeOf, pagesOf } from '@yaks/release/app-made'
import { appStarter } from '@yaks/release/app-starter'
import { editedAt } from '@yaks/release/draft-choice'
import {
  type AppDraft,
  drafting,
  draftsOf,
  theirs,
  type Written,
} from '@yaks/release/written'
import { VOCABS } from '@yaks/store/manifest'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { watching } from '@yaks/store/store-sockets'
import { CallError } from '@yaks/tools/errors'
import { caught } from '@yaks/workerd/defects'
import {
  draftAuthors,
  type Making,
  makingRow,
  shownDrafts,
} from './app-canvas.ts'

type Found = AppTarget

/** What a host lends the reading of an app being made. */
export type CanvasHost<E> = {
  /** the app as this person may write its code, refused where they may not */
  code: (
    env: E,
    dir: Directory,
    who: Who,
    at: { space: string; app: string },
  ) => Promise<AppTarget>
  /** the bucket's own keys */
  objects: (env: E) => Parameters<typeof drafting>[0]
  git: (env: E) => Parameters<typeof drafting>[1]['git']
  /** whether this host makes preview links */
  links: (env: E) => boolean
  /** a draft's preview address */
  link: (
    env: E,
    dir: Directory,
    space: Space,
    app: App,
    who: Who,
    draft: AppDraft,
  ) => Promise<string>
  /** the directory's store, watched for where drafts stand */
  directoryDoor: (env: E) => Parameters<typeof watching>[0]
}

/** An app being made, read once or live. */
export type CanvasReads<E> = {
  making: (
    env: E,
    dir: Directory,
    who: Who,
    eid: string,
  ) => Promise<Bundle[]>
  watchMaking: (
    env: E,
    dir: Directory,
    who: Who,
    eid: string,
    sink: (frame: Kept) => void,
  ) => () => void
}

/** Reads of an app being made, over what a host lends. */
export let canvasReads = <E>(host: CanvasHost<E>): CanvasReads<E> => {
  // The app `eid` as `who` may open it with the tools' own access (tool.ts
  // `inApp`); null for one they may not open, or one gone.
  let opened = async (
    env: E,
    dir: Directory,
    who: Who,
    eid: string,
  ): Promise<{ space: Space; found: Found } | null> => {
    let at = await dir.appAt(eid)
    if (!at) return null
    let found = await host.code(env, dir, who, {
      space: at.space.slug,
      app: at.app.slug,
    })
      .catch((e) => e instanceof CallError ? null : Promise.reject(e))
    return found ? { space: at.space, found } : null
  }

  // The workflow the app's live store holds: its builders and the `requires`
  // edges between them, as the person may read them. A store that cannot be
  // read draws no steps, and the failure is reported.
  let stepsOf = async (found: Found, space: Space) => {
    let read = (q: Built) =>
      metaOf(found.store, { ...vouched(found.who), 'x-yak-observe': '1' })
        .query(q)
    try {
      let [builders, edges] = await Promise.all([
        read(line`.builder&*`),
        read(line`.requires&*`),
      ])
      return workflow([...builders, ...edges])
    } catch (error) {
      caught(error, {
        request: 'app workflow',
        space: space.slug,
        app: found.app.slug,
      })
      return []
    }
  }

  let draftList = async (
    dir: Directory,
    app: App,
    drafts: AppDraft[],
    own: AppDraft | null,
    written: (app: App, draft: string) => Promise<Written[]>,
  ) => {
    let bases = drafts.map((d) => d.base ?? 0).filter((v) =>
      v < (app.version ?? 0)
    )
    let numbers = bases.length
      ? [...new Set([app.version!, ...bases])].filter(Boolean)
      : []
    let [entries, versions] = await Promise.all([
      Promise.all(
        drafts.map(async (draft) => ({
          draft,
          rows: await written(app, draft.eid),
        })),
      ),
      Promise.all(numbers.map((version) => dir.deployAt(app, version))),
    ])
    let names = await dir.writers(
      entries.flatMap(({ draft, rows }) => draftAuthors(draft, rows)),
    )
    return shownDrafts(
      entries,
      names,
      versions.filter((v) => v != null),
      app.version,
      own?.eid,
    )
  }

  // What the app is made of, from the draft the person and their Operator
  // write in (written.ts `theirs`).
  let makingOf = async (
    env: E,
    dir: Directory,
    space: Space,
    found: Found,
  ): Promise<Making> => {
    let { app } = found
    let rows = new Map<string, Promise<Written[]>>()
    let written = (app: App, draft?: string) => {
      if (!draft) return dir.written(app)
      let read = rows.get(draft) ?? dir.written(app, draft)
      rows.set(draft, read)
      return read
    }
    let drafts = await draftsOf({ ...dir, written }, app)
    let own = theirs(drafts, found.who)
    let [draft, list, steps] = await Promise.all([
      drafting(
        host.objects(env),
        { written, git: host.git(env) },
        app,
        own,
      ),
      draftList(dir, app, drafts, own, written),
      stepsOf(found, space),
    ])
    let decoded = (bytes: Uint8Array | null) =>
      bytes ? new TextDecoder().decode(bytes) : ''
    let file = VOCABS.find((p) => p in draft.files)
    let words = file ? await draft.view.read(`${draft.root}/${file}`) : null
    // The starter stays editable in the draft. Show the app's data and commands
    // first, then open Preview when the builder writes a page.
    let starter = app.version || !draft.files['main.tsx']
      ? null
      : appStarter(app.title)
    let untouched = starter &&
        draft.files['main.tsx'] === await digest(starter['main.tsx'])
      ? starter['index.html']
      : null
    let pages = pagesOf(
      (await Promise.all(
        Object.keys(draft.files).filter((p) => p.endsWith('.html')).map(
          async (
            p,
          ): Promise<[string, string]> => [
            p,
            decoded(await draft.view.read(`${draft.root}/${p}`)),
          ],
        ),
      )).filter(([path, html]) =>
        path != 'style-guide.html' &&
        (path != 'index.html' || html != untouched)
      ),
    )
    let shown = !!pages.length && draft.unreleased && host.links(env) &&
      draft.of
    return {
      made: madeOf(words && decoded(words), file),
      pages,
      steps,
      draft: shown
        ? await host.link(env, dir, space, app, found.who, draft.of!)
        : null,
      edited: shown ? editedAt(shown, draft.rows) : null,
      drafts: list,
    }
  }

  /** The app `eid` being made, as `who` may see it: its row, or none for an app
   * they may not open, or one gone. */
  let making = async (
    env: E,
    dir: Directory,
    who: Who,
    eid: string,
  ): Promise<Bundle[]> => {
    let open = await opened(env, dir, who, eid)
    if (!open) return []
    let now = await makingOf(env, dir, open.space, open.found)
    return [makingRow(who.person!, eid, now)]
  }

  /** The app `eid` being made, live: `sink` hears its row now and each time
   * what it is read from moves, each frame the whole answer, until what this
   * returns is called. One read runs at a time, and moves while it runs are
   * read once after it. */
  let watchMaking = (
    env: E,
    dir: Directory,
    who: Who,
    eid: string,
    sink: (frame: Kept) => void,
  ): () => void => {
    let closed = false, reading = false, again = false
    let stops: (() => void)[] = []
    let read = async () => {
      if (reading) return void (again = true)
      reading = true
      try {
        do {
          again = false
          let bundles = await making(env, dir, who, eid)
          if (!closed) sink({ bundles, reset: true })
        } while (again && !closed)
      } catch (error) {
        if (!closed) sink({ refused: error })
      } finally {
        reading = false
      }
    }
    // A store's first answer is what was read already; each after it moves.
    let moved = () => {
      let first = true
      return (frame: Frame) => {
        if (first || !frame.bundles) return void (first = false)
        read()
      }
    }
    opened(env, dir, who, eid).then((open) => {
      if (closed) return
      if (!open) return sink({ bundles: [], reset: true })
      let { app, store } = open.found
      stops.push(
        watching(
          host.directoryDoor(env),
          'directory',
          appDrafted(eid),
          moved(),
          { ...vouched(who), ...KERNEL },
          '/person/ws',
        ),
        watching(
          store,
          app.slug,
          '.builder | .requires',
          moved(),
          { ...vouched(open.found.who), 'x-yak-observe': '1' },
        ),
      )
      read()
    }, (error) => closed || sink({ refused: error }))
    return () => {
      closed = true
      for (let stop of stops) stop()
    }
  }

  return { making, watchMaking }
}
