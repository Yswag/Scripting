export class ProtoWriter {
  private buffer: Uint8Array
  private length: number = 0

  constructor(capacity: number = 256) {
    this.buffer = new Uint8Array(Math.max(16, capacity))
  }

  private ensure(extra: number): void {
    if (this.length + extra <= this.buffer.length) return
    let size: number = this.buffer.length * 2
    while (size < this.length + extra) size *= 2
    const next: Uint8Array = new Uint8Array(size)
    next.set(this.buffer.subarray(0, this.length))
    this.buffer = next
  }

  byte(value: number): void {
    this.ensure(1)
    this.buffer[this.length] = value & 0xff
    this.length += 1
  }

  bytesRaw(value: Uint8Array): void {
    this.ensure(value.length)
    this.buffer.set(value, this.length)
    this.length += value.length
  }

  varint(value: number | bigint): void {
    let current: bigint = typeof value === "bigint" ? value : BigInt(value)
    if (current < 0n) current = BigInt.asUintN(64, current)
    while (current >= 0x80n) {
      this.byte(Number(current & 0x7fn) | 0x80)
      current >>= 7n
    }
    this.byte(Number(current))
  }

  tag(field: number, wire: number): void {
    this.varint((field << 3) | wire)
  }

  varintField(field: number, value: number | bigint): void {
    this.tag(field, 0)
    this.varint(value)
  }

  sint32Field(field: number, value: number): void {
    const zigzag: number = ((value << 1) ^ (value >> 31)) >>> 0
    this.varintField(field, zigzag)
  }

  boolField(field: number, value: boolean): void {
    this.varintField(field, value ? 1 : 0)
  }

  bytesField(field: number, value: Uint8Array): void {
    this.tag(field, 2)
    this.varint(value.length)
    this.bytesRaw(value)
  }

  stringField(field: number, value: string): void {
    this.bytesField(field, new TextEncoder().encode(value))
  }

  messageField(field: number, value: ProtoWriter): void {
    this.bytesField(field, value.finish())
  }

  finish(): Uint8Array {
    return this.buffer.slice(0, this.length)
  }
}

export interface ProtoField {
  field: number
  wire: number
  int?: bigint
  bytes?: Uint8Array
  fixed32?: number
  fixed64?: bigint
}

export class ProtoReader {
  private bytes: Uint8Array
  private offset: number = 0
  private limit: number

  constructor(bytes: Uint8Array) {
    this.bytes = bytes
    this.limit = bytes.length
  }

  private varint(): bigint {
    let value: bigint = 0n
    let shift: bigint = 0n
    for (let count = 0; count < 10; count += 1) {
      if (this.offset >= this.limit) throw new Error("proto: truncated varint")
      const byte: number = this.bytes[this.offset]
      this.offset += 1
      value |= BigInt(byte & 0x7f) << shift
      if ((byte & 0x80) === 0) return value
      shift += 7n
    }
    throw new Error("proto: varint too long")
  }

  next(): ProtoField | null {
    if (this.offset >= this.limit) return null
    const key: bigint = this.varint()
    const field: number = Number(key >> 3n)
    const wire: number = Number(key & 7n)
    if (wire === 0) return { field, wire, int: this.varint() }
    if (wire === 1) {
      if (this.offset + 8 > this.limit) throw new Error("proto: truncated fixed64")
      let value: bigint = 0n
      for (let index = 7; index >= 0; index -= 1) value = (value << 8n) | BigInt(this.bytes[this.offset + index])
      this.offset += 8
      return { field, wire, fixed64: value }
    }
    if (wire === 2) {
      const length: number = Number(this.varint())
      if (this.offset + length > this.limit) throw new Error("proto: truncated bytes")
      const value: Uint8Array = this.bytes.slice(this.offset, this.offset + length)
      this.offset += length
      return { field, wire, bytes: value }
    }
    if (wire === 5) {
      if (this.offset + 4 > this.limit) throw new Error("proto: truncated fixed32")
      const value: number =
        this.bytes[this.offset] |
        (this.bytes[this.offset + 1] << 8) |
        (this.bytes[this.offset + 2] << 16) |
        (this.bytes[this.offset + 3] << 24)
      this.offset += 4
      return { field, wire, fixed32: value >>> 0 }
    }
    throw new Error("proto: unsupported wire type " + wire)
  }
}

export function readString(field: ProtoField | undefined): string {
  return field?.bytes === undefined ? "" : new TextDecoder().decode(field.bytes)
}

export function readBytes(field: ProtoField | undefined): Uint8Array {
  return field?.bytes ?? new Uint8Array(0)
}

export function zigzag32(value: bigint): number {
  const raw: number = Number(BigInt.asUintN(32, value))
  return (raw >>> 1) ^ -(raw & 1)
}
