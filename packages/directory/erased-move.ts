// What erasures left in the directory before a purge took server-owned rows too
// (@yaks/graph/trash `purgeFallen`): rows naming an app, person or line that is
// gone. A rule for each component, so each walks its own table once.
import { type Bundle, type Comp } from '@yaks/graph'
import { retiringCommits } from '@yaks/git/app-history'
import { type Line, line } from '@yaks/query'

type ErasedMove = {
  mark: `yak/store/${string}`
  find: Line
  move: (row: Bundle) => Bundle[]
  purge: true
}

// A file or draft may name a Git commit, which is let go of as it goes.
let going = (row: Bundle): Bundle[] => [
  ...retiringCommits(
    ['written', 'app_draft'].map((name) =>
      (row[name] as Comp | undefined)?.commit as string | undefined
    ),
  ),
  { entity: { eid: row.entity.eid }, tombstone: {} },
]

let left = (name: string, find: Line): ErasedMove => ({
  mark: `yak/store/erased-${name}/1`,
  find,
  move: going,
  purge: true,
})

/** The rules that take those rows out, their saved copies with them. */
export let erasedMoves: ErasedMove[] = [
  left(
    'written',
    line`.written.app&!written.app.app&.fields=written.app,written.commit`,
  ),
  left('switched', line`.switched.app&!switched.app.app&.fields=switched.app`),
  left(
    'app-draft',
    line`.app_draft.app&!app_draft.app.app&.fields=app_draft.app,app_draft.commit`,
  ),
  left(
    'draft-rows',
    line`.draft_rows.app&!draft_rows.app.app&.fields=draft_rows.app`,
  ),
  left(
    'public-file',
    line`.public_file.app&!public_file.app.app&.fields=public_file.app`,
  ),
  left(
    'translated',
    line`.translated.app&!translated.app.app&.fields=translated.app`,
  ),
  left(
    'browser-session',
    line`.browser_session.person&!browser_session.person.person&.fields=browser_session.person`,
  ),
  left(
    'phone-login',
    line`.phone_login.line&!phone_login.line.phone_line&.fields=phone_login.line`,
  ),
]
