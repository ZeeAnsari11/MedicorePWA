import { describe, expect, it } from 'vitest'
import { parseSseBlock, splitSse } from './sse'

describe('server-sent events', () => {
  it('parses an event block', () => {
    expect(parseSseBlock('event: change\ndata: {"topics":["sales"]}')).toEqual({ event: 'change', data: '{"topics":["sales"]}' })
    expect(parseSseBlock('data: a\ndata: b')).toEqual({ event: 'message', data: 'a\nb' })
  })
  it('keeps the unfinished block for the next chunk', () => {
    expect(splitSse('event: change\ndata: 1\n\nevent: ch')).toEqual({ blocks: ['event: change\ndata: 1'], rest: 'event: ch' })
    expect(splitSse('partial')).toEqual({ blocks: [], rest: 'partial' })
  })
})
