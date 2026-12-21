// Resolves React 19 `_debugStack` and React 18 `_debugSource` into `file:line` via `webContents.debugger` source maps.
import type { RawReactSource } from '../shared/annotations'

export interface RawSourceLocation {
  file: string
  line: number
  column: number
}

export interface SourceMapV3 {
  sourceRoot?: string
  sources: string[]
  mappings: string
}

const VLQ_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const VLQ_LOOKUP = new Map<string, number>([...VLQ_CHARS].map((ch, idx) => [ch, idx]))

const INTERNAL_FRAME_RE =
  /(?:node_modules[/\\]\.vite[/\\]deps[/\\](?:react|scheduler)|node_modules[/\\](?:react|react-dom|react-reconciler|scheduler)[/\\]|jsx-(?:dev-)?runtime|__harness-annotate|<anonymous>|\[native code\])/i

const STACK_FRAME_RE = /^\s*at\s+(?:.+?\s+\()?(.+?):(\d+):(\d+)\)?\s*$/
const SOURCE_MAP_URL_RE = /(?:\/\/#|\/\*#)\s*sourceMappingURL=([^\s*]+)\s*(?:\*\/)?/g

/** Parses the first user-code frame from a V8 stack trace (React 19 `_debugStack`). */
export function parseDebugStack(stack: string): RawSourceLocation | null {
  const lines = stack.split(/\r?\n/)
  for (const line of lines) {
    const match = STACK_FRAME_RE.exec(line)
    if (!match) continue
    const file = match[1]!.trim()
    if (!file || INTERNAL_FRAME_RE.test(line)) continue
    const lineNum = Number(match[2])
    const colNum = Number(match[3])
    if (!Number.isFinite(lineNum) || lineNum <= 0) continue
    return { file, line: lineNum, column: Number.isFinite(colNum) && colNum > 0 ? colNum : 1 }
  }
  return null
}

function decodeVlqSegment(segment: string): number[] {
  const values: number[] = []
  let i = 0
  while (i < segment.length) {
    let result = 0
    let shift = 0
    let continuation = true
    while (continuation) {
      const digit = VLQ_LOOKUP.get(segment[i++] ?? '')
      if (digit === undefined) return values
      continuation = (digit & 32) !== 0
      result += (digit & 31) << shift
      shift += 5
    }
    const negative = (result & 1) === 1
    const magnitude = result >> 1
    values.push(negative ? -magnitude : magnitude)
  }
  return values
}

/** Maps a 1-based generated `(line, column)` to its 1-based original location in a Source Map v3. */
export function decodeSourceMap(map: SourceMapV3, generatedLine: number, generatedColumn: number): RawSourceLocation | null {
  if (!map.mappings || !Array.isArray(map.sources) || generatedLine <= 0) return null
  const targetLineIdx = generatedLine - 1
  const targetColIdx = Math.max(0, generatedColumn - 1)
  const lines = map.mappings.split(';')
  if (targetLineIdx >= lines.length) return null

  let sourceIdx = 0
  let origLineIdx = 0
  let origColIdx = 0
  let best: { sourceIdx: number; origLineIdx: number; origColIdx: number } | null = null

  for (let lineIdx = 0; lineIdx <= targetLineIdx; lineIdx++) {
    let genColIdx = 0
    const row = lines[lineIdx]
    if (!row) continue
    const segments = row.split(',')
    for (const segment of segments) {
      if (!segment) continue
      const fields = decodeVlqSegment(segment)
      if (fields.length === 0) continue
      genColIdx += fields[0]!
      if (fields.length < 4) continue
      sourceIdx += fields[1]!
      origLineIdx += fields[2]!
      origColIdx += fields[3]!
      if (lineIdx === targetLineIdx) {
        if (genColIdx <= targetColIdx) {
          best = { sourceIdx, origLineIdx, origColIdx }
        } else if (!best) {
          best = { sourceIdx, origLineIdx, origColIdx }
          break
        } else {
          break
        }
      }
    }
  }

  if (!best) return null
  const rawSource = map.sources[best.sourceIdx]
  if (!rawSource) return null
  const file = map.sourceRoot ? `${map.sourceRoot.replace(/\/$/, '')}/${rawSource.replace(/^\//, '')}` : rawSource
  return { file, line: best.origLineIdx + 1, column: best.origColIdx + 1 }
}

/** Returns the last `sourceMappingURL` directive in a script source, if any. */
export function extractSourceMappingUrl(sourceText: string): string | null {
  SOURCE_MAP_URL_RE.lastIndex = 0
  let last: string | null = null
  let match: RegExpExecArray | null
  while ((match = SOURCE_MAP_URL_RE.exec(sourceText)) !== null) {
    last = match[1] ?? null
  }
  return last
}

function parseSourceMapJson(text: string): SourceMapV3 | null {
  try {
    const parsed = JSON.parse(text) as Partial<SourceMapV3>
    if (!parsed || typeof parsed.mappings !== 'string' || !Array.isArray(parsed.sources)) return null
    return {
      sourceRoot: parsed.sourceRoot,
      sources: parsed.sources,
      mappings: parsed.mappings,
    }
  } catch {
    return null
  }
}

/** Parses an inline `data:` URL source map (base64 or URI-encoded). */
export function resolveDataUrlSourceMap(url: string): SourceMapV3 | null {
  const match = /^data:([^;,]+)?(?:;charset=[^;,]+)?(;base64)?,([\s\S]*)$/i.exec(url)
  if (!match) return null
  try {
    const json = match[2] ? Buffer.from(match[3]!, 'base64').toString('utf8') : decodeURIComponent(match[3]!)
    return parseSourceMapJson(json)
  } catch {
    return null
  }
}

/** Normalizes a resolved source path/URL into a compact `file:line` label. */
export function formatSourceLocation(file: string, line: number, baseUrl?: string): string {
  let clean = file.replace(/\\/g, '/')
  if (/^file:\/\//i.test(clean)) {
    try {
      clean = decodeURIComponent(new URL(clean).pathname)
      if (/^\/[A-Za-z]:\//.test(clean)) clean = clean.slice(1)
    } catch {
      clean = clean.replace(/^file:\/+/i, '')
    }
  } else if (/^https?:\/\//i.test(clean)) {
    try {
      const parsed = new URL(clean)
      if (baseUrl) {
        const base = new URL(baseUrl)
        if (parsed.origin === base.origin) {
          clean = parsed.pathname.replace(/^\//, '')
        } else {
          clean = `${parsed.host}${parsed.pathname}`
        }
      } else {
        clean = parsed.pathname.replace(/^\//, '')
      }
    } catch {
      // Keep original string if URL parsing fails.
    }
  }
  clean = clean.replace(/[?#].*$/, '')
  return `${clean}:${line}`
}

/** Resolves a raw React `_debugStack` or `_debugSource` into `file:line`. */
export async function resolveRawReactSource(
  raw: RawReactSource,
  pageUrl: string,
  loadSourceMap: (scriptUrl: string) => Promise<SourceMapV3 | null>,
): Promise<string | null> {
  if (raw.debugSource?.fileName && Number.isFinite(raw.debugSource.lineNumber) && raw.debugSource.lineNumber > 0) {
    return formatSourceLocation(raw.debugSource.fileName, Math.round(raw.debugSource.lineNumber), pageUrl)
  }
  if (!raw.debugStack) return null
  const frame = parseDebugStack(raw.debugStack)
  if (!frame) return null
  const map = await loadSourceMap(frame.file).catch(() => null)
  if (map) {
    const mapped = decodeSourceMap(map, frame.line, frame.column)
    if (mapped) {
      let resolvedFile = mapped.file
      if (!/^[A-Za-z]:[\\/]/.test(resolvedFile) && !/^(?:https?|file):/i.test(resolvedFile) && !resolvedFile.startsWith('/')) {
        try {
          if (/^https?:\/\//i.test(frame.file)) {
            resolvedFile = new URL(resolvedFile, frame.file).href
          }
        } catch {
          // Keep mapped relative path as-is.
        }
      }
      return formatSourceLocation(resolvedFile, mapped.line, pageUrl)
    }
  }
  return formatSourceLocation(frame.file, frame.line, pageUrl)
}

interface ParsedScriptInfo {
  scriptId: string
  url: string
  sourceMapURL?: string
}

export interface DebuggerSourceMapReader {
  start(): void
  stop(): void
  resolve(raw: RawReactSource, pageUrl: string): Promise<string | null>
}

/** Tracks scripts and reads source maps through Electron's `webContents.debugger`. */
export function createDebuggerSourceMapReader(webContents: Electron.WebContents): DebuggerSourceMapReader {
  const scriptsByUrl = new Map<string, ParsedScriptInfo>()
  const mapsByUrl = new Map<string, SourceMapV3 | null>()
  let attachedByUs = false
  let frameId: string | null = null
  let frameIdPromise: Promise<string | null> | null = null
  let listening = false

  const onMessage = (_event: Electron.Event, method: string, params: Record<string, unknown>) => {
    if (method !== 'Debugger.scriptParsed') return
    const url = typeof params.url === 'string' ? params.url : ''
    const scriptId = typeof params.scriptId === 'string' ? params.scriptId : ''
    if (!url || !scriptId) return
    const sourceMapURL = typeof params.sourceMapURL === 'string' && params.sourceMapURL ? params.sourceMapURL : undefined
    scriptsByUrl.set(url, { scriptId, url, sourceMapURL })
    mapsByUrl.delete(url)
  }

  const onDetach = () => {
    attachedByUs = false
    listening = false
    scriptsByUrl.clear()
    mapsByUrl.clear()
    frameId = null
    frameIdPromise = null
  }

  const ensureFrameId = async (): Promise<string | null> => {
    if (frameId) return frameId
    if (frameIdPromise) return frameIdPromise
    const dbg = webContents.debugger
    if (!dbg.isAttached()) return null
    frameIdPromise = dbg
      .sendCommand('Page.getFrameTree')
      .then((res) => {
        const tree = res as { frameTree?: { frame?: { id?: string } } }
        frameId = tree.frameTree?.frame?.id ?? null
        return frameId
      })
      .catch(() => null)
      .finally(() => {
        frameIdPromise = null
      })
    return frameIdPromise
  }

  const start = () => {
    if (webContents.isDestroyed()) return
    const dbg = webContents.debugger
    if (!listening) {
      dbg.on('message', onMessage)
      dbg.on('detach', onDetach)
      listening = true
    }
    if (!dbg.isAttached()) {
      try {
        dbg.attach('1.3')
        attachedByUs = true
      } catch {
        return
      }
    }
    void dbg.sendCommand('Debugger.enable').catch(() => undefined)
    void ensureFrameId()
  }

  const stop = () => {
    if (webContents.isDestroyed()) return
    const dbg = webContents.debugger
    if (listening) {
      dbg.removeListener('message', onMessage)
      dbg.removeListener('detach', onDetach)
      listening = false
    }
    scriptsByUrl.clear()
    mapsByUrl.clear()
    frameId = null
    frameIdPromise = null
    if (attachedByUs && dbg.isAttached()) {
      try {
        dbg.detach()
      } catch {
        // Already detached by Chromium or window close.
      }
    }
    attachedByUs = false
  }

  const fetchTextViaDebugger = async (mapUrl: string): Promise<string | null> => {
    const dbg = webContents.debugger
    const activeFrameId = await ensureFrameId()
    if (dbg.isAttached() && activeFrameId) {
      try {
        const result = (await dbg.sendCommand('Network.loadNetworkResource', {
          frameId: activeFrameId,
          url: mapUrl,
          options: { disableCache: false, includeCredentials: true },
        })) as { resource?: { success?: boolean; stream?: string } }
        if (result.resource?.success && result.resource.stream) {
          const handle = result.resource.stream
          let body = ''
          try {
            while (true) {
              const chunk = (await dbg.sendCommand('IO.read', { handle })) as { data?: string; base64Encoded?: boolean; eof?: boolean }
              if (chunk.data) {
                body += chunk.base64Encoded ? Buffer.from(chunk.data, 'base64').toString('utf8') : chunk.data
              }
              if (chunk.eof) break
            }
          } finally {
            await dbg.sendCommand('IO.close', { handle }).catch(() => undefined)
          }
          return body
        }
      } catch {
        // Fall through to fetch when Network.loadNetworkResource is unavailable for this origin/scheme.
      }
    }
    if (/^https?:\/\//i.test(mapUrl)) {
      const res = await fetch(mapUrl).catch(() => null)
      if (res?.ok) return await res.text().catch(() => null)
    }
    return null
  }

  const loadSourceMap = async (scriptUrl: string): Promise<SourceMapV3 | null> => {
    if (mapsByUrl.has(scriptUrl)) return mapsByUrl.get(scriptUrl) ?? null
    const info = scriptsByUrl.get(scriptUrl) ?? [...scriptsByUrl.values()].find((s) => s.url.split('?')[0] === scriptUrl.split('?')[0])
    let sourceMapURL = info?.sourceMapURL

    if (!sourceMapURL && info && webContents.debugger.isAttached()) {
      const src = (await webContents.debugger
        .sendCommand('Debugger.getScriptSource', { scriptId: info.scriptId })
        .catch(() => null)) as { scriptSource?: string } | null
      if (src?.scriptSource) {
        sourceMapURL = extractSourceMappingUrl(src.scriptSource) ?? undefined
      }
    }

    let map: SourceMapV3 | null = null
    if (sourceMapURL) {
      if (sourceMapURL.startsWith('data:')) {
        map = resolveDataUrlSourceMap(sourceMapURL)
      } else {
        const resolvedUrl = new URL(sourceMapURL, info?.url ?? scriptUrl).href
        const text = await fetchTextViaDebugger(resolvedUrl)
        if (text) map = parseSourceMapJson(text)
      }
    }

    mapsByUrl.set(scriptUrl, map)
    return map
  }

  return {
    start,
    stop,
    resolve: (raw, pageUrl) => resolveRawReactSource(raw, pageUrl, loadSourceMap),
  }
}
