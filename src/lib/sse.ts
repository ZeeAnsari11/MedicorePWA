/** One server-sent event block ("event: x\ndata: y") -> its name and joined data. */
export function parseSseBlock(block: string): { event: string; data: string } {
  let event = 'message'
  const data: string[] = []
  for (const line of block.split(/\r?\n/)) {
    if (line.startsWith('event:')) event = line.slice(6).trim()
    else if (line.startsWith('data:')) data.push(line.slice(5).trim())
  }
  return { event, data: data.join('\n') }
}

/** Splits a text buffer into whole blocks plus the unfinished remainder. */
export function splitSse(buffer: string): { blocks: string[]; rest: string } {
  const parts = buffer.split(/\r?\n\r?\n/)
  return { blocks: parts.slice(0, -1), rest: parts[parts.length - 1] ?? '' }
}
