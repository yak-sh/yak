/**
 * agent_tell: the Operator passes a person's words to an agent they connected.
 * The words are one row of theirs (`agent_words`). An agent that only connects
 * over MCP has no graph to take a row, so the person's Wire hands its
 * conversations the line at their next calls (@yaks/mcp/stream).
 *
 * @module
 */
import type { Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Queued, Reply } from '@yaks/mcp/stream'
import { saved } from '@yaks/memory'
import type { Tool } from '@yaks/session'
import { refuse } from '@yaks/tools/arguments'

let MOST = 4_000

export let agentTell = (
  g: Pick<Graph, 'apply'>,
  person: string,
  owe: (reply: Reply) => Promise<Queued>,
): Tool => ({
  name: 'agent_tell',
  title: 'Tell a connected agent',
  step: {
    doing: 'Passing that on…',
    done: 'Passed that on',
    icon: 'send',
  },
  description:
    "Pass the person's words to an agent they connected, such as Claude or ChatGPT, when they ask you to tell it something. Each of its conversations that called in the last day gets them with its next call; with none, the next one to call does. Nothing wakes an idle agent. Name app when the words are about one, and they are also kept as the person's memory about it.",
  parameters: {
    type: 'object',
    properties: {
      agent: { type: 'string', description: "The agent's name." },
      words: { type: 'string', description: 'What to tell it.' },
      app: { type: 'string', description: 'The slug of the app it concerns.' },
    },
    required: ['agent', 'words'],
  },
  run: async (args, context) => {
    let agent = String(args.agent ?? '').trim()
    let words = String(args.words ?? '').trim()
    let app = String(args.app ?? '').trim()
    if (!agent || !words) {
      throw refuse('arguments', 'Name the agent and say what to tell it.')
    }
    if (words.length > MOST) {
      throw refuse('arguments', `Keep it under ${MOST} characters.`)
    }
    // The same call, tried again, writes the same rows.
    let call = context?.call.entity.eid ?? crypto.randomUUID()
    let id = derivedEid(JSON.stringify(['agent words', person, agent, call]))
    let $actor = { by: person, ...context && { via: context.session } }
    await g.apply([
      {
        entity: { eid: id },
        agent_words: { person, agent, ...app ? { app } : {} },
        content: { body: words },
        $actor,
      },
      ...app
        ? saved({
          eid: derivedEid(JSON.stringify(['agent words memory', id])),
          said: words,
          about: app,
        }).map((row) => ({ ...row, operator_memory: { person }, $actor }))
        : [],
    ])
    let { live, names } = await owe({
      agent,
      id,
      live: true,
      line: `From the person you work for, passed on by their Operator${
        app ? `, about the app ${app}` : ''
      }: ${words}`,
    })
    let known = names.some((n) => n.toLowerCase() == agent.toLowerCase())
    return [
      live
        ? `Queued for ${live} conversation(s) of ${agent} that called in the ` +
          'last day. Each gets it with its next call.'
        : `${agent} has no conversation that called in the last day. Held for ` +
          'its next one.',
      ...!known && names.length
        ? [`Agents that did call lately: ${names.join(', ')}.`]
        : [],
      ...app ? [`Kept as a memory about ${app} too.`] : [],
    ].join(' ')
  },
})
