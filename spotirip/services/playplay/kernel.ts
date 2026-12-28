export interface KernelTransform {
  add1: number
  xor1: number
  mul1: number
  mask1: number
  add2: number
  xor2: number
  mul2: number
  mask2: number
  stateOffset: number
  tailOffset: number
  t1: number
  t2: Uint8Array
  t3: number
  t4: Uint8Array
}

export interface CipherKernel {
  blockTransform: (sw: Uint32Array, ow: Uint32Array) => void
  decrypt: (state: Uint8Array, counter: Uint8Array, currentBlock: number, offset: number, data: Uint8Array) => number
}

export function createCipherKernel(tables: Uint32Array, record: KernelTransform): CipherKernel {
  const T = tables
  const setWord = (out: Uint32Array, index: number, value: number): void => {
    out[index] = value >>> 0
  }

  function blockTransform(sw: Uint32Array, ow: Uint32Array): void {
    let uVar1 = 0
    let uVar10 = 0
    let uVar11 = 0
    let uVar12 = 0
    let uVar13 = 0
    let uVar14 = 0
    let uVar15 = 0
    let uVar16 = 0
    let uVar17 = 0
    let uVar2 = 0
    let uVar3 = 0
    let uVar5 = 0
    let uVar6 = 0
    let uVar7 = 0
    let uVar8 = 0
    let uVar9 = 0
    let local_68 = 0

    uVar10 = sw[1]
    uVar11 = sw[3]
    uVar7 = sw[2]
    uVar13 = sw[0]
    uVar9 =
        T[2304 + (uVar7>>>8&0xff)] ^
            T[2048 + (uVar7&0xff)] ^
            T[2560 + ((uVar7>>>0xe&0x3fc)/4)] ^
            T[2816 + (uVar7>>>0x18)] ^
            sw[6]
    uVar7 =
        T[256 + (uVar13>>>8&0xff)] ^
            T[0 + (uVar13&0xff)] ^
            T[512 + ((uVar13>>>0xe&0x3fc)/4)] ^
            T[768 + (uVar13>>>0x18)] ^
            sw[5]
    uVar10 =
        T[1280 + (uVar10>>>8&0xff)] ^
            T[1024 + (uVar10&0xff)] ^
            T[1536 + ((uVar10>>>0xe&0x3fc)/4)] ^
            T[1792 + (uVar10>>>0x18)] ^
            sw[7]
    uVar11 =
        T[3328 + (uVar11>>>8&0xff)] ^
            T[3072 + (uVar11&0xff)] ^
            T[3584 + ((uVar11>>>0xe&0x3fc)/4)] ^
            T[3840 + (uVar11>>>0x18)] ^
            sw[4]
    uVar16 =
        T[4352 + (uVar7&0xff)] ^
            T[4096 + (uVar7>>>0x18)] ^
            T[4608 + (uVar7>>>8&0xff)] ^
            T[4864 + ((uVar7>>>0xe&0x3fc)/4)] ^
            sw[10]
    uVar13 =
        T[5376 + (uVar10&0xff)] ^
            T[5120 + (uVar10>>>0x18)] ^
            T[5632 + (uVar10>>>8&0xff)] ^
            T[5888 + ((uVar10>>>0xe&0x3fc)/4)] ^
            sw[8]
    uVar10 =
        T[7424 + (uVar11&0xff)] ^
            T[7168 + (uVar11>>>0x18)] ^
            T[7680 + (uVar11>>>8&0xff)] ^
            T[7936 + ((uVar11>>>0xe&0x3fc)/4)] ^
            sw[0xb]
    uVar11 =
        T[6400 + (uVar9&0xff)] ^
            T[6144 + (uVar9>>>0x18)] ^
            T[6656 + (uVar9>>>8&0xff)] ^
            T[6912 + ((uVar9>>>0xe&0x3fc)/4)] ^
            sw[9]
    uVar14 =
        T[8448 + (uVar13>>>8&0xff)] ^
            T[8192 + (uVar16>>>0x18)] ^
            T[8704 + (uVar11>>>0x18)] ^
            T[8960 + (uVar10>>>0x18)] ^
            sw[0xc]
    uVar12 =
        T[9472 + ((uVar11>>>0xe&0x3fc)/4)] ^
            T[9216 + (uVar13&0xff)] ^
            T[9728 + ((uVar10>>>0xe&0x3fc)/4)] ^
            T[9984 + ((uVar16>>>0xe&0x3fc)/4)] ^
            sw[0xd]
    uVar7 =
        T[11520 + (uVar16&0xff)] ^
            T[11264 + (uVar10&0xff)] ^
            T[11776 + ((uVar13>>>0xe&0x3fc)/4)] ^
            T[12032 + (uVar11&0xff)] ^
            sw[0xf]
    uVar10 =
        T[10496 + (uVar10>>>8&0xff)] ^
            T[10240 + (uVar11>>>8&0xff)] ^
            T[10752 + (uVar16>>>8&0xff)] ^
            T[11008 + (uVar13>>>0x18)] ^
            sw[0xe]
    uVar13 =
        T[13568 + (uVar10>>>0x18)] ^
            T[13312 + (uVar12>>>8&0xff)] ^
            T[13824 + (uVar7&0xff)] ^
            T[14080 + (uVar14&0xff)] ^
            sw[0x10]
    uVar9 =
        T[12544 + ((uVar12>>>0xe&0x3fc)/4)] ^
            T[12288 + (uVar14>>>8&0xff)] ^
            T[12800 + (uVar10&0xff)] ^
            T[13056 + (uVar7>>>8&0xff)] ^
            sw[0x12]
    uVar11 =
        T[14592 + (uVar7>>>0x18)] ^
            T[14336 + ((uVar10>>>0xe&0x3fc)/4)] ^
            T[14848 + (uVar14>>>0x18)] ^
            T[15104 + (uVar12&0xff)] ^
            sw[0x13]
    uVar7 =
        T[15616 + ((uVar14>>>0xe&0x3fc)/4)] ^
            T[15360 + ((uVar7>>>0xe&0x3fc)/4)] ^
            T[15872 + (uVar12>>>0x18)] ^
            T[16128 + (uVar10>>>8&0xff)] ^
            sw[0x11]
    uVar12 =
        T[18688 + (uVar7>>>8&0xff)] ^
            T[18432 + (uVar11>>>8&0xff)] ^
            T[18944 + (uVar9>>>8&0xff)] ^
            T[19200 + ((uVar13>>>0xe&0x3fc)/4)] ^
            sw[0x15]
    uVar14 =
        T[19712 + (uVar9&0xff)] ^
            T[19456 + (uVar7&0xff)] ^
            T[19968 + (uVar13>>>8&0xff)] ^
            T[20224 + (uVar11&0xff)] ^
            sw[0x17]
    uVar10 =
        T[16640 + (uVar13&0xff)] ^
            T[16384 + (uVar9>>>0x18)] ^
            T[16896 + (uVar11>>>0x18)] ^
            T[17152 + (uVar7>>>0x18)] ^
            sw[0x16]
    uVar11 =
        T[17664 + ((uVar11>>>0xe&0x3fc)/4)] ^
            T[17408 + (uVar13>>>0x18)] ^
            T[17920 + ((uVar7>>>0xe&0x3fc)/4)] ^
            T[18176 + ((uVar9>>>0xe&0x3fc)/4)] ^
            sw[0x14]
    uVar13 =
        T[11520 + (uVar10&0xff)] ^
            T[11264 + (uVar14>>>8&0xff)] ^
            T[11776 + ((uVar11>>>0xe&0x3fc)/4)] ^
            T[12032 + (uVar12>>>8&0xff)] ^
            sw[0x1a]
    uVar9 =
        T[8448 + (uVar11>>>8&0xff)] ^
            T[8192 + (uVar10>>>0x18)] ^
            T[8704 + (uVar12&0xff)] ^
            T[8960 + (uVar14&0xff)] ^
            sw[0x1b]
    uVar7 =
        T[9472 + (uVar12>>>0x18)] ^
            T[9216 + (uVar11&0xff)] ^
            T[9728 + (uVar14>>>0x18)] ^
            T[9984 + ((uVar10>>>0xe&0x3fc)/4)] ^
            sw[0x18]
    uVar11 =
        T[10496 + ((uVar14>>>0xe&0x3fc)/4)] ^
            T[10240 + ((uVar12>>>0xe&0x3fc)/4)] ^
            T[10752 + (uVar10>>>8&0xff)] ^
            T[11008 + (uVar11>>>0x18)] ^
            sw[0x19]
    uVar14 =
        T[15616 + ((uVar9>>>0xe&0x3fc)/4)] ^
            T[15360 + ((uVar13>>>0xe&0x3fc)/4)] ^
            T[15872 + (uVar7>>>0x18)] ^
            T[16128 + (uVar11>>>8&0xff)] ^
            sw[0x1c]
    uVar10 =
        T[13568 + (uVar11>>>0x18)] ^
            T[13312 + (uVar7>>>8&0xff)] ^
            T[13824 + (uVar13&0xff)] ^
            T[14080 + (uVar9&0xff)] ^
            sw[0x1d]
    uVar12 =
        T[14592 + (uVar13>>>0x18)] ^
            T[14336 + ((uVar11>>>0xe&0x3fc)/4)] ^
            T[14848 + (uVar9>>>0x18)] ^
            T[15104 + (uVar7&0xff)] ^
            sw[0x1e]
    uVar13 =
        T[12544 + ((uVar7>>>0xe&0x3fc)/4)] ^
            T[12288 + (uVar9>>>8&0xff)] ^
            T[12800 + (uVar11&0xff)] ^
            T[13056 + (uVar13>>>8&0xff)] ^
            sw[0x1f]
    local_68 = (uVar14 & 0xff)
    uVar11 =
        T[19712 + (uVar13&0xff)] ^
            T[19456 + ((local_68 & 0xff))] ^
            T[19968 + (uVar10>>>8&0xff)] ^
            T[20224 + (uVar12&0xff)] ^
            sw[0x22]
    uVar9 =
        T[18688 + (uVar14>>>8&0xff)] ^
            T[18432 + (uVar12>>>8&0xff)] ^
            T[18944 + (uVar13>>>8&0xff)] ^
            T[19200 + ((uVar10>>>0xe&0x3fc)/4)] ^
            sw[0x21]
    uVar7 =
        T[16640 + (uVar10&0xff)] ^
            T[16384 + (uVar13>>>0x18)] ^
            T[16896 + (uVar12>>>0x18)] ^
            T[17152 + (uVar14>>>0x18)] ^
            sw[0x20]
    uVar10 =
        T[17664 + ((uVar12>>>0xe&0x3fc)/4)] ^
            T[17408 + (uVar10>>>0x18)] ^
            T[17920 + ((uVar14>>>0xe&0x3fc)/4)] ^
            T[18176 + ((uVar13>>>0xe&0x3fc)/4)] ^
            sw[0x23]
    uVar14 =
        T[8448 + (uVar10>>>8&0xff)] ^
            T[8192 + (uVar7>>>0x18)] ^
            T[8704 + (uVar9&0xff)] ^
            T[8960 + (uVar11&0xff)] ^
            sw[0x24]
    uVar13 =
        T[11520 + (uVar7&0xff)] ^
            T[11264 + (uVar11>>>8&0xff)] ^
            T[11776 + ((uVar10>>>0xe&0x3fc)/4)] ^
            T[12032 + (uVar9>>>8&0xff)] ^
            sw[0x26]
    uVar12 =
        T[9472 + (uVar9>>>0x18)] ^
            T[9216 + (uVar10&0xff)] ^
            T[9728 + (uVar11>>>0x18)] ^
            T[9984 + ((uVar7>>>0xe&0x3fc)/4)] ^
            sw[0x27]
    uVar10 =
        T[10496 + ((uVar11>>>0xe&0x3fc)/4)] ^
            T[10240 + ((uVar9>>>0xe&0x3fc)/4)] ^
            T[10752 + (uVar7>>>8&0xff)] ^
            T[11008 + (uVar10>>>0x18)] ^
            sw[0x25]
    uVar7 =
        T[14592 + (uVar13>>>0x18)] ^
            T[14336 + ((uVar10>>>0xe&0x3fc)/4)] ^
            T[14848 + (uVar14>>>0x18)] ^
            T[15104 + (uVar12&0xff)] ^
            sw[0x29]
    uVar9 =
        T[12544 + ((uVar12>>>0xe&0x3fc)/4)] ^
            T[12288 + (uVar14>>>8&0xff)] ^
            T[12800 + (uVar10&0xff)] ^
            T[13056 + (uVar13>>>8&0xff)] ^
            sw[0x2a]
    uVar11 =
        T[13568 + (uVar10>>>0x18)] ^
            T[13312 + (uVar12>>>8&0xff)] ^
            T[13824 + (uVar13&0xff)] ^
            T[14080 + (uVar14&0xff)] ^
            sw[0x28]
    uVar10 =
        T[15616 + ((uVar14>>>0xe&0x3fc)/4)] ^
            T[15360 + ((uVar13>>>0xe&0x3fc)/4)] ^
            T[15872 + (uVar12>>>0x18)] ^
            T[16128 + (uVar10>>>8&0xff)] ^
            sw[0x2b]
    uVar17 =
        T[16640 + (uVar11&0xff)] ^
            T[16384 + (uVar9>>>0x18)] ^
            T[16896 + (uVar7>>>0x18)] ^
            T[17152 + (uVar10>>>0x18)] ^
            sw[0x2c]
    uVar8 =
        T[19712 + (uVar9&0xff)] ^
            T[19456 + (uVar10&0xff)] ^
            T[19968 + (uVar11>>>8&0xff)] ^
            T[20224 + (uVar7&0xff)] ^
            sw[0x2f]
    uVar5 =
        T[17664 + ((uVar7>>>0xe&0x3fc)/4)] ^
            T[17408 + (uVar11>>>0x18)] ^
            T[17920 + ((uVar10>>>0xe&0x3fc)/4)] ^
            T[18176 + ((uVar9>>>0xe&0x3fc)/4)] ^
            sw[0x2e]
    uVar15 =
        T[18688 + (uVar10>>>8&0xff)] ^
            T[18432 + (uVar7>>>8&0xff)] ^
            T[18944 + (uVar9>>>8&0xff)] ^
            T[19200 + ((uVar11>>>0xe&0x3fc)/4)] ^
            sw[0x2d]
    uVar6 =
        T[20736 + (uVar5>>>8&0xff)] ^
            T[20480 + (uVar17>>>0x18)] ^
            T[20992 + (uVar15&0xff)] ^
            T[21248 + (uVar8&0xff)] ^
            sw[0x30]
    uVar13 =
        T[21760 + (uVar15>>>0x18)] ^
            T[21504 + (uVar5&0xff)] ^
            T[22016 + (uVar8>>>0x18)] ^
            T[22272 + ((uVar17>>>0xe&0x3fc)/4)] ^
            sw[0x31]
    uVar10 =
        T[25856 + (uVar13&0xff)]
    uVar11 =
        T[25600 + (uVar13>>>0x18)]
    uVar7 =
        T[26112 + (uVar13>>>8&0xff)]
    uVar13 =
        T[26368 + ((uVar13>>>0xe&0x3fc)/4)]
    uVar16 =
        T[22784 + ((uVar8>>>0xe&0x3fc)/4)] ^
            T[22528 + ((uVar15>>>0xe&0x3fc)/4)] ^
            T[23040 + (uVar17>>>8&0xff)] ^
            T[23296 + (uVar5>>>0x18)] ^
            sw[0x32]
    uVar9 =
        T[26880 + (uVar16&0xff)]
    uVar12 =
        T[26624 + (uVar16>>>0x18)]
    uVar14 =
        T[27136 + (uVar16>>>8&0xff)]
    uVar16 =
        T[27392 + ((uVar16>>>0xe&0x3fc)/4)]
    uVar17 =
        T[23808 + (uVar17&0xff)] ^
            T[23552 + (uVar8>>>8&0xff)] ^
            T[24064 + ((uVar5>>>0xe&0x3fc)/4)] ^
            T[24320 + (uVar15>>>8&0xff)] ^
            sw[0x33]
    uVar5 =
        T[27904 + (uVar17&0xff)]
    uVar8 =
        T[27648 + (uVar17>>>0x18)]
    uVar15 =
        T[28160 + (uVar17>>>8&0xff)]
    uVar17 =
        T[28416 + ((uVar17>>>0xe&0x3fc)/4)]
    uVar1 = sw[0x35]
    uVar2 = sw[0x36]
    uVar3 = sw[0x37]
    setWord(ow, 0,
        T[24832 + (uVar6>>>8&0xff)]^
            T[24576 + (uVar6&0xff)]^
            T[25088 + ((uVar6>>>0xe&0x3fc)/4)]^
            T[25344 + (uVar6>>>0x18)]^
            sw[0x34])
    setWord(ow, 1, uVar10^uVar11^uVar7^uVar13^uVar1)
    setWord(ow, 2, uVar9^uVar12^uVar14^uVar16^uVar2)
    setWord(ow, 3, uVar5^uVar8^uVar15^uVar17^uVar3)
  }

  function transformedByte(state: Uint8Array): number {
    const tail: number = state[record.tailOffset]
    const first: number = state[record.stateOffset] ^ record.t1
    const index1: number = Math.imul((((first + record.add1) >>> 0) ^ record.xor1) >>> 0, record.mul1) & record.mask1
    const mixed: number = (first + record.t2[index1]) & 0xff
    const combined: number = mixed ^ tail
    const second: number = (((combined & 0xff) + 1) & 0xff) ^ tail
    const third: number = second ^ record.t3
    const index2: number = Math.imul((((third + record.add2) >>> 0) ^ record.xor2) >>> 0, record.mul2) & record.mask2
    return (third + record.t4[index2]) & 0xff
  }

  function decrypt(state: Uint8Array, counter: Uint8Array, currentBlock: number, offset: number, data: Uint8Array): number {
    if (data.length === 0) return currentBlock
    const sw: Uint32Array = new Uint32Array(state.buffer, state.byteOffset, 186)
    const cw: Uint32Array = new Uint32Array(counter.buffer, counter.byteOffset, 4)
    let position: number = offset % 16
    let cursor: number = 0
    let block: number = currentBlock
    while (cursor < data.length) {
      const available: number = 16 - position
      const count: number = Math.min(available, data.length - cursor)
      for (let index = 0; index < count; index += 1) data[cursor + index] ^= counter[position + index]
      cursor += count
      position = 0
      if (count === available) {
        const old: number = state[736] | (state[737] << 8)
        if (old === 0) {
          state[record.stateOffset] = transformedByte(state)
          blockTransform(sw, cw)
        }
        const next: number = (old - 1) & 0xffff
        state[736] = next & 0xff
        state[737] = next >>> 8
        state[15] = state[0xe0 + state[15]]
        if ((old & 0xff) === 0) state[14] = state[0x1e0 + state[14]]
        blockTransform(sw, cw)
        block += 1
      }
    }
    return block
  }

  return { blockTransform, decrypt }
}
