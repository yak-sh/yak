// The preview tool's declaration stays separate from its request runtime:
// the roster is needed while the app and preview routers are loading.
import { APP, runOf, SPACE, str } from './tool.ts'
import { type Row, worded } from './tool-words.ts'
import {
  FIND,
  MOST,
  PREVIEW_STEPS,
  PREVIEW_STEPS_HELP,
  PREVIEW_VIEW,
  PREVIEW_WAIT,
  PREVIEW_WAIT_EXAMPLE,
  PREVIEW_WAIT_HELP,
  PREVIEW_WAIT_RANGE,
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
        path: str(PREVIEW_PATH_HELP),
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
          type: 'integer',
          ...bounds(wait),
          description:
            `milliseconds to capture logs and render after DOMContentLoaded, ${
              range(wait)
            }, default ${wait.default}. For example, use ${PREVIEW_WAIT_EXAMPLE} to capture for half a second.`,
          examples: [PREVIEW_WAIT_EXAMPLE],
        },
        screenshot: {
          type: 'boolean',
          description:
            'default true; false returns the address without running a browser',
        },
        steps: {
          type: 'array',
          maxItems: PREVIEW_STEPS,
          examples: [[{ wait: PREVIEW_WAIT_EXAMPLE }]],
          items: {
            type: 'object',
            properties: {
              tap: word('click the visible element matching this selector'),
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
                type: 'integer',
                ...PREVIEW_WAIT,
                description: PREVIEW_WAIT_RANGE,
                examples: [PREVIEW_WAIT_EXAMPLE],
              },
            },
          },
          description: PREVIEW_STEPS_HELP +
            ' Use tap, type (optionally with into), press, history, or wait. ' +
            PREVIEW_WAIT_HELP + ' ' +
            "{press: 'PageDown'} or {press: 'End'} scrolls a tall page. Released actions run with your live permissions.",
        },
        draft: {
          type: ['string', 'null'],
          description:
            'Pass an open draft id when several drafts are open. Omit draft to ' +
            'show the only open draft, or pass null to see the live release. ' +
            'Released or discarded ids are closed. Write with app_files ' +
            'without draft to open a new draft when none are open.',
        },
        released: {
          type: 'boolean',
          description:
            'true opens the released app at its own address with its live data, as a visitor sees a public app and as you see a private one, instead of the draft; check a page with it after app_deploy or after writing rows',
        },
        keep: {
          type: 'boolean',
          description:
            "with released: true, keeps the screenshot as the picture of the live version, which stays that version's when the app moves on; the space owner's",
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
      wait: PREVIEW_WAIT_HELP,
      render: seconds(RENDER),
      step: seconds(STEP),
      most: seconds(MOST),
      find: seconds(FIND),
    },
  } satisfies Row,
)]
