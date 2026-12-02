import { apply, subscribe } from './api/client.js'
import {
  actionError,
  button,
  clearActionError,
  editor,
  el,
  field,
  InputError,
  pageError,
  patch,
} from './fields.js'

let when = new Intl.DateTimeFormat('en', {
  dateStyle: 'medium',
  timeZone: 'Africa/Kampala',
})
export let postOf = (row) => {
  let fb = row.facebook_post
  let post = fb ?? row.website_news
  return {
    id: row.entity.eid,
    word: fb ? 'facebook_post' : 'website_news',
    title: (fb ? post.editor_title : post.title) ?? '',
    body: (fb ? post.editor_text ?? post.text : post.text) ?? '',
    facebook: !!fb,
    hidden: !!post.hidden,
    pinned: !!post.pinned,
    at: post.at ?? '',
    archiveOrder: post.archive_order ?? 0,
    source: fb?.text,
    import: row.facebook_news,
  }
}

export let editNews = (post, status) =>
  editor(
    post ? 'Edit post' : 'New post',
    [
      field('Title', 'title', post?.title, {
        required: !post?.facebook,
        placeholder: 'Give the post a title',
        maxLength: 180,
      }),
      field('Post', 'body', post?.body, {
        area: true,
        required: !post?.facebook,
        rows: 7,
        placeholder: 'Write your update',
        maxLength: 25000,
      }),
    ],
    post ? 'Save' : 'Publish',
    async ({ title, body }) => {
      if (!post?.facebook && (!body || !title)) {
        throw new InputError(
          'Enter a title and post.',
        )
      }
      let changes = post?.facebook
        ? {
          editor_title: title || null,
          ...(body !== post.body
            ? { editor_text: body === post.source ? null : body }
            : {}),
        }
        : {
          title,
          text: body,
          ...(!post ? { at: new Date().toISOString() } : {}),
        }
      let story = patch(
        post?.id ?? '$news',
        post?.word ?? 'website_news',
        changes,
      )
      if (post?.import) {
        story.facebook_news = {
          ...(title !== post.title ? { edited_title: true } : {}),
          ...(body !== post.body ? { edited_text: true } : {}),
        }
      }
      await apply(story)
      status.textContent = post ? 'Post saved.' : 'Post published.'
    },
  )

let change = (post, key, status) => async (event) => {
  let action = event.currentTarget
  clearActionError(action)
  action.disabled = true
  try {
    let story = patch(post.id, post.word, { [key]: !post[key] })
    if (key === 'hidden' && post.import) {
      story.facebook_news = { override: post.hidden }
    }
    await apply(story)
    status.textContent = key === 'hidden'
      ? post.hidden ? 'Post is visible.' : 'Post hidden.'
      : post.pinned
      ? 'Post unpinned.'
      : 'Post pinned.'
  } catch (error) {
    actionError(action, error, 'The post could not be updated. Try again.')
  } finally {
    action.disabled = false
  }
}

export let newsCard = (post, status) =>
  el(
    'article',
    { cls: 'Card' },
    el('p', {
      cls: 'Card_Info',
      text: [
        post.facebook ? 'Facebook' : 'Website',
        post.at ? when.format(new Date(post.at)) : '',
        post.hidden ? 'Hidden' : 'Visible',
        post.pinned ? 'Pinned' : '',
      ].filter(Boolean).join(' · '),
    }),
    el('h2', { cls: 'Card_Title', text: post.title || 'Facebook update' }),
    ...(post.body
      ? [el('p', {
        cls: 'Card_Text',
        text: post.body.length > 360
          ? post.body.slice(0, 360).trimEnd() + '…'
          : post.body,
      })]
      : []),
    el(
      'div',
      { cls: 'Card_Actions' },
      button('Edit', () => editNews(post, status)),
      ...(post.import?.withdrawn ? [] : [
        button(
          post.hidden ? 'Publish' : 'Hide',
          change(post, 'hidden', status),
        ),
      ]),
      button(post.pinned ? 'Unpin' : 'Pin', change(post, 'pinned', status)),
    ),
  )

export let news = () => {
  let status = document.querySelector('#news-status')
  let list = document.querySelector('#posts')
  status.textContent = 'Loading posts…'
  document.querySelector('#new-post').onclick = () => editNews(null, status)
  return subscribe(
    '.website_news&?facebook_news&.limit=1000',
    (rows) => {
      let posts = rows.map(postOf).sort((a, b) =>
        Number(b.pinned) - Number(a.pinned) || b.at.localeCompare(a.at) ||
        a.archiveOrder - b.archiveOrder || a.id.localeCompare(b.id)
      )
      if (status.textContent === 'Loading posts…') status.textContent = ''
      list.replaceChildren(
        ...(posts.length
          ? posts.map((post) => newsCard(post, status))
          : [el('p', { cls: 'Status', text: 'No posts yet.' })]),
      )
    },
  ).ready.catch((error) => {
    pageError(
      status,
      error,
      'Posts could not load. Reload the page to try again.',
    )
  })
}
