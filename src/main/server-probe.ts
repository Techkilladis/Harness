/** Whether a server still answers at this URL; any HTTP response counts. Greys out stopped Stage URLs. */
export async function isServing(url: string, timeoutMs = 1500): Promise<boolean> {
  if (!/^https?:/i.test(url)) return false
  try {
    const response = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) })
    await response.body?.cancel()
    return true
  } catch {
    return false
  }
}
