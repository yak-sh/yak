import { POPULATION_VERSION } from './population.ts'
// What a store's `install()` runs, known once per vocabulary and read
// overrides, and the store's part of a composed schema's print (./follow.ts).
// Shared by the writing store (./mod.ts) and the reading one (./read-store.ts),
// which reads the print and nothing else.

import type { Derived, Stmt } from '@yaks/sql'
import { render } from '@yaks/sql/core'
import type { Vocab } from '@yaks/vocab'
import { digest, sha256 } from '@yaks/graph/sha256'
import { FIT, indexed, tabled } from './ddl.ts'
import { RAISED, rests } from './raise.ts'
import { FOLLOWED } from './written.ts'

// What `install()` runs, known once per vocabulary and read overrides: the
// fingerprint of its statements, the statements that create an object where
// it is missing, and the objects they create. Over a current file the
// rendering and the hashing were most of what an install cost, and none of it
// moves while a process holds the same vocabulary: a Vocab is a value nobody
// mutates once it is loaded, so the object itself is the key.
type Make = Extract<
  Stmt,
  { t: 'create table' | 'create index' | 'create view' | 'create trigger' }
>
export type Plan = {
  print: string
  raised: Make[]
  made: string[]
  /** the component tables each of `raised` rests on (./raise.ts) */
  on: string[][]
}
let makes = (s: Stmt): s is Make =>
  s.t == 'create table' || s.t == 'create index' || s.t == 'create view' ||
  s.t == 'create trigger'
let plans = [
  new WeakMap<Vocab, WeakMap<Derived, Plan>>(),
  new WeakMap<Vocab, WeakMap<Derived, Plan>>(),
]
let NONE: Derived = {}

// Prints known without a plan: lent by a host that kept one between
// processes. Most openers read the print and never what it digests.
let prints = [
  new WeakMap<Vocab, WeakMap<Derived, string>>(),
  new WeakMap<Vocab, WeakMap<Derived, string>>(),
]
let lent = (vocab: Vocab, derived: Derived, file: boolean) =>
  prints[Number(file)].get(vocab)?.get(derived)

/** Take `print` as this plan's, from a host that derived it from these same
 * words and this same code. */
export let lend = (
  vocab: Vocab,
  derived: Derived,
  file: boolean,
  print: string,
): void => {
  let held = prints[Number(file)]
  let by = held.get(vocab) ?? new WeakMap<Derived, string>()
  held.set(vocab, by.set(derived, print))
}

/** {@link plan}'s print alone, which a lent one answers without a plan. */
export let printed = (
  vocab: Vocab,
  derived: Derived = NONE,
  file = false,
): string => lent(vocab, derived, file) ?? plan(vocab, derived, file).print

// Where the plan for a vocabulary and its read overrides is kept.
let shelf = (vocab: Vocab, file: boolean) => {
  let held = plans[Number(file)]
  let by = held.get(vocab) ?? new WeakMap<Derived, Plan>()
  held.set(vocab, by)
  return by
}

// A plan but its print, and the text its print digests.
let draft = (vocab: Vocab, derived: Derived, file: boolean) => {
  let stmts = [...tabled(vocab, derived, file), ...indexed(vocab, true)]
  let raised = stmts.filter(makes)
  // What every install makes: a component's own objects are made by its
  // first write (./raise.ts), and are no part of what an install answers for.
  let on = rests(vocab, stmts)
  return {
    // The fitting's revision rides beside them (ddl.ts `FIT`): what fitting
    // changes is read off the file, so a fitting that learns something new
    // installs again over a file whose statements are as they were. So does
    // when a component's objects are made (./raise.ts `RAISED`), and in a file
    // whether its log's triggers outlive a rebuild (./written.ts `FOLLOWED`).
    text: [
      FIT,
      POPULATION_VERSION,
      RAISED,
      ...file ? [FOLLOWED] : [],
      ...stmts.map((s) => render(s, undefined, undefined, vocab).sql),
    ].join(';\n'),
    raised,
    made: stmts.flatMap((s, i) => makes(s) && !on[i].length ? [s.name] : []),
    on: stmts.flatMap((s, i) => makes(s) ? [on[i]] : []),
  }
}

export let plan = (
  vocab: Vocab,
  derived: Derived = NONE,
  file = false,
): Plan => {
  let by = shelf(vocab, file)
  let known = by.get(derived)
  if (known) return known
  let { text, ...rest } = draft(vocab, derived, file)
  let fresh = { print: lent(vocab, derived, file) ?? sha256(text), ...rest }
  by.set(derived, fresh)
  return fresh
}

/** {@link printed}, digested by the platform rather than in script,
 * its plan kept where `plan` finds it. A schema's statements are a hundred
 * kilobytes, which the script digest takes milliseconds over in a process
 * that has not compiled it yet, as every command starts; a host that can wait
 * before it binds its store asks this first. */
export let planned = async (
  vocab: Vocab,
  derived: Derived = NONE,
  file = false,
): Promise<string> => {
  let by = shelf(vocab, file)
  let known = lent(vocab, derived, file) ?? by.get(derived)?.print
  if (known) return known
  let { text, ...rest } = draft(vocab, derived, file)
  let print = await digest(text)
  // One `plan` made while the digest ran is the same plan, and stays.
  if (!by.has(derived)) by.set(derived, { print, ...rest })
  return print
}
