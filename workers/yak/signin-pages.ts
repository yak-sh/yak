import { identityPages } from '@yaks/platform/identity-ui'
import { page } from './pages.ts'

export type { Failed } from '@yaks/platform/identity-ui'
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
  askHandoff,
  askAllow,
} = identityPages(page)
