export * as Token from "./token.js"

const CHARS_PER_TOKEN = 4
const DENSE_CHARS_PER_TOKEN = 2

/**
 * Whether an ASCII whitespace-delimited chunk is dense enough that tokenizers tend to split it into
 * shorter pieces than the usual four characters per token: mixed letters and digits, long numeric IDs,
 * consonant-heavy words, or random mixed-case text.
 */
const isDenseAscii = (chunk: string) => {
  if (chunk.length < 8) return false
  let digits = 0
  let letters = 0
  let vowels = 0
  let caseChanges = 0
  let previousCase = 0
  for (let index = 0; index < chunk.length; index++) {
    const code = chunk.charCodeAt(index)
    if (code < 0x21 || code > 0x7e) return false
    if (code >= 0x30 && code <= 0x39) {
      digits++
      previousCase = 0
      continue
    }
    const upper = code >= 0x41 && code <= 0x5a
    const lower = code >= 0x61 && code <= 0x7a
    if (!upper && !lower) {
      previousCase = 0
      continue
    }
    letters++
    if (upper) caseChanges += previousCase === 2 ? 1 : 0
    else caseChanges += previousCase === 1 ? 1 : 0
    previousCase = upper ? 1 : 2
    if (upper) {
      if (code === 0x41 || code === 0x45 || code === 0x49 || code === 0x4f || code === 0x55) vowels++
    } else if (code === 0x61 || code === 0x65 || code === 0x69 || code === 0x6f || code === 0x75) {
      vowels++
    }
  }
  if (digits >= 2 && letters >= 2) return true
  if (digits >= 6 && letters === 0) return true
  if (letters >= 16 && caseChanges >= chunk.length * 0.3) return true
  if (letters < 12 || vowels / letters >= 0.1) return false
  const unique = new Set<number>()
  for (let index = 0; index < chunk.length; index++) unique.add(chunk.charCodeAt(index))
  return unique.size > 2
}

export const estimate = (input: string) => {
  let dense = 0
  for (const match of input.matchAll(/\S+/g)) {
    if (isDenseAscii(match[0])) dense += match[0].length
  }
  // Dense chunks cost about one token per two characters instead of one per four.
  return Math.round(input.length / CHARS_PER_TOKEN + dense / DENSE_CHARS_PER_TOKEN - dense / CHARS_PER_TOKEN)
}
