// Prompts sent while an Agent Panel's turn is running wait here, pending, and go out one per turn
// in the order they were sent (P1.13). Until then each can be edited or cancelled.

export interface QueuedPrompt {
  id: string
  text: string
}

export function enqueue(queue: readonly QueuedPrompt[], prompt: QueuedPrompt): readonly QueuedPrompt[] {
  return [...queue, prompt]
}

/** The prompt to send next, and the queue without it. */
export function takeNext(queue: readonly QueuedPrompt[]): [QueuedPrompt | null, readonly QueuedPrompt[]] {
  const [next = null, ...rest] = queue
  return [next, rest]
}

/** Replaces a pending prompt's text; editing it down to nothing cancels it. */
export function editQueued(queue: readonly QueuedPrompt[], id: string, text: string): readonly QueuedPrompt[] {
  if (!queue.some((prompt) => prompt.id === id)) return queue
  if (text.trim() === '') return cancelQueued(queue, id)
  return queue.map((prompt) => (prompt.id === id ? { ...prompt, text } : prompt))
}

export function cancelQueued(queue: readonly QueuedPrompt[], id: string): readonly QueuedPrompt[] {
  if (!queue.some((prompt) => prompt.id === id)) return queue
  return queue.filter((prompt) => prompt.id !== id)
}
