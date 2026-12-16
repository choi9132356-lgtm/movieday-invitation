import { crc32 } from 'node:zlib'

const descriptorFlag = 8
const zip32Limit = 0xffffffff

function entryHeader(signature, length) {
  const header = Buffer.alloc(length)
  header.writeUInt32LE(signature)
  return header
}

export async function* zipEntries(entries) {
  const directory = []
  let offset = 0

  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'ascii')
    const local = entryHeader(0x04034b50, 30)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(descriptorFlag, 6)
    local.writeUInt16LE(33, 12)
    local.writeUInt16LE(name.length, 26)
    const start = offset
    yield local
    yield name

    let checksum = 0
    let size = 0
    for await (const chunk of entry.chunks()) {
      checksum = crc32(chunk, checksum)
      size += chunk.length
      yield chunk
    }

    const descriptor = entryHeader(0x08074b50, 16)
    descriptor.writeUInt32LE(checksum, 4)
    descriptor.writeUInt32LE(size, 8)
    descriptor.writeUInt32LE(size, 12)
    yield descriptor
    offset += local.length + name.length + size + descriptor.length
    if (offset >= zip32Limit) throw new RangeError('Invitation archive exceeds the ZIP size limit.')

    const central = entryHeader(0x02014b50, 46)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(descriptorFlag, 8)
    central.writeUInt16LE(33, 14)
    central.writeUInt32LE(checksum, 16)
    central.writeUInt32LE(size, 20)
    central.writeUInt32LE(size, 24)
    central.writeUInt16LE(name.length, 28)
    central.writeUInt32LE(start, 42)
    directory.push(Buffer.concat([central, name]))
  }

  const directorySize = directory.reduce((total, entry) => total + entry.length, 0)
  const end = entryHeader(0x06054b50, 22)
  end.writeUInt16LE(directory.length, 8)
  end.writeUInt16LE(directory.length, 10)
  end.writeUInt32LE(directorySize, 12)
  end.writeUInt32LE(offset, 16)
  yield* directory
  yield end
}
