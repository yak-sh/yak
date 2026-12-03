import { SpecimenGallery } from '@yaks/ui/guide'
import { h, render } from 'preact'
import * as SignatureRow from './signature.ts'

render(
  h(SpecimenGallery, { entries: { SignatureRow } }),
  document.getElementById('app-specimens')!,
)
