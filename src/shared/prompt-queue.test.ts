import { describe, expect, it } from 'vitest'
import { cancelQueued, editQueued, enqueue, takeNext } from './prompt-queue'

describe('prompt queue', () => {
  it('sends queued prompts in the order they were sent', () => {
    let queue = enqueue([], { id: 'q1', text: 'first' })
    queue = enqueue(queue, { id: 'q2', text: 'second' })

    const [next, rest] = takeNext(queue)
    expect(next).toEqual({ id: 'q1', text: 'first' })
    expect(takeNext(rest)).toEqual([{ id: 'q2', text: 'second' }, []])
  })

  it('takes nothing from an empty queue', () => {
    expect(takeNext([])).toEqual([null, []])
  })

  it('edits a pending prompt in place', () => {
    const queue = [
      { id: 'q1', text: 'first' },
      { id: 'q2', text: 'second' },
    ]
    expect(editQueued(queue, 'q1', 'first, edited')).toEqual([
      { id: 'q1', text: 'first, edited' },
      { id: 'q2', text: 'second' },
    ])
  })

  it('cancels a pending prompt edited down to nothing', () => {
    const queue = [{ id: 'q1', text: 'first' }]
    expect(editQueued(queue, 'q1', '   ')).toEqual([])
  })

  it('keeps a pending prompt’s images through an edit, even one that clears its text', () => {
    const images = [{ name: 'shot.png', mimeType: 'image/png' as const, data: 'AAAA' }]
    const queue = [{ id: 'q1', text: 'what is this?', images }]
    expect(editQueued(queue, 'q1', 'and this?')).toEqual([{ id: 'q1', text: 'and this?', images }])
    expect(editQueued(queue, 'q1', '')).toEqual([{ id: 'q1', text: '', images }])
  })

  it('cancels a pending prompt, keeping the rest in order', () => {
    const queue = [
      { id: 'q1', text: 'first' },
      { id: 'q2', text: 'second' },
      { id: 'q3', text: 'third' },
    ]
    expect(cancelQueued(queue, 'q2')).toEqual([
      { id: 'q1', text: 'first' },
      { id: 'q3', text: 'third' },
    ])
  })

  it('ignores edits and cancels of a prompt that already left the queue', () => {
    const queue = [{ id: 'q2', text: 'second' }]
    expect(editQueued(queue, 'q1', 'late edit')).toBe(queue)
    expect(cancelQueued(queue, 'q1')).toBe(queue)
  })
})
