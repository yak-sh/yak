import { apply, store as graph } from './api/client.js'
import { button, editor, el, field, https, why } from './fields.js'
import { mediaCard } from './media.js'
import { newsCard, postOf } from './news.js'
import { editCampaign, editEvent } from './fundraiser-edit.js'
import { websiteCommand } from './website-command.js'

let date = new Intl.DateTimeFormat('en', {
  dateStyle: 'medium',
  timeZone: 'Africa/Kampala',
})

let reports = (status, work) => async ({ currentTarget }) => {
  currentTarget.disabled = true
  try {
    await work()
  } catch (error) {
    status.textContent = why(error, 'The import could not be updated.')
  } finally {
    currentTarget.disabled = false
  }
}

let note = (row, status) =>
  editor(
    'Give feedback to the Operator',
    [field(
      'What should the Operator do differently next time?',
      'note',
      row.facebook_feedback?.note,
      {
        area: true,
        rows: 4,
        maxLength: 1800,
      },
    )],
    'Save feedback',
    async ({ note }) => {
      await apply({
        entity: row.entity,
        facebook_feedback: { note: note || null },
      })
      status.textContent = 'Feedback saved.'
    },
  )

let section = (label, cards) =>
  cards.length ? [el('section', {}, el('h3', { text: label }), ...cards)] : []

let eventCard = (store, row, status) => {
  let draft = row.facebook_event
  let campaign = row.lovedfirst_campaign || draft?.kind === 'campaign'
  let complete = !!(row.fundraiser_page.title &&
    (campaign
      ? row.lovedfirst_campaign?.goal_cents
      : row.lovedfirst_event?.starts && row.lovedfirst_event?.zone &&
        row.lovedfirst_event?.place))
  let visible = !!row.fundraiser_published
  let saved = () => status.textContent = 'Event saved.'
  let edit = () =>
    campaign ? editCampaign(store, row, saved) : editEvent(store, row, saved)
  let toggle = () =>
    store.apply({
      entity: row.entity,
      fundraiser_published: visible ? null : { at: new Date().toISOString() },
      ...(draft ? { facebook_event: { editor_hidden: visible } } : {}),
    })
  return el(
    'article',
    { cls: 'Card' },
    el('h4', { text: row.fundraiser_page.title || 'Untitled event' }),
    el('p', { cls: 'Card_Info', text: visible ? 'Published' : 'Draft' }),
    ...((!visible && draft?.missing?.length)
      ? [
        el('p', {
          cls: 'Card_Text',
          text: 'Needs review · ' + draft.missing.join(' · '),
        }),
      ]
      : []),
    ...(draft?.raised
      ? [el('p', { cls: 'Card_Text', text: draft.raised })]
      : []),
    el(
      'div',
      { cls: 'Card_Actions' },
      button('Edit', reports(status, edit)),
      ...(complete
        ? [button(visible ? 'Hide' : 'Publish', reports(status, toggle))]
        : []),
    ),
  )
}

let card = (store, status, source, parts) => {
  let { facebook_post: post, facebook_review: review } = source
  let { story, files, events, usage } = parts
  let url = https(post.permalink)
  let problem = post.media_problem || review?.problem || usage?.problem
  let title = story?.website_news?.title || review?.title || 'Facebook update'
  return el(
    'article',
    { cls: 'Card' },
    el('h2', { cls: 'Card_Title', text: title }),
    el('p', {
      cls: 'Card_Info',
      text: post.at ? date.format(new Date(post.at)) : '',
    }),
    ...(url ? [el('a', { href: url, text: 'View source on Facebook' })] : []),
    ...(problem || review?.reason
      ? [el('p', { cls: 'Card_Text', text: problem || review.reason })]
      : !story
      ? [el('p', { cls: 'Card_Info', text: 'Processing Facebook post…' })]
      : []),
    ...(usage
      ? [el('p', {
        cls: 'Card_Info',
        text: usage.input + ' input tokens · ' + usage.output +
          ' output tokens',
      })]
      : []),
    ...section('News', story ? [newsCard(postOf(story), status)] : []),
    ...section('Gallery media', files.map((file) => mediaCard(file, status))),
    ...section(
      'Events and fundraisers',
      events.map((event) => eventCard(store, event, status)),
    ),
    el(
      'div',
      { cls: 'Card_Actions' },
      button('Give Operator feedback', () => note(source, status)),
      ...(!post.removed && !post.media_problem && problem
        ? [button(
          'Retry import',
          reports(
            status,
            () =>
              websiteCommand('retry_facebook_post', {
                source: source.entity.eid,
              }),
          ),
        )]
        : []),
    ),
  )
}

let query =
  '(.facebook_post|.facebook_news|.facebook_media_link|.facebook_event_link|.facebook_job_done|.facebook_media|.lovedfirst_media|.fundraiser_page)' +
  '&?facebook_post&?facebook_review&?facebook_feedback&?facebook_job_current&?facebook_job_done' +
  '&?facebook_news&?website_news&?facebook_media_link&?lovedfirst_media&?lovedfirst_media_file&?facebook_media' +
  '&?facebook_event_link&?facebook_event&?fundraiser_page&?fundraiser_published&?lovedfirst_event&?lovedfirst_campaign' +
  '&.limit=3000'

export let facebook = async () => {
  let list = document.querySelector('#facebook-posts')
  let status = document.querySelector('#facebook-status')
  try {
    let response = await fetch('./api/env')
    if (!response.ok) throw new Error('Could not open the website data.')
    let { WEBSITE } = await response.json()
    let store = WEBSITE ? graph(WEBSITE) : graph()
    await store.subscribe(query, (rows) => {
      let byId = new Map(rows.map((row) => [row.entity.eid, row]))
      let news = new Map(
        rows.flatMap((row) =>
          row.facebook_news ? [[row.facebook_news.source, row]] : []
        ),
      )
      let media = Map.groupBy(
        rows.filter((row) => row.facebook_media_link),
        (row) => row.facebook_media_link.source,
      )
      let events = Map.groupBy(
        rows.filter((row) => row.facebook_event_link),
        (row) => row.facebook_event_link.source,
      )
      let posts = rows.filter((r) => r.facebook_post).sort((a, b) =>
        b.facebook_post.at.localeCompare(a.facebook_post.at)
      )
      list.replaceChildren(...posts.map((r) => {
        let id = r.entity.eid
        return card(store, status, r, {
          story: news.get(id),
          usage: byId.get(r.facebook_job_current?.job)?.facebook_job_done,
          files: (media.get(id) ?? []).map((r) =>
            byId.get(r.facebook_media_link.media)
          )
            .filter((r) => r?.lovedfirst_media),
          events: (events.get(id) ?? []).map((r) =>
            byId.get(r.facebook_event_link.event)
          )
            .filter((r) => r?.fundraiser_page),
        })
      }))
      if (!status.textContent || status.textContent === 'Loading imports…') {
        status.textContent = posts.length
          ? ''
          : 'No Facebook posts have been imported.'
      }
    }).ready
  } catch (error) {
    status.textContent = why(error, 'The Facebook imports could not load.')
  }
}
