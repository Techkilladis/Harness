/** A push-to-pull bridge: producers push values, one consumer iterates them in order. */
export class EventQueue<T> implements AsyncIterable<T> {
  private buffered: T[] = []
  private waiting: { resolve: (result: IteratorResult<T>) => void; reject: (error: Error) => void } | null = null
  private closed = false
  private failure: Error | null = null

  push(value: T): void {
    if (this.closed) return
    if (this.waiting) {
      const { resolve } = this.waiting
      this.waiting = null
      resolve({ value, done: false })
    } else {
      this.buffered.push(value)
    }
  }

  /** Ends the queue once the buffered values are read; with an error, the reader then throws it. */
  close(error?: Error): void {
    if (this.closed) return
    this.closed = true
    this.failure = error ?? null
    const waiting = this.waiting
    this.waiting = null
    if (waiting && error) waiting.reject(error)
    else waiting?.resolve({ value: undefined, done: true })
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => {
        if (this.buffered.length > 0) return Promise.resolve({ value: this.buffered.shift()!, done: false })
        if (this.failure) return Promise.reject(this.failure)
        if (this.closed) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve, reject) => (this.waiting = { resolve, reject }))
      },
      // Breaking out of a for-await must not end the queue: the next loop keeps reading.
      return: () => Promise.resolve({ value: undefined, done: true }),
    }
  }
}
