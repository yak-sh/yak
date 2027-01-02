import { parseUrl } from '@yaks/fp'
import { h, render } from 'preact'
import { composition } from '@yaks/ui/ui'
import { wear } from '@yaks/ui/wear'
import { WorkQueue } from '@yaks/workflow/queue'
import { recordHref } from './navigation.js'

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

function leadLink(row) {
  return new URL(recordHref('research', row.entity.eid), location.href).href
}

function conversations(client) {
  return {
    read: client.operatorRecords,
    retry: (standing) => client.retryOperatorRecord(standing.request),
    changeLink(row, suggested) {
      const target = suggested && parseUrl(suggested)
      if (
        target?.origin === location.origin &&
        target.pathname ===
          new URL(recordHref('tree'), location.href).pathname &&
        target.searchParams.has('person')
      ) return target.href
      const link = new URL(leadLink(row))
      link.searchParams.set('history', '1')
      return link.href
    },
    async open(row) {
      const id = row.entity.eid
      const seen = await client.operatorRecords([id])
      if (seen[id]) return seen[id].conversation
      const { conversation } = await client.operatorRecord(
        id,
        'Open this Ancestry lead for discussion. Read the lead and its evidence, and tell me briefly where the research stands.',
        { lead: row.doc?.title, leadUrl: leadLink(row) },
      )
      return conversation
    },
  }
}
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
        openHistory: !!taskId &&
          new URL(location.href).searchParams.has('history'),
        lookupDetails,
        conversations: conversations(client),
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
