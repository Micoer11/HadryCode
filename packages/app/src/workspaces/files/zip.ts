/**
 * A small ZIP writer for workspace downloads. Entries are stored with raw DEFLATE when it shrinks
 * them and uncompressed otherwise, using only Web APIs available in the app renderer.
 */

export type ZipEntry = {
  /** Entry path inside the archive, with forward slashes. A trailing slash marks a directory. */
  readonly path: string
  readonly data: Uint8Array
  /** Modification time; defaults to the time the archive is written. */
  readonly modified?: Date
}

const LOCAL_HEADER = 0x04034b50

const CENTRAL_HEADER = 0x02014b50

const END_OF_CENTRAL_DIRECTORY = 0x06054b50

const UTF8_FLAG = 0x0800

const DEFLATE_METHOD = 8

const STORE_METHOD = 0

const MAX_UINT16 = 0xffff

const MAX_UINT32 = 0xffffffff

let crcTable: Uint32Array | undefined

function table() {
  if (crcTable) return crcTable

  const next = new Uint32Array(256)

  for (let index = 0; index < 256; index++) {
    let value = index

    for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1

    next[index] = value >>> 0
  }

  crcTable = next

  return next
}

export function crc32(data: Uint8Array) {
  const lookup = table()
  let crc = 0xffffffff

  for (let index = 0; index < data.length; index++) crc = lookup[(crc ^ data[index]!) & 0xff]! ^ (crc >>> 8)

  return (crc ^ 0xffffffff) >>> 0
}

function dosDateTime(date: Date) {
  const year = Math.min(Math.max(date.getFullYear(), 1980), 2107)
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2)
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate()

  return { time, day }
}

async function deflateRaw(data: Uint8Array): Promise<Uint8Array | undefined> {
  if (data.length === 0 || typeof CompressionStream === "undefined") return undefined

  try {
    const stream = new Blob([new Uint8Array(data)]).stream().pipeThrough(new CompressionStream("deflate-raw"))
    const compressed = new Uint8Array(await new Response(stream).arrayBuffer())

    return compressed.length < data.length ? compressed : undefined
  } catch {
    return undefined
  }
}

function writeUint16(view: DataView, offset: number, value: number) {
  view.setUint16(offset, value, true)
}

function writeUint32(view: DataView, offset: number, value: number) {
  view.setUint32(offset, value >>> 0, true)
}

/** Builds a ZIP archive containing the given entries in order. */
export async function createZip(entries: readonly ZipEntry[]): Promise<Uint8Array<ArrayBuffer>> {
  if (entries.length > MAX_UINT16) throw new Error("The folder has too many files for a ZIP archive")

  const encoder = new TextEncoder()
  const now = new Date()
  const localParts: Uint8Array[] = []
  const centralParts: Uint8Array[] = []
  let offset = 0

  for (const entry of entries) {
    const directory = entry.path.endsWith("/")
    const normalized = (directory ? entry.path : `${entry.path}/`).replace(/^\/+/, "").replace(/\/{2,}/g, "/")
    const name = directory ? normalized : normalized.slice(0, -1)
    const nameBytes = encoder.encode(name)
    const data = directory ? new Uint8Array() : new Uint8Array(entry.data)
    const compressed = directory ? undefined : await deflateRaw(data)
    const payload = compressed ?? data
    const method = compressed ? DEFLATE_METHOD : STORE_METHOD
    const crc = crc32(data)
    const { time, day } = dosDateTime(entry.modified ?? now)

    if (nameBytes.length > MAX_UINT16) throw new Error(`The path is too long for a ZIP archive: ${name}`)

    if (data.length > MAX_UINT32 || payload.length > MAX_UINT32) throw new Error(`The file is too large for a ZIP archive: ${name}`)

    const local = new Uint8Array(30 + nameBytes.length)
    const localView = new DataView(local.buffer)

    writeUint32(localView, 0, LOCAL_HEADER)
    writeUint16(localView, 4, 20)
    writeUint16(localView, 6, UTF8_FLAG)
    writeUint16(localView, 8, method)
    writeUint16(localView, 10, time)
    writeUint16(localView, 12, day)
    writeUint32(localView, 14, crc)
    writeUint32(localView, 18, payload.length)
    writeUint32(localView, 22, data.length)
    writeUint16(localView, 26, nameBytes.length)
    writeUint16(localView, 28, 0)
    local.set(nameBytes, 30)

    const central = new Uint8Array(46 + nameBytes.length)
    const centralView = new DataView(central.buffer)

    writeUint32(centralView, 0, CENTRAL_HEADER)
    writeUint16(centralView, 4, 20)
    writeUint16(centralView, 6, 20)
    writeUint16(centralView, 8, UTF8_FLAG)
    writeUint16(centralView, 10, method)
    writeUint16(centralView, 12, time)
    writeUint16(centralView, 14, day)
    writeUint32(centralView, 16, crc)
    writeUint32(centralView, 20, payload.length)
    writeUint32(centralView, 24, data.length)
    writeUint16(centralView, 28, nameBytes.length)
    writeUint16(centralView, 30, 0)
    writeUint16(centralView, 32, 0)
    writeUint16(centralView, 34, 0)
    writeUint16(centralView, 36, 0)
    writeUint32(centralView, 38, directory ? 0x10 : 0)
    writeUint32(centralView, 42, offset)
    central.set(nameBytes, 46)

    if (offset + local.length + payload.length > MAX_UINT32)
      throw new Error("The archive is too large for the ZIP format")

    localParts.push(local, payload)
    centralParts.push(central)
    offset += local.length + payload.length
  }

  const centralOffset = offset
  const centralSize = centralParts.reduce((total, part) => total + part.length, 0)

  if (centralOffset + centralSize > MAX_UINT32) throw new Error("The archive is too large for the ZIP format")

  const end = new Uint8Array(22)
  const endView = new DataView(end.buffer)

  writeUint32(endView, 0, END_OF_CENTRAL_DIRECTORY)
  writeUint16(endView, 4, 0)
  writeUint16(endView, 6, 0)
  writeUint16(endView, 8, entries.length)
  writeUint16(endView, 10, entries.length)
  writeUint32(endView, 12, centralSize)
  writeUint32(endView, 16, centralOffset)
  writeUint16(endView, 20, 0)

  const archive = new Uint8Array(offset + centralSize + end.length)
  let cursor = 0

  for (const part of [...localParts, ...centralParts, end]) {
    archive.set(part, cursor)
    cursor += part.length
  }

  return archive
}
