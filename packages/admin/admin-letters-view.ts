/**
 * The admin's Letters pages: the outreach trials (./outreach-trial.ts), what
 * every space's Operator would email its people, one letter a space beside
 * what it was told, never sent.
 *
 * @module
 */
import { createElement as h, Fragment } from 'react'
import { line } from '@yaks/query'
import { dollars } from '@yaks/text/money'
import { Card, Group, More } from '@yaks/ui/parts'
import { day } from '@yaks/ui/relative'
import { carries } from '@yaks/ux/refine-form'
import { NAME, NEWEST, rowsRefine } from './admin-directory-view.ts'
import { type AdminView, adminView } from '@yaks/dashboard/admin-nav'
import { byEid, keyed } from '@yaks/platform/directory-types'
import type { Directory } from '@yaks/directory/directory'
import type { Row } from '@yaks/platform/directory-row'
import { empty, facts, linkedRow, listCard } from '@yaks/dashboard/page-parts'
import { ADMIN } from '@yaks/platform/routes'

let date = (at: string) => day(at, 'UTC')
// Outreach trials (@yaks/mail/outreach-trial): what every space's
// Operator would email its people, given what yaks.app can do now. Started
// with `yak admin letters`; nothing here is ever sent.
let trialState = (r: Row) =>
  r.outreach_written
    ? `${plural(Number(r.outreach_written.letters ?? 0), 'letter')}, ${
      dollars(Number(r.outreach_written.dollars ?? 0))
    }`
    : r.outreach_batch
    ? `Writing ${
      plural(Number(r.outreach_batch.spaces ?? 0), 'letter')
    } since ${date(String(r.outreach_batch.at))}`
    : 'Waiting to be sent'
let plural = (n: number, word: string) => `${n} ${word}${n == 1 ? '' : 's'}`
let firstLine = (text: unknown) =>
  String(text ?? '').trim().split('\n')[0].slice(0, 120)
let paragraphs = (text: unknown) =>
  String(text ?? '').split(/\n\s*\n/).map((p) => h('p', null, p.trim()))
// What a model was told, folded away under its summary, as it was sent.
let told = (summary: string, text: unknown) =>
  h(
    More,
    null,
    h(More.Summary, null, summary),
    h('pre', { style: { whiteSpace: 'pre-wrap' } }, String(text ?? '')),
  )

/** The trials, newest first. */
export let lettersPage = (trials: Row[]): AdminView =>
  adminView(
    {
      title: 'Letters',
      search: rowsRefine({
        list: 'trials',
        label: 'Filter trials',
        orders: [
          NEWEST,
          { key: 'spent', label: 'Most spent', by: '-trial.dollars' },
        ],
      }),
    },
    h(
      Fragment,
      null,
      facts([
        [
          'What',
          "Each space's Operator writes the email it would send its people, from their apps and the changelog. Nothing is sent.",
        ],
        ['Start one', 'yak admin letters @changelog.md --as admin'],
      ]),
      h(Group, null, 'Trials'),
      trials.length
        ? listCard(trials.map((r) =>
          linkedRow(
            `${ADMIN}/letters/${r.entity.eid}`,
            `${date(String(r.created?.at ?? ''))}: ${
              firstLine(r.outreach_trial?.changelog)
            }`,
            trialState(r),
            undefined,
            carries({
              created: { at: r.created?.at },
              trial: {
                state: r.outreach_written
                  ? 'written'
                  : r.outreach_batch
                  ? 'writing'
                  : 'waiting',
                dollars: r.outreach_written?.dollars,
              },
            }),
          )
        ))
        : empty('No trial has been run yet'),
    ),
  )

/** One trial: the changelog it was written from and each letter beside what
 * its Operator was told. `spaces` names the space of each letter. */
export let trialPage = (
  trial: Row | undefined,
  letters: Row[],
  spaces: Map<string, Row>,
): AdminView => {
  if (!trial) {
    return adminView(
      'Letters',
      empty('No trial has that id'),
      404,
    )
  }
  let slugOf = (eid: unknown) =>
    spaces.get(String(eid))?.space?.slug ?? String(eid)
  let sorted = [...letters].sort((a, b) =>
    slugOf(a.outreach_letter?.space).localeCompare(
      slugOf(b.outreach_letter?.space),
    )
  )
  return adminView(
    {
      title: `Letters of ${date(String(trial.created?.at ?? ''))}`,
      search: rowsRefine({
        list: 'letters',
        label: 'Filter letters',
        items: 'article.Card',
        orders: [
          NAME,
          { key: 'spent', label: 'Most spent', by: '-letter.dollars' },
        ],
      }),
    },
    h(
      Fragment,
      null,
      facts([
        ['State', trialState(trial)],
        [
          'Model',
          trial.outreach_trial?.model
            ? `${trial.outreach_trial.provider} ${trial.outreach_trial.model}`
            : "The Operator's own, once sent",
        ],
      ]),
      h(Group, null, 'Changelog'),
      h(Card, { as: 'div' }, paragraphs(trial.outreach_trial?.changelog)),
      trial.outreach_batch?.shared
        ? h(
          Card,
          { as: 'div' },
          told(
            'What every Operator was told first',
            trial.outreach_batch.shared,
          ),
        )
        : null,
      h(Group, null, 'Letters'),
      sorted.length
        ? sorted.map((r) =>
          h(
            Card,
            {
              as: 'article',
              ...carries({
                doc: { title: slugOf(r.outreach_letter?.space) },
                letter: {
                  stage: r.outreach_letter?.stage,
                  dollars: r.outreach_letter?.dollars,
                },
              }),
              titleAs: 'h3',
              title: slugOf(r.outreach_letter?.space),
              subtitle: `${r.outreach_letter?.stage} · ${
                dollars(Number(r.outreach_letter?.dollars ?? 0))
              }`,
            },
            r.doc
              ? [
                h('p', null, h('b', null, String(r.doc.title ?? ''))),
                paragraphs(r.doc.body),
              ]
              : h('p', null, 'Being written'),
            r.outreach_letter?.brief
              ? told('What its Operator was told', r.outreach_letter.brief)
              : null,
          )
        )
        : empty(
          trial.outreach_written
            ? 'The batch wrote no letters'
            : 'The letters are still being written',
        ),
    ),
  )
}

/** The Letters page, or the page of the trial named, read from the
 * directory. */
export let lettersAt = async (
  dir: Pick<Directory, 'trials' | 'letters' | 'read' | 'count'>,
  trial?: string,
): Promise<AdminView> => {
  let trials = await dir.trials() as Row[]
  if (trial == null) return lettersPage(trials)
  let row = trials.find((r) => r.entity.eid == trial)
  let letters = row ? await dir.letters(trial) as Row[] : []
  // The spaces its letters were written to, by their slugs.
  let spaces = await keyed(
    dir,
    letters.map((r) => String(r.outreach_letter?.space)),
    (some) => line`.entity.eid=${some}&.space&.fields=space.slug`,
  )
  return trialPage(row, letters, byEid(spaces))
}
