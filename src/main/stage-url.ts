/** Turns what the user typed into a loadable URL: `localhost:5173` → `http://localhost:5173/`. */
export function normalizeStageUrl(typed: string): string {
  const text = typed.trim()
  // `host:port` also parses as a scheme, so only `scheme://…` and a few bare schemes count as full URLs.
  const hasScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(text) || /^(about|data|file):/i.test(text)
  return new URL(hasScheme ? text : `http://${text}`).href
}
