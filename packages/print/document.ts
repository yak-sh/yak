import {
  compose,
  cover,
  type Draft,
  fragment,
  merge,
  type Read,
} from './composition.ts'
import { inspect, type Inspected, opened, preflight } from './inspection.ts'
import { count, type Product, shaped } from './layout.ts'
import { DocumentInputError, supplied } from './document-errors.ts'
export { DocumentInputError } from './document-errors.ts'

export type Artifact = { blob: string; hash: string; pages: number }
export type Page = Inspected & {
  role: 'interior' | 'cover'
  blob: string
  hash: string
  blank: boolean
}
export type Manifest = {
  revision: string
  specification: Product
  title: string
  interior: Artifact
  cover: Artifact
  pages: Page[]
}
export type DocumentIO = {
  read: Read
  put(bytes: Uint8Array, mime: string): Promise<string>
  /** The page drawn as a PNG, and whether it carries colored ink. */
  preview(
    pdf: Uint8Array,
    page: number,
  ): Promise<{ image: Uint8Array; color: boolean }>
}
export type Preparation = {
  specification: Product
  draft: Draft
  parts: Artifact[]
  collated?: Artifact[]
  content?: number
  interior?: Artifact
  cover?: Artifact
  inspected?: { interior: Inspected[]; cover: Inspected[] }
  pages: Page[]
}
export type { Draft, PageSource } from './composition.ts'
export type { Product } from './layout.ts'

export let hash = async (bytes: Uint8Array): Promise<string> => {
  let value = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes))
  return [...new Uint8Array(value)].map((n) => n.toString(16).padStart(2, '0'))
    .join('')
}
let digest = (value: unknown) =>
  hash(new TextEncoder().encode(JSON.stringify(value)))

let artifact = async (
  io: DocumentIO,
  bytes: Uint8Array,
  pages: number,
): Promise<Artifact> => ({
  blob: await io.put(bytes, 'application/pdf'),
  hash: await hash(bytes),
  pages,
})
let previews = async (
  io: DocumentIO,
  spec: Product,
  bytes: Uint8Array,
  inspected: Inspected[],
  role: Page['role'],
  content: number,
) => {
  let pages: Page[] = []
  // One composed page at a time: a book never holds every decoded bitmap.
  for (let page of inspected) {
    let { image: bytesPage, color } = await io.preview(bytes, page.number)
    if (role == 'interior' && spec.coloring && color) {
      throw new DocumentInputError(
        'Coloring interior page ' + page.number + ' contains colored ink',
      )
    }
    pages.push({
      ...page,
      role,
      blank: role == 'interior' && page.number > content,
      blob: await io.put(bytesPage, 'image/png'),
      hash: await hash(bytesPage),
    })
  }
  return pages
}

/** The least resolution a finished book's own artwork may print at. Below
 * the 300 dpi PrintBound draws at, pictures soften; below this they blur. */
export let FINISHED = 150

export let start = (spec: Product, draft: Draft): Preparation => {
  if (
    draft.wrap &&
    (!draft.pages?.length || draft.front || draft.back || draft.backText)
  ) {
    throw new DocumentInputError(
      'Give the wrap with the interior pictures, without separate front or back artwork or back text.',
    )
  }
  if (!!draft.interior != !!draft.cover) {
    throw new DocumentInputError('Upload both interior and cover PDFs')
  }
  if (
    [draft.interior, draft.markdown, draft.pages?.length, draft.pdf]
      .filter(Boolean).length != 1
  ) {
    throw new DocumentInputError(
      draft.pdf
        ? 'Give either a finished PDF or the book’s words and pictures, not both'
        : 'Choose Markdown or ordered page artwork',
    )
  }
  if (!draft.interior && draft.pages?.length) {
    try {
      count(spec, draft.pages.length)
    } catch (error) {
      throw new DocumentInputError((error as Error).message)
    }
  }
  return {
    specification: structuredClone(spec),
    draft: structuredClone(draft),
    parts: [],
    pages: [],
  }
}

/** A finished book's PDF as ordered pages. Its first page's shape chooses
 * the trim among the product's kind; a front cover drawn from the PDF itself
 * leaves the interior. Its own artwork prints down to `FINISHED` dpi and may
 * carry live transparency. */
let planned = async (state: Preparation, io: DocumentIO) => {
  let draft = state.draft, bytes = await io.read(draft.pdf!)
  return await supplied(async () => {
    let pdf = await opened(bytes), first = pdf.getPage(0).getTrimBox()
    let spec: Product = {
      ...shaped(state.specification, first.width, first.height),
      floor: FINISHED,
      transparency: true,
    }
    let cover = draft.front == draft.pdf ? draft.frontPage ?? 1 : 0
    let pages = pdf.getPageIndices().map((i) => i + 1)
      .filter((page) => page != cover)
      .map((page) => ({ kind: 'page' as const, blob: draft.pdf, page }))
    if (!pages.length) {
      throw new DocumentInputError('The PDF needs pages besides its cover')
    }
    count(spec, pages.length)
    return { ...state, specification: spec, draft: { ...draft, pages } }
  })
}

/** How far a preparation has come: the page previews made, and, once its
 * interior and cover are made and their pages counted, how many it makes.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let page = {} as never, state = { pages: [page] } as never
 * equal(progress(state), { prepared: 1 })
 * let counted = { pages: [page], inspected: { interior: [page, page], cover: [page] } }
 * equal(progress(counted as never), { prepared: 1, total: 3 })
 * ``` */
export let progress = (state: Preparation) => ({
  prepared: state.pages.length,
  ...state.inspected
    ? {
      total: state.inspected.interior.length + state.inspected.cover.length,
    }
    : {},
})

/** Each call completes one bounded stage. Only immutable artifact references
 * cross the checkpoint; no PDF document or decoded bitmap survives a step. */
export let advance = async (
  state: Preparation,
  io: DocumentIO,
): Promise<Preparation | Manifest> => {
  let spec = state.specification, draft = state.draft
  if (draft.pdf && !draft.pages) return await planned(state, io)
  let live = spec.transparency
  if (
    !state.interior && (!draft.pages?.length || draft.interior || draft.cover)
  ) {
    let output = await compose(spec, draft, io.read)
    let check = async () => {
      let interior = await inspect(output.interior, live),
        cover = await inspect(output.cover, live)
      preflight(spec, interior, cover)
      return { interior, cover }
    }
    let { interior, cover } = draft.interior
      ? await supplied(check)
      : await check()
    return {
      ...state,
      content: output.content ?? interior.length,
      interior: await artifact(io, output.interior, interior.length),
      cover: await artifact(io, output.cover, cover.length),
      inspected: { interior, cover },
    }
  }
  if (state.content == null && draft.pages?.length) {
    let offset = state.parts.reduce((n, part) => n + part.pages, 0)
    let pages = draft.pages.slice(offset, offset + 1)
    let bytes = await fragment(spec, { ...draft, pages }, io.read)
    await inspect(bytes, live)
    let parts = [...state.parts, await artifact(io, bytes, pages.length)]
    return {
      ...state,
      parts,
      ...offset + pages.length == draft.pages.length
        ? { content: draft.pages.length }
        : {},
    }
  }
  if (!state.interior) {
    let selected = state.parts.slice(0, 8)
    let final = state.parts.length == 1 && !state.collated?.length
    let bytes = await merge(
      spec,
      await Promise.all(selected.map((part) => io.read(part.blob))),
      final,
    )
    let pages = await inspect(bytes, live)
    let part = await artifact(io, bytes, pages.length)
    if (final) return { ...state, interior: part, parts: [] }
    let collated = [...state.collated ?? [], part],
      remaining = state.parts.slice(8)
    return remaining.length
      ? { ...state, parts: remaining, collated }
      : { ...state, parts: collated, collated: [] }
  }
  if (!state.cover) {
    let bytes = await cover(spec, draft, state.interior.pages, io.read)
    await inspect(bytes, live)
    return { ...state, cover: await artifact(io, bytes, 1) }
  }
  if (!state.inspected) {
    let interior = await inspect(await io.read(state.interior.blob), live),
      cover = await inspect(await io.read(state.cover.blob), live)
    preflight(spec, interior, cover, !!draft.wrap)
    return { ...state, inspected: { interior, cover } }
  }
  let { prepared, total } = progress(state)
  if (prepared < total!) {
    let pending = [
      ...state.inspected.interior.map((page) => ({
        page,
        role: 'interior' as const,
      })),
      ...state.inspected.cover.map((page) => ({
        page,
        role: 'cover' as const,
      })),
    ].slice(state.pages.length, state.pages.length + 4)
    let bytes = new Map<string, Uint8Array>(), pages: Page[] = []
    for (let { page, role } of pending) {
      let blob = state[role]!.blob
      if (!bytes.has(blob)) bytes.set(blob, await io.read(blob))
      pages.push(
        ...await previews(
          io,
          spec,
          bytes.get(blob)!,
          [page],
          role,
          state.content!,
        ),
      )
    }
    return { ...state, pages: [...state.pages, ...pages] }
  }
  let files = { interior: state.interior, cover: state.cover }
  return {
    revision: await digest({
      specification: spec,
      title: draft.title,
      interior: files.interior.hash,
      cover: files.cover.hash,
      pages: state.pages.map(({ blob: _blob, ...page }) => page),
    }),
    specification: spec,
    title: draft.title,
    ...files,
    pages: state.pages,
  }
}

/** In-process convenience; deployed callers persist between advance calls. */
export let prepare = async (
  spec: Product,
  draft: Draft,
  io: DocumentIO,
): Promise<Manifest> => {
  let state: Preparation | Manifest = start(spec, draft)
  while (!('revision' in state)) {
    state = await advance(state, io)
  }
  return state
}
