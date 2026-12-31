import { elapsed } from '@yaks/workerd/hops'
import {
  conversationDrawing,
  type ConversationPicture,
  foldSources,
} from './operator-conversation-picture.ts'
import { drawSteps, type Paint, type StepPicture } from './operator-picture.ts'

type Door = { fetch: (req: Request) => Promise<Response> }
let PATH = '/_operator-render/'
// Pictures whose offers list their tools by place (operator-picture.ts
// `SeenPicture`). A kernel from before them answers 400 here, rather than
// drawing places as tools.
let PACKED = 'packed/'

/** This door is mounted only on the kernel's private ObjectAssets binding. */
export let operatorRender = (req: Request): Promise<Response> | undefined => {
  if (req.method != 'POST') return
  let path = new URL(req.url).pathname
  if (!path.startsWith(PATH)) return
  return req.json().then((picture) => {
    switch (path.slice(PATH.length).replace(PACKED, '')) {
      case 'conversation':
        return Response.json(
          conversationDrawing(picture as ConversationPicture),
        )
      case 'fold-sources':
        return Response.json(foldSources(picture as ConversationPicture))
      case 'steps':
        return Response.json(drawSteps(picture as StepPicture[]))
      default:
        return new Response(null, { status: 400 })
    }
  })
}

/** Object hosts deploy before the kernel. While its predecessor lacks the
 * private door, or this form of picture, draw locally for that rollout (or a
 * kernel rollback). Once the kernel knows both, a failed render is never
 * replaced by old code. */
export let paintWith = (door: Door): Paint =>
async <T>(
  path: string,
  input: unknown,
  draw: () => T,
): Promise<T> => {
  let answer = await elapsed('operator_render', () =>
    door.fetch(
      new Request(
        'https://kernel' + PATH + PACKED + path,
        { method: 'POST', body: JSON.stringify(input) },
      ),
    ), path)
  if ([400, 404, 405].includes(answer.status)) {
    await answer.body?.cancel()
    return draw()
  }
  if (!answer.ok) {
    await answer.body?.cancel()
    throw new Error(`Operator render ${path} returned ${answer.status}`)
  }
  return await answer.json() as T
}
