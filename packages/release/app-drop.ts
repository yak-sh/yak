// Deploying by dropping a file (T-34230): `POST /deploy` on a space's own
// hostname, taking one `.zip` of an app's files or one page of HTML, and
// answering the page that says what is live. Jeff: "can we add one other
// simple deploy method? a droppable file input to deploy either a zip of files
// or like a single index.html?"
//
// It is the one door here a person walks through with no assistant at all, so
// it is a plain multipart form (the host's page) and every no it answers is
// a sentence on a page rather than a code in a body.
//
// What it does with what it took is not written here: form.ts and @yaks/blob/unzip
// turn the bytes into files as they arrive, each pinned at its content address
// and let go before the next (draft-files.ts `pinning`), so a drop is bounded by the
// space's room and not the Worker's memory (T-124990). Then the three tools an
// agent would call do the rest — `app_new` where the name is new, the write
// half of `app_files`, `app_deploy`, each lent by the host. So a
// drop lands under the same room, the same member guard and the same version
// bump as everything else, and there is no second implementation of a deploy
// to keep in step with the first.
//
// The guard is `writes` (@yaks/member): a space's owner or editor deploys,
// nobody else — the same rule as an app's file door, which is not the
// app's `access` bargain. An app's `access` says what a stranger may do with
// its data; its bytes are always a member's.
import { apex, type Host as Site } from '@yaks/platform/host'
import { type Directory, url as addressOf } from '@yaks/directory/directory'
import type { App, Role, Space } from '@yaks/platform/directory-types'
import type { Who } from '@yaks/platform/caller'
import { hostOf, route } from '@yaks/platform/routes'
import { SLUG } from '@yaks/platform/names'
import { type Drafting, pinning, wrotePinned } from './draft-files.ts'
import { unfolded, unzip } from '@yaks/blob/unzip'
import { FILES } from '@yaks/platform/plans'
import { writes } from '@yaks/member'
import { caught } from '@yaks/workerd/defects'
import { holding, type Objects } from '@yaks/blob'
import { type Bytes, capped } from '@yaks/blob/reader'
import { type Part, parts } from '@yaks/blob/form'
import { refuse } from '@yaks/tools/arguments'
import type { Change } from './written.ts'
import { CallError } from '@yaks/tools/errors'
import { ReleaseRefusal } from './draft-choice.ts'

// How many bytes a drop's files may hold waiting on their puts at once
// (draft-files.ts `pinning`). The isolate's 128 MB also holds the file being
// unpacked, the request's chunks and everything else the Worker is doing.
let HELD = 16 * 2 ** 20

// A file's own name, with any folders a browser sent in front of it gone
// (a directory drop names `pics/cat.png`) and nothing that could escape left.
let basename = (name: string) => (name.split(/[/\\]/).pop() ?? '').slice(0, 200)

/// slugged('Recipes.zip') -> 'recipes'
/// slugged('My Photo Album.zip') -> 'my-photo-album'
/// slugged('index.html') -> ''
/// slugged('...') -> ''
/** What to call the app, from what the file is called — the same rule the page
 * runs in the browser (the host's page), here for the browser that ran no
 * script. A bare `index.html` says nothing about an app, so it names none and
 * the person is asked. */
export let slugged = (name: string): string => {
  let stem = basename(name).replace(/\.[a-z0-9]+$/i, '').toLowerCase()
  if (stem == 'index') return ''
  let slug = stem.replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '')
    .slice(0, 63)
  return SLUG.test(slug) ? slug : ''
}

// What a new app is called until somebody says otherwise: its own name, said
// the way a person would write it.
let titled = (slug: string) =>
  slug.replace(/-+/g, ' ').replace(/^./, (c) => c.toUpperCase())

// A part's body as a stream, refused past the room the space has.
let roomy = (body: AsyncGenerator<Bytes>, room: number) => {
  let held = 0
  return new ReadableStream<Uint8Array>({
    pull: async (c) => {
      let got = await body.next()
      if (got.done) return c.close()
      held += got.value.byteLength
      if (held > room) {
        return c.error(
          refuse('limit', 'That file is more than this space has room for.'),
        )
      }
      c.enqueue(got.value)
    },
    cancel: () => void body.return(undefined),
  })
}

// The files a drop carries, pinned one by one as they arrive: a zip is its
// entries, and anything else is itself, at its own name.
let opened = async (
  file: Part,
  room: number,
  pins: ReturnType<typeof pinning>,
) => {
  let name = file.filename ?? ''
  if (!/\.zip$/i.test(name) && file.type != 'application/zip') {
    // Held only until a first byte comes: an empty file is no file.
    let bytes = await holding({ stream: roomy(file.body, room) }, 0)
    if (!(bytes instanceof Uint8Array) || bytes.length) {
      await pins.pin({ path: basename(name), bytes })
    }
    return await pins.pinned()
  }
  for await (
    let entry of unzip(file.body, room, {
      notZip: "That isn't a zip — drop a .zip of your app's files, or a " +
        'single index.html.',
      outside: (path) =>
        `${path} in that zip points outside the app — a zip of the app's ` +
        'own files, with no ../ and no absolute paths.',
      tooBig: 'That unpacks to more than this space has room for.',
    })
  ) await pins.pin(entry)
  return unfolded(await pins.pinned())
}

/** What a drop's form carried. */
export type Received = {
  /** the name typed beside the file */
  asked: string
  /** the file's own name */
  name: string
  files: Change[]
  message?: string
}

/** What the page answering a drop says: the release, or why there is none. */
export type Dropped =
  | { space: string; why: string; status: number }
  | {
    space: string
    slug: string
    url: string
    version: number
    files: string[]
  }

/** What a host lends a drop by one person. */
export type Dropping = {
  /** make an empty app at this name (app_new) */
  made: (space: Space, slug: string, title: string) => Promise<unknown>
  /** the app, where this person may write its source */
  admitted: (space: Space, slug: string) => Promise<
    { space: Space; app: App; who: Who }
  >
  drafting: Drafting
  /** release a draft as this person, answering the version it made */
  release: (
    at: { space: Space; app: App },
    draft: string | null,
    message: string,
  ) => Promise<number>
}

/** What a host lends the drop door. */
export type DropHost<E extends Site> = {
  directory: (env: E) => Directory
  /** the bucket's own keys */
  raw: (env: E) => Objects
  whoIs: (
    req: Request,
    env: E,
    roleOf: (person: string) => Promise<Role | null>,
    space: string,
  ) => Promise<Who>
  /** the page a drop is answered with */
  dropped: (said: Dropped, env: E) => Response | Promise<Response>
  nothingHere: (env: E) => Response | Promise<Response>
  dropping: (
    env: E,
    by: { dir: Directory; person: string; req: Request },
  ) => Dropping
}

/**
 * What a drop's form carries, read as it arrives: the name typed beside the
 * file, the file's own name, and the files it is, each pinned at its content
 * address as it comes out, with no more than `held` bytes waiting on their
 * puts at once (draft-files.ts `pinning`). No files when it carries none.
 */
export let received = async (
  req: Request,
  blobs: Objects,
  room: number,
  held: number = HELD,
): Promise<Received> => {
  let asked = ''
  let message: string | undefined
  let name = ''
  let files: Change[] = []
  for await (let part of parts(req)) {
    if (part.name == 'slug') {
      asked = new TextDecoder().decode(
        await capped(part.body, 1024, () =>
          refuse(
            'arguments',
            'That name cannot be an address — letters, digits and hyphens.',
          )),
      ).trim().toLowerCase()
    } else if (part.name == 'message') {
      message = new TextDecoder().decode(
        await capped(
          part.body,
          16_384,
          () => refuse('arguments', 'The release message is too long.'),
        ),
      )
    } else if (part.name == 'file' && part.filename && !name) {
      name = part.filename
      files = await opened(part, room, pinning(blobs, held))
    }
  }
  return { asked, name, files, message }
}

/** The door a drop is posted to, on a space's own hostname. */
export let dropDoor = <E extends Site>(
  host: DropHost<E>,
): (req: Request, env: E) => Promise<Response> =>
async (req, env) => {
  let r = route(hostOf(req, env), new URL(req.url).pathname, env)
  let dir = host.directory(env)
  let space = r.space ? await dir.space(r.space) : null
  if (!space) return await host.nothingHere(env)
  let no = (why: string, status = 400) =>
    host.dropped({ space: space!.slug, why, status }, env)
  let who = await host.whoIs(
    req,
    env,
    (p) => dir.role(space!, p),
    space!.eid,
  )
  // Signing in is the way through for a stranger; for somebody signed in who
  // is nobody here, there is no way through and the sentence says whose it is
  // to give.
  if (!writes(who.role)) {
    return who.person
      ? no(
        `${space.slug}.${
          apex(env)
        } is not yours to deploy to — its owner can ` +
          'make you an editor.',
        403,
      )
      : no(
        `Sign in at https://${apex(env)}/login first — deploying here is for ` +
          'whoever this space belongs to.',
        401,
      )
  }
  let form
  try {
    form = await received(
      req,
      host.raw(env),
      FILES[space.tier ?? 'free'],
    )
  } catch (e) {
    caught(e, { request: 'read upload', space: space.slug })
    return no(
      e instanceof CallError
        ? e.summary
        : 'The upload did not finish. Please try again.',
    )
  }
  try {
    if (!form.files.length) {
      return no('Pick a file first — a .zip of the app, or one index.html.')
    }
    let slug = form.asked || slugged(form.name)
    if (!slug) {
      return no(
        'What should the app be called? A zip is named after itself, but ' +
          'index.html needs a name typed beside it — recipes, say.',
      )
    }
    if (!SLUG.test(slug)) {
      return no(
        `${slug} cannot be an address — letters, digits and hyphens, ` +
          'starting with a letter or a digit.',
      )
    }
    if (!form.message?.trim()) {
      return no('Describe what changed before releasing your app.')
    }
    let as = host.dropping(env, { dir, person: who.person!, req })
    // A name nobody has taken is a new app; a name that is somebody's is an
    // update of it, which is what dropping the same zip twice means. app_new
    // refuses a slug that exists, so asking first is what tells the two apart.
    if (!await dir.app(space, slug)) {
      await as.made(space, slug, titled(slug))
    }
    // The member guard again, and this time it is the tool's own: `inApp` is
    // what every write in tools.ts goes through.
    let it = await as.admitted(space, slug)
    let { paths, draft } = await wrotePinned(
      as.drafting,
      space,
      it.app,
      it.who,
      form.files,
    )
    let version = await as.release(it, draft, form.message)
    return await host.dropped({
      space: space.slug,
      slug,
      url: addressOf(space, it.app, env),
      version,
      files: paths,
    }, env)
  } catch (e) {
    if (e instanceof ReleaseRefusal) return no(e.message)
    caught(e, { request: 'POST /deploy', space: space.slug })
    return no(
      e instanceof CallError && (e.code == 'space_full' || e.code == 'limit')
        ? 'Free up space before uploading more files.'
        : 'The upload could not be confirmed. Check your app before trying again.',
    )
  }
}
