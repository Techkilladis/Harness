import { useLayoutEffect, useRef, useState, type FormEvent } from 'react'

/** The Stage: a URL bar over the native WebContentsView, which main positions on the viewport div. */
export function Stage() {
  const viewport = useRef<HTMLDivElement>(null)
  const [url, setUrl] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [loaded, setLoaded] = useState(false)

  useLayoutEffect(() => {
    const element = viewport.current
    if (!element) return
    const report = () => {
      const { x, y, width, height } = element.getBoundingClientRect()
      window.harness.stage.setBounds({ x, y, width, height })
    }
    const observer = new ResizeObserver(report)
    observer.observe(element)
    window.addEventListener('resize', report)
    report()
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', report)
      window.harness.stage.setBounds({ x: 0, y: 0, width: 0, height: 0 })
    }
  }, [])

  async function load(event: FormEvent) {
    event.preventDefault()
    if (!url.trim()) return
    try {
      setUrl(await window.harness.stage.load(url))
      setLoaded(true)
      setError(null)
    } catch {
      setError(`Not a URL: ${url}`)
    }
  }

  return (
    <section className="stage" aria-label="Stage">
      <form className="stage-toolbar" onSubmit={load}>
        <input
          className="url-pill"
          aria-label="Stage URL"
          placeholder="Type a URL, e.g. localhost:5173"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        {error && <span className="stage-error">{error}</span>}
      </form>
      <div ref={viewport} className="stage-viewport">
        {!loaded && <p>Start your dev server, then type its URL above and press Enter.</p>}
      </div>
    </section>
  )
}
