/** @jsxImportSource react */
import { Component, type ReactNode } from 'react'
import { Button, el } from '@yaks/ui'
import { failure } from '../failure.ts'
import { problem } from '../live.ts'

let Face = el('section', 'Fault')
let said = (error: unknown) =>
  error instanceof Error ? error.message : String(error)

type Props = { place: string; children?: ReactNode }
type State = { failure?: { error: unknown } }

/** Let the rest of the page draw if an individual view throws. */
export class Fault extends Component<Props, State> {
  override state: State = {}

  static getDerivedStateFromError(error: unknown): State {
    return { failure: { error } }
  }

  override componentDidCatch(error: unknown): void {
    failure(error, this.props.place)
    problem.value = `a view could not be drawn: ${said(error)}`
  }

  override render(): ReactNode {
    let caught = this.state.failure
    return caught
      ? (
        <Face>
          {this.props.place} could not be drawn: {said(caught.error)}
          <Button
            type='button'
            onClick={() => this.setState({ failure: undefined })}
          >
            retry
          </Button>
        </Face>
      )
      : this.props.children
  }
}
