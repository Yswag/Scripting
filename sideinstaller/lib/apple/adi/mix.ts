export function byte(value: number): number {
  return value & 0xff
}

export function rotl8(value: number, shift: number): number {
  const amount = shift & 7
  return ((value << amount) | (value >>> (8 - amount))) & 0xff
}

export function rotr32(value: number, shift: number): number {
  const amount = shift & 31
  return ((value >>> amount) | (value << (32 - amount))) >>> 0
}

export function cubeByte(value: number): number {
  return (value * value * value) & 0xff
}

export function xorShifts(value: number, left: number, right: number): number {
  return ((value << left) ^ (value >>> right)) & 0xff
}

export function linearApply(basis: ArrayLike<number>, value: number): number {
  let result = 0
  for (let bit = 0; bit < 8; bit += 1) {
    if (value & (1 << bit)) result ^= basis[bit]
  }
  return result
}
