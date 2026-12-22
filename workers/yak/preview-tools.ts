// The preview tool's declaration stays separate from its request runtime:
// the roster is needed while the app and preview routers are loading.
import { APP, runOf, SPACE } from './tool.ts'
import { str } from '@yaks/tools/arguments'
import { type Row, worded } from './tool-words.ts'
import {
  FIND,
  MOST,
  PREVIEW_STEPS,
  PREVIEW_STEPS_HELP,
  PREVIEW_VIEW,
  PREVIEW_WAIT_HELP,
  QUIET,
  RENDER,
  STEP,
} from '@yaks/platform/browser-visit'
import { PREVIEW_PATH_HELP } from '@yaks/platform/preview'

let seconds = (ms: number) => String(ms / 1000)
let word = (description: string) => ({ ...str(description), minLength: 1 })
let { width, height, wait } = PREVIEW_VIEW
let bounds = ({ minimum, maximum }: typeof width) => ({ minimum, maximum })
let range = ({ minimum, maximum }: typeof width) => `${minimum} to ${maximum}`

export let tools = [worded(
  {
    name: 'app_preview',
    destructive: false,
    openWorld: true,
    outlasts: (args, ctx) => ({ key: runOf(args, ctx) }),
    resumablePreparation: true,
    input: {
      type: 'object',
      properties: {
        space: SPACE,
        app: APP,
        path: str(
          PREVIEW_PATH_HELP + ' Open the app’s style guide with style-guide/.',
        ),
        dark: {
          type: 'boolean',
          description: 'Emulate dark mode with true or light mode with false.',
        },
        width: {
          type: 'integer',
          ...bounds(width),
          description: `viewport CSS pixels, ${
            range(width)
          }. Use 390 for a phone or ${width.default} for a desktop (default).`,
        },
        height: {
          type: 'integer',
          ...bounds(height),
          description:
            `viewport CSS pixels, ${
              range(height)
            }, default ${height.default}. ` +
            "The screenshot shows this window only. To see further down a taller page, add a step such as {press: 'PageDown'} or {press: 'End'}.",
        },
        wait: {
          type: 'number',
          description:
            `whole milliseconds to capture logs and render after DOMContentLoaded, ${
              range(wait)
            }. Longer waits use ${wait.maximum} ms. Omitted, the capture comes once the page has loaded nothing for ${QUIET} ms, within ${wait.default} ms.`,
        },
        screenshot: {
          type: 'boolean',
          description:
            'default true; false omits the PNG. Steps still run and return page diagnostics. Without steps, false returns the address only.',
        },
        steps: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              tap: word(
                "click the visible element matching this CSS selector; ::-p-text(Save) matches by visible text, as in button::-p-text('Save')",
              ),
              type: str('type this text'),
              into: word(
                'with type, focus the visible element matching this selector',
              ),
              press: word('press a key, such as Enter or PageDown'),
              history: {
                type: 'string',
                enum: ['back', 'forward'],
                description: 'traverse the browser history',
              },
              wait: {
                type: 'number',
                description: PREVIEW_WAIT_HELP,
              },
            },
          },
          description: PREVIEW_STEPS_HELP +
            ' Use tap, type (optionally with into), press, history, or wait. ' +
            "{press: 'PageDown'} or {press: 'End'} scrolls a tall page. Released actions run with your live permissions.",
        },
        draft: {
          type: ['string', 'null'],
          description:
            'Pass an open draft id to choose a draft. Omit draft to show ' +
            "this conversation's only current draft or the app's only current draft. " +
            'When no current draft is open, the preview shows the live release. ' +
            'Pass null to open the live release directly. ' +
            'Released or discarded ids are closed. Write with app_files ' +
            'without draft to open a new draft when none are open.',
        },
        released: {
          type: 'boolean',
          description:
            'true opens the released app with live data, as a visitor sees a public app and as you see a private one. To check a new release, wait for app_deploy to report success before calling app_preview.',
        },
        revoke: {
          type: 'boolean',
          description:
            "true ends preview links instead of opening one: draft's, open or released, or every link of the app with draft omitted. Their addresses stop opening. Only when the person asks.",
        },
        for: str(
          "who the app is for, quoted from the person's own words, never your summary. A cold reader, a model shown only the words the app's pages show and these words, lists each line of the page a visitor would find odd: rewrite those lines.",
        ),
        keep: {
          type: 'boolean',
          description:
            'Save the screenshot as the picture of the current release. Requires released: true (or draft: null) and screenshot: true (the default).',
        },
      },
      required: ['app'],
    },
    run: async (ctx, args) => (await import('./preview.ts')).preview(ctx, args),
    slots: {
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
    },
  } satisfies Row,
)]
