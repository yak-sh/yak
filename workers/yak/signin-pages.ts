import { identityPages } from '@yaks/identity/identity-ui'
import { Sky } from '@yaks/site/home/sky'
import { Idle } from '@yaks/site/mascot'
import { createElement as h } from 'react'
import { page } from '@yaks/site/document'

export type { Failed } from '@yaks/identity/identity-ui'
export let {
  askEmail,
  askCode,
  askDelete,
  askConfirm,
  acted,
  deleted,
  joinPage,
  invited,
  askConnect,
  askLink,
  askRestore,
  askHandoff,
  askAllow,
} = identityPages(page, {
  sky: () => Sky({ landscape: true }),
  yak: () => h(Idle, { className: 'Wander_Image' }),
})
