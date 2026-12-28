/** @jsxImportSource react */
// Markdown in browse is @yaks/markdown, drawn as nodes in the face its caller
// chooses, so it keeps that face's layout, gestures and CSS, in the browser
// and the terminal alike. Markup a body wrote stays words; what browse adds is
// where an id leads (`refs`), what an eid is called (`ids`: the id of an
// entity the page already holds) and how code is coloured (`code`).
//
// An id leads to its page here, its anchor carrying data-ref so nav.tsx's
// delegated listeners give it the in-app open and entity menu. A hex word
// quoted in code is a commit, linked to its project's repository when the
// caller knows one; a whole SHA is the commit's own entity.
import type { ComponentType, ReactNode } from 'react'
import {
  blocks,
  Host,
  MarkdownInline,
  type Options,
  parse,
  reactNode,
  type Refs,
  type Run,
} from '@yaks/markdown'
import { highlight } from '../highlight.ts'
import { EID } from '../types.ts'
import { entityPath } from '../url.ts'
import { heldId } from '../live.ts'

let SHA = /^[0-9a-f]{7,40}$/i

// A project supplies the repository root; a commit is one stable page below
// it. Only an http address can become a link, since repo settings ride the
// same untrusted graph as prose.
export let commitUrl = (repo: string | null | undefined, sha: string) => {
  let root = String(repo ?? '').trim().replace(/\/+$/, '')
  return SHA.test(sha) && /^https?:\/\//i.test(root)
    ? `${root}/commit/${sha}`
    : undefined
}

let HEXWORD = /^[0-9a-f]+$/i

/** Where an id leads in browse, for prose that belongs to `repo`'s project. */
export let refs = (repo?: string | null): Refs => (id) =>
  HEXWORD.test(id) && !EID.test(id) ? commitUrl(repo, id) : entityPath(id)

/** Code coloured by highlight.ts, as runs of classed text. */
export let code = (text: string, language?: string): Run[] =>
  highlight(text, language).lines.flatMap((line, i) =>
    i ? [{ text: '\n', classes: [] }, ...line] : line
  )

// A `show` block is drawn by ./Part.tsx, which says so as it loads: it draws
// entities, which draw Markdown, so this module can't import it.
let shows: Options['part']
export let showParts = (draw: Options['part']) => {
  shows = draw
}
let part: Options['part'] = (shown) => shows?.(shown)

/** What browse gives every Markdown beneath it, inspect pages included. */
export let host: Options = { refs: refs(), ids: heldId, code, part }

let hosts = new Map<string, Options>()
let hosted = (repo?: string | null) => {
  let key = repo ?? ''
  let found = hosts.get(key)
  if (!found) hosts.set(key, found = { ...host, refs: refs(repo) })
  return found
}

/** Some Markdown as the nodes browse draws it: a document's blocks, or a
 * title's inline line, its links and ids flattened to words because a title
 * is usually itself the link. */
export let markup = (
  text: string,
  repo?: string | null,
  inline = false,
): ReactNode =>
  inline ? <MarkdownInline source={text} flat /> : blocks(
    parse(text, { breaks: false }),
    reactNode,
    hosted(repo),
  )

/** Browse's Markdown for everything beneath `children`, in `repo`'s project
 * where it names one. */
export let MarkdownHost = (
  { children, repo }: { children: ReactNode; repo?: string | null },
) => (
  <Host.Provider value={repo ? hosted(repo) : host}>{children}</Host.Provider>
)

export let Markdown = (
  { as: Face = 'div', text, repo, inline, ...props }: {
    as?: ComponentType<Record<string, unknown>> | 'div'
    text: string
    repo?: string | null
    inline?: boolean
    [x: string]: unknown
  },
) => <Face {...props}>{markup(text, repo, inline)}</Face>
