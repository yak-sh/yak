import { h, render } from 'preact'
import { composition } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'
import { WorkQueue } from '@yaks/workflow/queue'

const lookupDetails = {
  component: 'research_lookup',
  fields: [
    ['archive', 'Archive or collection'],
    ['person', 'Names and spellings'],
    ['parish', 'Parish or place'],
    ['years', 'Years'],
    ['volume', 'Volume'],
    ['page', 'Page or image'],
  ].map(([name, label]) => ({ path: [name], label, kind: 'text' })),
}

let ready
let previous
let sequence = 0
function start() {
  return ready ??= Promise.all([
    import(new URL('api/client.js', document.baseURI).href),
    wear(composition),
  ]).then(([client]) => ({ client, desk: client.drafts() })).catch((error) => {
    ready = undefined
    throw error
  })
}

export function showWorkQueue(root, { account, taskId, sourceLink }) {
  const actor = account?.writes ? account.person : undefined
  if (
    previous?.root === root && previous.taskId === taskId &&
    previous.actor === actor
  ) return
  previous = { root, taskId, actor }
  const turn = ++sequence
  if (!root.hasChildNodes()) root.textContent = 'Loading the work queue…'
  void start().then(({ client, desk }) => {
    if (turn !== sequence) return
    if (root.childNodes.length === 1 && root.firstChild?.nodeType === 3) {
      root.textContent = ''
    }
    render(
      h(WorkQueue, {
        app: client.default,
        apply: client.apply,
        upload: client.upload,
        fileLink: (blob) => new URL('api/blob/' + blob, document.baseURI).href,
        drafts: desk,
        place: 'ancestry:research:queue',
        actor,
        sourceLink,
        taskId,
        lookupDetails,
      }),
      root,
    )
  }).catch((error) => {
    if (turn !== sequence) return
    previous = undefined
    root.textContent = 'Could not load the work queue: ' +
      (error?.message || error)
  })
}
