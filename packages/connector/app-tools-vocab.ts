import { fileOperation, writesFiles } from './file-operation.ts'
import type { Comp } from '@yaks/graph'
import type { VocabDoc } from '@yaks/vocab'
import { errorSelection } from '@yaks/platform/app-errors-tool'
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
} from '@yaks/platform/browser-visit'
import { NOTES_LIMIT } from '@yaks/platform/files'
import { EXAMPLE } from '@yaks/platform/manifest'
import { BUILD_SECONDS } from '@yaks/platform/plans'
import raw from './vocab/app-tools.vocab.json' with { type: 'json' }

let seconds = (ms: number) => String(ms / 1000)
let { width, height, wait } = PREVIEW_VIEW
let range = ({ minimum, maximum }: typeof width) => `${minimum} to ${maximum}`
let values = {
  budget: String(BUILD_SECONDS),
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
export let docs: VocabDoc[] = [{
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

/** The app calls that can use platform-admin standing. The connector's
 * early lookup must ask with the same standing as the tool. */
export let appAdminStanding = (name: string, args: Comp): boolean => {
  if (name == 'app_files') return !writesFiles(fileOperation(args))
  if (name == 'app_errors') return !errorSelection(args)
  if (name == 'app_deploy') return args.clean_page_links != null
  return name == 'app_versions'
}
