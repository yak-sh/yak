import { Rows, type Specimen, Stamp } from '@yaks/ui'
import { h } from 'preact'

type Signature = { name: string; message: string; when?: string }

export let SignatureRow = ({ name, message, when }: Signature) =>
  h(
    Rows.Item,
    {},
    h(Rows.Main, {}, h(Rows.Name, {}, name), h(Rows.Meta, {}, message)),
    when ? h(Stamp, {}, when) : null,
  )

export let description = 'A visitor’s name and the note they left.'

export let specimens = (): Specimen[] => [
  [
    'Signature',
    h(
      Rows,
      {},
      h(SignatureRow, {
        name: 'Cora Lee',
        message: 'Thank you for a lovely afternoon.',
        when: 'Yesterday',
      }),
    ),
  ],
  [
    'Long note',
    h(
      Rows,
      {},
      h(SignatureRow, {
        name: 'Sam Ortega',
        message:
          'We enjoyed catching up and seeing the garden in bloom. The table by the window was my favorite spot.',
      }),
    ),
  ],
]
