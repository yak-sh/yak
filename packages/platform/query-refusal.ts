// Platform-specific advice for refused queries from app pages and agents.
import { type Clause, map, parse, tokens } from '@yaks/query/core'
import type { Correction } from '@yaks/query/corrections'
import type { Vocab } from '@yaks/vocab'
import { appList, PLATFORM_STORE } from './names.ts'

export let QUERY_GUIDE = '/docs/querying'

type Advice = { message: string; code?: string; corrections?: false }
let advise = (message: string): Advice => ({ message })

/** Common paths whose intended property lives in the platform's vocabulary. */
export let queryProperty = (
  vocab: Vocab,
  path: string,
  line: string,
  at?: string,
): (Correction & { message: string }) | undefined => {
  if (
    path == 'draft.app' && at == PLATFORM_STORE &&
    vocab.prop('app_draft', 'app')
  ) {
    return {
      path: ['app_draft', 'app'],
      message:
        'Use .app_draft.app for the app eid on an open file draft, or .app_draft.app.app.slug to filter by slug.',
    }
  }
  if (
    path == 'group' && vocab.comp('face_group') &&
    parse(line).clauses.filter((c) =>
      c.kind == 'pred' || c.kind == 'or' || c.kind == 'and'
    ).every((c) => namesPresence(c, 'group'))
  ) {
    return {
      path: ['face_group'],
      message:
        'Use .face_group to list face groups. On a naming request, face_name_request.group references the group.',
    }
  }
  if (path == 'ref.updated' && vocab.prop('updated', 'at')) {
    return {
      path: ['updated', 'at'],
      alongside: 'ref',
      message:
        'Use .ref&.updated.at for a ref’s update time, or .ref&.updated.by for who updated it.',
    }
  }
  if (path == 'space.title' && at == PLATFORM_STORE) {
    return {
      path: ['doc', 'title'],
      alongside: 'space',
      message:
        'A space’s display title is doc.title on the same entity as space. ' +
        'Use .space&.fields=space.slug,doc.title to read titles and slugs.',
    }
  }
  if (path == 'face.subject' && vocab.prop('identified', 'person')) {
    return {
      path: ['identified', 'person'],
      alongside: 'face',
      message:
        'Use .face&.identified.person to find faces tagged with a person.',
    }
  }
}

let trashList = (space?: string) =>
  `${appList(space)} lists ` +
  "retained apps and their eids in the Trash section. To restore one, call app_restore(app: '<eid>')."

let trashQuery = '.app .trashed ?doc ?former'

/** How to list app trash from the connector or the platform directory. */
export let TRASH_QUERY: string =
  `${trashList('<space slug>')} Platform admins can query the directory ` +
  `with '${trashQuery} .in=${PLATFORM_STORE}'. Apps in the trash carry ` +
  'trashed{at, by} alongside app.'

let namesPresence = (c: Clause, name: string): boolean =>
  c.kind == 'pred' && c.path.length == 1 && c.path[0] == name &&
  c.op == '!' && !c.value && !c.not && !c.where

let testsPresence = (line: string, name: string): boolean => {
  let found = false
  map(parse(line), (c) => {
    found ||= namesPresence(c, name)
    return c
  })
  return found
}

let orderingGuess = (line: string, name: string, at?: string): boolean => {
  let { clauses } = parse(line)
  if (clauses.some((c) => c.kind == 'order')) return true
  // In directory lists, a bare name alongside a filter can be a sort guess.
  return at == PLATFORM_STORE &&
    clauses.some((c) => namesPresence(c, name)) &&
    clauses.some((c) => c.kind == 'pred' && !namesPresence(c, name))
}

/** Add platform-specific guidance to an unknown-name refusal. The Operator
 * store and platform directory are outside the app's query scope. */
export let queryRefusal = async (
  error: unknown,
  line: string,
  at?: string,
  page = false,
): Promise<Advice | undefined> => {
  if (!(error instanceof Error)) return
  let message = error.message
  let explain = (message: string): Advice => ({ message, code: error.name })
  let word = /(?:^|: )unknown prop: \.(\w+)(?= |$)/.exec(message)?.[1]
  let space = at?.split('/')[0]
  if (
    !page &&
    (word == 'chat' || /^\.chat is a property,/.test(message)) &&
    testsPresence(line, 'chat') && !testsPresence(line, 'integration')
  ) {
    return {
      ...explain(
        'Use operator_read(space: "<space slug>") to list recent Operator conversations. ' +
          'In that space’s Operator, use graph_query with self: true and q: ".entry&?content" for conversation entries, ' +
          'or q: ".chat_message&?doc" for messages from connected chat rooms.',
      ),
      corrections: false,
    }
  }
  if (word == 'expand') {
    let fields = at == PLATFORM_STORE
      ? '.member&.fields=member.space.space.slug'
      : '.doc&.fields=doc.title'
    return explain(
      'Use .fields= to return selected properties, including paths through references. ' +
        `For example, send q: "${fields}". ` +
        'Use * to return every component on each matching row.',
    )
  }
  if (
    at == PLATFORM_STORE &&
    (word == 'name' || /^\.name is a property, not a component/.test(message))
  ) {
    return explain(
      'To find a space by its slug, use .space.slug, for example ' +
        'q: ".space.slug=yak&.in=yak/platform". For display titles, use .doc.title. ' +
        'To sort, use .order=space.slug or .order=doc.title.',
    )
  }
  if (
    at == PLATFORM_STORE &&
    /unknown propert(?:y|ies): [^—]*\bapp\.title\b/.test(message)
  ) {
    return explain(
      'An app’s display title is doc.title on the same entity as app. ' +
        'Use .app&.doc.title~=Recipes to filter, .app&.fields=app.slug,doc.title ' +
        'to return the title and slug, or .app&.order=doc.title to sort.',
    )
  }
  if (at == PLATFORM_STORE && /^\.version is a property,/.test(message)) {
    return explain(
      'Use .app.version for the version currently served, .deploy.version for a release in the app’s history, or .published.version for the version offered to install.',
    )
  }
  if (
    at == PLATFORM_STORE &&
    /unknown propert(?:y|ies): [^—]*\bapp\.live\b/.test(message)
  ) {
    return explain(
      'Use .app.version to read the version currently served. To find apps with a live release, send q: ".app.version>0&!trashed".',
    )
  }
  if (/unknown propert(?:y|ies): [^—]*\beffect\.done\b/.test(message)) {
    return explain(
      'Use .effect.state=done to find completed effects, or effect.state in .fields to read the status.',
    )
  }
  if (at == PLATFORM_STORE) {
    if (/unknown propert(?:y|ies): [^—]*\btunnel\.by\b/.test(message)) {
      return explain(
        'A tunnel is attached to its space. To find owners of spaces with tunnels, use ' +
          'q: ".member.role=owner&.member.space.tunnel&.fields=member.person,member.space". ' +
          'To read the tunnel identifier, use tunnel.id.',
      )
    }
    if (/unknown propert(?:y|ies): [^—]*\bemail\.person\b/.test(message)) {
      return explain(
        'The email address is email.address on the same entity as person. ' +
          'Use .person&.email.address to find people with an address, or .person&.fields=entity.eid,email.address to return both.',
      )
    }
  }
  if (at == PLATFORM_STORE && word == 'listed') {
    return explain(
      'Use .app&.published&.gallery.listed_at&!trashed for gallery listings. Use .app&.published&!trashed for apps offered for installation.',
    )
  }
  if (/unknown property: deploy\.at\b/.test(message)) {
    return explain(
      'Release time is created.at on the same entity as deploy. Replace deploy.at ' +
        'with created.at in filters, .fields, and .order. For example, send ' +
        'q: ".deploy .fields=deploy.version,created.at .order=-created.at .limit=10".',
    )
  }
  if (/unknown propert(?:y|ies): [^—]*\beffect\.updated\b/.test(message)) {
    return explain(
      'Use effect.at for when the run was recorded and effect.state for its ' +
        'current status. For recent runs, send q: ' +
        '".effect .fields=effect.handler,effect.state,effect.at .order=-effect.at .limit=20".',
    )
  }
  if (
    at == PLATFORM_STORE && /unknown property: app\.screenshot\b/.test(message)
  ) {
    return explain(
      'For release screenshots, send q: ".deploy.screenshot". ' +
        'For the image chosen to represent an app, send q: ".app&.screenshot.blob".',
    )
  }
  if (
    at == PLATFORM_STORE &&
    /unknown propert(?:y|ies): [^—]*\bspace\.owners?\b/.test(message)
  ) {
    return explain(
      'Space owners are member rows with member.role=owner. Query yak/platform with ' +
        'q: ".member.space=<space-eid> .member.role=owner .fields=member.person" ' +
        'or filter by slug with .member.space.space.slug=<space-slug>.',
    )
  }
  if (word == 'face_index_batch') {
    return explain(
      'Read .face_index_batch in the same app where face_index_photos queued the batch. ' +
        'Use graph_show with the batch eid from that call to see scheduling progress. ' +
        'Query .face_index_request.batch=<batch-eid> ?completed ?failed to see individual photo jobs.',
    )
  }
  let optionalResults = error.name == 'Unsupported' &&
    message.includes('.results? is neither a count nor a child filter')
  if (
    optionalResults ||
    word == 'results' && message.includes('closest declared: .result')
  ) {
    return explain(
      'Tool calls and their results are separate rows. Use .results to select ' +
        'calls with a result, or !results for calls without one. To read the results, ' +
        'send q: ".result.call=<call-eid>&.fields=result" with the call’s full eid. ' +
        'To list result rows, send q: ".result&.fields=result&.limit=20".',
    )
  }
  if (word == 'in' && !page) {
    return advise(
      '.in= chooses which app to query. Include a filter for its rows, ' +
        `for example q: ".doc&.in=${at ?? 'recipes'}".`,
    )
  }
  let sessionProp = /^\.session is a property, not a component/.test(message)
  let operator = sessionProp ? 'session' : word
  if (
    operator == 'session' || !page && operator &&
      (await import('./operator-vocab.ts')).operatorDoc.$defs
        ?.[operator]?.component
  ) {
    let here = space ?? '<space>'
    let hint = `.${operator} is a component in the space's Operator store. ` +
      `In that space’s Operator, add self: true to graph_query with q: '.${operator}'. ` +
      `Platform admins can use yak admin query ${here} '.${operator}' --operator.`
    return sessionProp ? explain(`${hint}\n${message}`) : advise(hint)
  }
  let tombstone = word == 'tombstone'
  let property = /unknown property: app\.trashed\b/.test(message)
  let trash = word == 'trashed' || property || word == 'app' &&
      tokens(line).some((part) =>
        /^\.app\.trashed\b|^\.(?:trashed|tombstone)$/.test(part)
      )
  if (at == PLATFORM_STORE && (tombstone || trash)) {
    return advise(
      (property ? `${message}. ` : '') +
        `${trashList()} For a directory-wide query in ${PLATFORM_STORE}, ` +
        `send q: '${trashQuery}'. Apps in the trash carry trashed{at, by} alongside app.`,
    )
  }
  if (trash) return advise(trashList(space))
  if (tombstone) {
    return advise(
      `App queries read live entities. ${trashList(space)} ` +
        'For a deleted data row, send ' +
        "store_inspect(space: '<space slug>', app: '<app slug>', " +
        "eid: '<row eid>'). Use since and until to count deletions in a time window. " +
        'store_restore puts the store back to a moment before the deletion.',
    )
  }
  if (word == 'app') {
    return explain(
      'This space has no component named app. Call graph_schema to see the ' +
        'components and properties you can query.',
    )
  }
  if (word == 'is' && testsPresence(line, word)) {
    return explain(
      '.is names no component or kind in this graph. Call graph_schema to ' +
        'list its components and kinds. Filter by the kind name, for example ' +
        '.recipe if the schema lists recipe.',
    )
  }
  if (word == 'id' || /^\.id is a property, not a component/.test(message)) {
    return explain(
      'To find an entity by its id, use id=<eid> in graph_query or call ' +
        'graph_show with ids: ["<eid>"]. Call graph_schema() for the declared ' +
        `components and properties. ${message}`,
    )
  }
  let name = word ??
    /^\.(\w+) is a property, not a component/.exec(message)?.[1]
  if (name && orderingGuess(line, name, at)) {
    return explain(
      `${message}\nTo sort by a property, give its full component.property ` +
        'name, for example .order=-created.at for newest first.',
    )
  }
}
