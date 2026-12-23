import type { Comp } from '@yaks/graph'
import { text } from '@yaks/tools/arguments'
import type { VocabDoc } from '@yaks/vocab'
import { slotted } from '@yaks/vocab/tools'
import { TOOLS_EXAMPLE } from '@yaks/tools/declared'
import {
  FIND,
  MOST,
  PREVIEW_STEPS,
  PREVIEW_VIEW,
  PREVIEW_WAIT_HELP,
  QUIET,
  RENDER,
  STEP,
} from './browser-visit.ts'
import { NOTES_LIMIT } from './files.ts'
import { EXAMPLE } from './manifest.ts'
import raw from './vocab/app-tools.vocab.json' with { type: 'json' }

let seconds = (ms: number) => String(ms / 1000)
let { width, height, wait } = PREVIEW_VIEW
let range = ({ minimum, maximum }: typeof width) => `${minimum} to ${maximum}`
let values = {
  widthDefault: String(width.default),
  heightDefault: String(height.default),
  sizeRange: range(width),
  heightMax: String(height.maximum),
  captureRange: range(wait),
  captureDefault: String(wait.default),
  quiet: String(QUIET),
  captureMax: String(wait.maximum),
  wait: PREVIEW_WAIT_HELP,
  render: seconds(RENDER),
  step: seconds(STEP),
  most: seconds(MOST),
  find: seconds(FIND),
  stepsMax: String(PREVIEW_STEPS),
  notesLimit: String(NOTES_LIMIT),
  vocab: EXAMPLE,
  tools: TOOLS_EXAMPLE,
}

/** Arguments the file operation uses when explaining a misspelling. */
export let fileInputs: Record<string, unknown> = raw.$defs.app_files.input

/** App tools, with their shared limits and examples in the descriptions. */
export let appDeclarations: VocabDoc[] = [{
  ...raw,
  $defs: Object.fromEntries(
    Object.entries((raw as VocabDoc).$defs!).map(
      (
        [name, definition],
      ) => [
        name,
        slotted(
          { ...definition, description: definition.description! },
          values,
        ),
      ],
    ),
  ),
}]

/** App tools whose implementations need only portable host capabilities. */
export let docs: VocabDoc[] = appDeclarations.map((doc) => ({
  ...doc,
  $defs: Object.fromEntries(
    Object.entries(doc.$defs!).filter(([name]) =>
      [
        'app_delete',
        'app_deploy',
        'app_erase',
        'app_errors',
        'app_files',
        'app_install',
        'app_list',
        'app_new',
        'app_publish',
        'app_published',
        'app_rate',
        'app_restore',
        'app_rollback',
        'app_set',
        'app_test',
        'app_unpublish',
        'app_update',
        'app_versions',
        'attachment_read',
        'gallery_code_review',
        'gallery_feature',
        'gallery_review',
        'gallery_search',
        'sandbox_ship',
        'store_restore',
      ]
        .includes(name)
    ),
  ),
}))

let ids = (v: unknown, what: string) =>
  v == null ? [] : (Array.isArray(v) ? v : [v]).map((one) => text(one, what))

/** Whether app_errors is archiving instead of only reading. */
export let errorSelection = (
  args: Comp,
): { fixed: string[]; seen: string[] } | undefined => {
  let fixed = ids(args.fixed, 'fixed')
  let seen = args.seen === true ? ['all'] : ids(args.seen, 'seen')
  return fixed.length || seen.length ? { fixed, seen } : undefined
}
