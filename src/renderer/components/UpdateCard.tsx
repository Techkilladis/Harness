import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import Markdown from 'react-markdown'
import type { UpdateAction, UpdatePhase, UpdateView } from '../../shared/update'

const TITLES: Record<UpdatePhase, (version: string) => string> = {
  available: (version) => `Update ${version} is available`,
  downloading: (version) => `Downloading ${version}…`,
  failed: () => 'The update didn’t download',
  ready: () => 'Restart to finish updating',
  updated: (version) => `Updated to ${version}`,
}

const act = (action: UpdateAction) => () => window.harness.update.act(action)

/** The whole page of the update card's view, which main stacks above the Stage. */
export function UpdateCard() {
  const [view, setView] = useState<UpdateView | null>(null)
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => window.harness.update.onView(setView), [])
  // Main sizes the view to the card. Measured on each change, because observers don't run while the view is
  // hidden; the observer catches later shifts, such as the fonts loading.
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const report = () => window.harness.update.setCardHeight(element.offsetHeight)
    report()
    const observer = new ResizeObserver(report)
    observer.observe(element)
    return () => observer.disconnect()
  }, [view])

  return (
    <div ref={ref} className="update-card-frame">
      {view && <Card {...view} />}
    </div>
  )
}

function Card({ phase, version, notes, percent }: UpdateView) {
  const showNotes = (phase === 'available' || phase === 'updated') && notes !== ''
  return (
    <section className="update-card" aria-label="Harness update">
      <h2 role="status">{TITLES[phase](version)}</h2>
      {showNotes && (
        <div className="update-notes" role="group" aria-label="What changed" tabIndex={0}>
          <Markdown components={{ a: ({ children }) => <>{children}</>, img: () => null }}>{notes}</Markdown>
        </div>
      )}
      {phase === 'downloading' && <progress max={100} value={percent} aria-label="Download progress" />}
      {phase === 'failed' && <p>Check your connection, then try again.</p>}
      {phase === 'ready' && <p>Harness {version} has been downloaded. Restarting stops your Run Commands.</p>}
      <div className="update-actions">
        {phase === 'downloading' && (
          <button type="button" className="pill" onClick={act('hide')}>
            Hide
          </button>
        )}
        {phase === 'updated' && (
          <button type="button" className="pill primary" onClick={act('later')}>
            Got it
          </button>
        )}
        {(phase === 'available' || phase === 'failed' || phase === 'ready') && (
          <>
            <button type="button" className="pill" onClick={act('later')}>
              Later
            </button>
            <button type="button" className="pill primary" onClick={act(phase === 'ready' ? 'restart' : 'install')}>
              {phase === 'ready' ? 'Restart now' : phase === 'failed' ? 'Try again' : 'Install'}
            </button>
          </>
        )}
      </div>
    </section>
  )
}
