// The components this package ships, as a vocabulary document to load beside
// your own.
//
//   gitobj{type, size}      one Git object; its entity id is its SHA-1 object id
//   blob{sha}               where its bytes are, in the @yaks/blob store
//   tree_entry{name, mode}  an @yaks/edge relation: a tree holds a child
//   parent                  an @yaks/edge relation: a commit follows a commit
//   compat                  an @yaks/key kind: the same object's SHA-256 id
//   ref{app, name, commit}  where one branch of one repository points
//   cites                   @yaks/kernel's relation: a citation of a place
//   revision{commit}        the commit a citation was last checked against
//
// The document itself is ./vocab.json — plain JSON Schema, readable by
// anything that reads JSON. This file re-exports it under the names callers
// use, and keeps the explanation of why it is shaped this way.
//
// The entity ID is the object ID. `gitobj` declares no `sha` property, because
// the entity's own id is that value: an object written twice is one row
// without anyone declaring a uniqueness constraint, and a `want` line arriving
// in a fetch request is a lookup by id rather than a query. It is the same
// trick @yaks/edge and @yaks/key play with a derived id — here the derivation
// is Git's.
//
// Tree children are read from the immutable body, in both Git object formats.
// The framed SHA-256 tree is addressed by its Git object id; `blob{sha}`
// addresses the SHA-1-format body. `tree_entry` remains declared for links, which
// need no rewrite. Parent edges still join commits for history traversal.
//
// A `ref` IS A row, one per repository and branch name ({@link refEid}), and
// the only component here that is not about an object. Objects form one global
// set — an object is named by the digest of its own bytes, so the same file in
// two repositories is one row — while a branch belongs to exactly one
// repository. That is why {@link refDoc} is the same declaration published on
// its own: a server that keeps its refs in the graph where it decides access,
// and its objects in a store of their own, loads one document in each.
//
// A citation is an edge, and each fact about it is a component of its own on
// that edge: @yaks/kernel's `cites` says the link is a citation, and
// `revision{commit}` says which commit it was last checked against. The place
// it names is what it points at: a @yaks/file `file{path, root}` whose root is
// the repository, an entity wearing @yaks/file's `lines{file, start, end}` for
// some lines of one (with what was quoted as its `content.body`), or a
// @yaks/code `symbol` for a definition. So a citation is an ordinary link
// between two entities rather than a path property somewhere. Whether it is
// still current is derived from Git for a file of a repository, and from the
// kernel's content hash for any other entity (./cites.ts). A verified citation
// also carries the kernel's `verified{at, by, via}` mark, written by the act
// of checking.
//
// `compat` Is A key, not a property on `gitobj`, so the reverse lookup — a
// SHA-256 `want` arriving at a SHA-1 graph — is a lookup by derived id rather
// than an index someone has to remember to declare. Same mechanism as
// @yaks/alias's names. It is named `compat`, Git's own term for the object id
// under the other hash function, rather than `oid256`, because a component
// name in the query grammar must be letters (@yaks/query `SEG`): a component
// nobody can name in a query is a component nobody can read back.

import type { Eid } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { pick, type VocabDoc } from '@yaks/vocab/runtime'
import doc from './vocab.json' with { type: 'json' }

/** The component naming a Git object: what it is, and how long its body is. */
export let GITOBJ = 'gitobj'

/** The component naming where an object's bytes are. */
export let BLOB = 'blob'

/** The relation tag on a tree's link to a child. Named with Git's own two
 * words for it, because `entry` on its own is a transcript line in
 * @yaks/session. */
export let TREE_ENTRY = 'tree_entry'

/** The relation tag on a commit's link to the commit it follows. */
export let PARENT = 'parent'

/** The key kind an object's SHA-256 object id is stored under. Git calls an
 * object's id under the other hash function its compat oid. */
export let COMPAT = 'compat'

/** The mark on an object nothing standing reaches, on its way out
 * (./collect.ts). A writer reads a marked object as absent. */
export let UNREACHED = 'unreached'

/** The component recording where one branch of one repository points. */
export let REF = 'ref'

/**
 * The entity id of a ref, derived from the string `ref|<app>|<name>`.
 *
 * Derived rather than freshly generated, so writing where a branch points is
 * idempotent from anywhere: the hook that saw the release and the sweep that
 * missed it update the same row.
 */
export let refEid = (app: Eid, name: string): Eid =>
  derivedEid(`${REF}|${app}|${name}`)

// The citation components are named in ./cites.ts, beside the code that reads
// them: `file` as a component and `FILE` as a tree entry's mode (./tree.ts)
// are two different things, and this module's names are re-exported from
// ./mod.ts where they would collide.

/**
 * This package's components as a vocabulary document, to load beside
 * @yaks/edge's and @yaks/key's:
 * `loadVocab([edgeDoc, keyDoc, gitDoc], [edgeKeywords, keyKeywords])`.
 */
export let gitDoc: VocabDoc = doc

/**
 * The `ref` component alone, for the graph that keeps a repository's branches
 * when that is not the graph its objects are in. It is the same declaration,
 * so the name means one thing in both.
 */
export let refDoc: VocabDoc = pick(gitDoc, ['ref'])
