import type { Bytes } from "../encoding"
import { fromHex } from "../encoding"
import { byte, cubeByte, rotl8, xorShifts } from "./mix"
import { mixerWorkingBase, seedWorkingBase } from "./tables"

const seedBase = fromHex(seedWorkingBase)
const mixerBase = fromHex(mixerWorkingBase)

function addWrapped(output: Bytes, index: number, delta: number): void {
  const position = index % output.length
  output[position] = byte(output[position] + delta)
}

function foldAdjustmentTables(output: Bytes, working: Bytes, local: Bytes): void {
  for (let index = 0; index < 64; index += 1) {
    output[index % output.length] ^= working[index] ^ local[index]
  }
}

export function adjustHardwareSeed(state: Bytes, output: Bytes, parameters: Bytes): void {
  if (output.length === 0) throw new Error("adi: empty provisioning adjustment output")
  const initial = state.slice()
  const working = seedBase.slice()
  const local = new Uint8Array(64)
  const fixed = new Uint8Array(64)
  for (let index = 0; index < 64; index += 1) {
    local[index] = parameters[64 + index] ^ 0x78
    fixed[index] = byte(parameters[index] + 0xe9)
  }
  const table26Lookup = fixed[initial[90] & 0x3f]
  working[26] = byte(
    (byte((initial[75] * table26Lookup) >>> 1) - ((initial[75] * table26Lookup) & 0xf2) + 0x79) ^ 0x79,
  )
  state[197] = byte(initial[69] + initial[197])
  working[40] = byte(initial[231] ^ 0xf3)
  state[239] = byte(initial[239] + 0xe1)
  const stateBits = byte((initial[153] & 0x1a) | (initial[194] & 0xe4))
  local[23] = byte(((stateBits >>> 1) - (stateBits & 0xf0) + 0x78) ^ 0x78)
  local[6] = 0x28
  const table5Lookup = working[initial[153] & 0x3f]
  working[5] = byte(
    (0x77 +
      ((table5Lookup & 0x18) ^ 0xde) -
      ((2 * 0x77 + 0xfe * ((table5Lookup & 0x18) ^ 0x22)) & 0xf2) +
      0x79) ^
      0x79,
  )
  local[5] = byte(2 * Math.floor(fixed[initial[17] & 0x3f] / 5))
  const shiftedConstant = byte(xorShifts(0x77, initial[230] & 7, -initial[230] & 7))
  const outputMask = byte(shiftedConstant & 0x92)
  working[11] = byte(shiftedConstant & 0x10)
  const table22Lookup = local[initial[51] & 0x3f]
  const table22Shift = working[initial[112] & 0x3f]
  state[64] = byte(working[initial[103] & 0x3f] + initial[64])
  state[11] = byte(initial[121] >>> 1)
  working[32] = byte((0x1a + 0x4b) ^ 0x80)
  working[52] = byte(0xdc ^ Math.floor(byte((0x39 & 0xad) ^ 0x83) / 5))
  const table45Lookup = working[initial[59] & 0x3f]
  const shiftedLookup = byte(
    xorShifts((table22Lookup & 0x90) ^ 0x2a, (table22Shift & 2) ^ 7, (table22Shift & 2) ^ 1),
  )
  local[22] = byte(shiftedLookup + 0x62)
  working[45] = byte(
    (0xfd +
      (((byte(table45Lookup ^ 0x79) >>> 1) & 0x1c) ^ 0x82) -
      ((2 * 0xfd + ((table45Lookup & 0x38) ^ 0x3c)) & 0xf2) +
      0x79) ^
      0x79,
  )
  working[53] = 0x5e
  local[12] = 0x84
  const output8Lookup = local[initial[75] & 0x3f]
  const table2Left = fixed[initial[198] & 0x3f]
  const table2Right = fixed[initial[163] & 0x3f]
  working[2] = byte(
    0x7c +
      (((initial[65] & 0x33) | ((table2Right & table2Left) & 0xcc)) |
        ((table2Right | table2Left) & 0xc8)),
  )
  state[81] = byte(2 * state[239] + 0xa4)
  const differenceLeft = local[initial[130] & 0x3f]
  const differenceRight = working[initial[83] & 0x3f]
  working[41] = byte(0xa1 ^ (byte(state[64] ^ 0xff) * (initial[151] ^ 0x2d)))
  const state192Shift = working[initial[158] & 0x3f]
  state[192] = byte(
    (initial[192] ^ byte(0x50 << (state192Shift & 7))) ^ byte(0x50 >>> (-state192Shift & 7)),
  )
  const combinedLeft = working[initial[191] & 0x3f]
  const combinedRight = fixed[initial[175] & 0x3f]
  state[76] = byte((0xc6 & 0xdd) ^ 0x86)
  working[49] = byte(0x80 + 0x43)
  state[131] = byte(initial[131] - (Math.floor(fixed[initial[160] & 0x3f] / 3) & 0x76))
  const state10Lookup = local[initial[210] & 0x3f]
  state[10] = byte(
    initial[10] - ~((state10Lookup & 0x0f) | (0xc5 & ((state10Lookup & 0xf0) ^ 0x0f))),
  )
  working[22] = byte(0xe6 - ((working[initial[72] & 0x3f] ^ 0xdd) & initial[139] & 0xa7))
  const lookupDifference = byte((differenceRight - differenceLeft) | 8)
  const lookupBias = byte(-lookupDifference - 13)
  local[14] = byte(
    local[initial[48] & 0x3f] -
      ((fixed[lookupBias & 0x3f] & (working[11] ^ 0xff)) | (working[11] & 0x94)) +
      0xda,
  )
  const combinedLookups = byte(
    (combinedLeft & combinedRight) | ((combinedLeft | combinedRight) & 0x7d),
  )
  const foldedBits = rotl8(combinedLookups, 1)
  working[51] = byte(foldedBits ^ 0xc1)
  const output9Shift = local[initial[146] & 0x3f]
  const squareLookup = working[initial[247] & 0x3f]
  working[32] = byte(working[32] ^ ((((0xe1 & 0xe2) ^ 0xe2) | (initial[203] & 0xe1)) + 0xd8))
  const output21Lookup = local[initial[211] & 0x3f]
  const state77Left = fixed[initial[180] & 0x3f]
  const state77Right = fixed[initial[194] & 0x3f]
  const state77Bits = byte(((initial[23] ^ 0x40) | state77Left) & 0xb9)
  state[77] = byte(
    (((initial[23] & state77Left) | state77Bits) & (state77Right * 3)) |
      (((((3 * state77Right + 0x80) | (initial[23] & state77Left)) | state77Bits) & 0x75)),
  )
  working[57] = byte(lookupDifference + 0x6d + 0x4d)
  local[53] = initial[238]
  local[41] = cubeByte((fixed[lookupBias & 0x3f] + 0x80) & 0x63)
  working[29] = byte(0x9c - initial[207])
  local[49] = byte(
    ~(((initial[115] & 0x75) | (fixed[initial[113] & 0x3f] & 0x8a)) ^ 0x1b) ^ 0x78,
  )
  const table36Lookup = working[initial[185] & 0x3f]
  const table36Mask = local[initial[242] & 0x3f]
  working[36] = byte(
    (fixed[table36Lookup & 0x3f] ^ 0xc4) ^
      ((table36Mask & 0x43) | (0x39 & (table36Mask | 0x43))),
  )
  local[46] = byte(
    (((0x1c & 0xc1) ^ 0xc1) |
      (xorShifts(0xf6, -initial[128] & 7, initial[128] & 7) & 0x1c)) ^
      0x8a,
  )
  local[48] = 0xd4
  const table10Lookup = working[initial[166] & 0x3f]
  working[10] = byte(
    0x59 ^
      ((0xa7 & (table10Lookup ^ 0x88)) |
        ((~(0xa7 ^ 0x79) | ~(table10Lookup ^ 0x79)) & 0x51)),
  )
  const squareInput = byte((squareLookup & (local[6] ^ 0xff)) | (local[6] & 0x69))
  const squaredLookup = byte(squareInput * squareInput)
  const table34Lookup = working[(squaredLookup & 0x3f) ^ 0x0b]
  const table34Mask = working[initial[147] & 0x3f]
  working[34] = byte(
    0xd5 +
      table34Lookup +
      ((initial[53] & table34Mask) | ((initial[53] | table34Mask) & 0x33)),
  )
  const state163Left = local[initial[116] & 0x3f]
  const state163Right = local[initial[56] & 0x3f]
  const state163Lookup = working[initial[143] & 0x3f]
  const squareAdjustment = byte(squaredLookup ^ 0xcb)
  state[163] = byte(
    initial[163] -
      (((state163Lookup * 3) & (0xd9 ^ 0xff)) |
        (0xd9 &
          ((state163Right & (squareAdjustment ^ 0xff)) | (squareAdjustment & state163Left)))),
  )
  local[8] = byte((0x8c & 0xcb) ^ 0xa7)
  const table7Lookup = fixed[state[76] & 0x3f]
  working[7] = byte(
    0xa8 - ((table7Lookup & 0x18) | (working[51] & (table7Lookup | 0x18))),
  )
  const scaled = (byte(lookupBias | 0xc3) * 0xcd) & 0xfc00
  working[2] = byte(((byte(scaled >>> 10) ^ 0x39) + 0x40) ^ 0x79)
  working[23] = byte(0x15 + 5)
  const output0Lookup = fixed[initial[130] & 0x3f]
  const table11Left = local[initial[32] & 0x3f]
  const table11Right = fixed[state[10] & 0x3f]
  working[11] = byte(
    initial[237] &
      ((table11Left & table11Right) | (((table11Left ^ 0x20) | table11Right) & 0xde)),
  )
  state[32] = byte(
    initial[32] -
      ((Math.floor(initial[111] / 5) & (foldedBits ^ 0x3e)) | (working[51] & 0x19)),
  )
  const outputDelta = byte((initial[180] & 0xc3) | 0x10)
  const adjustments = new Uint8Array(32)
  adjustments[0] = byte(
    -(byte((output0Lookup & 0x88) | 0x17) * byte((output0Lookup & 0x88) | 0x17)) + 0xe7,
  )
  adjustments[1] = 0x78
  adjustments[2] = 0xdd
  adjustments[3] = 0x6f
  adjustments[4] = 0x79
  adjustments[5] = 0xb2
  adjustments[6] = byte(-lookupDifference + 0xb3)
  adjustments[7] = 0x88
  adjustments[8] = byte(
    outputMask -
      (((output8Lookup + 0xcf) & outputDelta |
        (((output8Lookup ^ 0x40) + 0x0f) & 0x2d)) |
        (outputDelta & 0x2d)) +
      0x1d,
  )
  adjustments[9] = xorShifts(
    fixed[initial[127] & 0x3f],
    (output9Shift + 0xb6) & 7,
    ((output9Shift ^ 0xff) + 0x53) & 7,
  )
  adjustments[10] = 0xa7
  adjustments[11] = squareAdjustment
  adjustments[12] = 0x3f
  adjustments[13] = 0x41
  adjustments[14] = 0xb9
  adjustments[15] = 6
  adjustments[16] = 0xe0
  adjustments[17] = 0xbb
  adjustments[18] = working[51]
  adjustments[19] = 0xb1
  adjustments[20] = 0x63
  adjustments[21] = byte(((output21Lookup ^ 0x18) | 0x9e) + fixed[initial[187] & 0x3f] + 0x2a)
  adjustments[22] = 0xc3
  adjustments[23] = 0x3b
  adjustments[24] = 0x7d
  adjustments[25] = byte(shiftedLookup + 0x62)
  adjustments[26] = 0xc3
  adjustments[27] = 0xd3
  adjustments[28] = 0xa5
  adjustments[29] = 0x93
  adjustments[30] = 0x94
  adjustments[31] = 0xde
  for (let index = 0; index < adjustments.length; index += 1) addWrapped(output, index, adjustments[index])
  foldAdjustmentTables(output, working, local)
}

export function adjustHardwareMixer(state: Bytes, output: Bytes, parameters: Bytes): void {
  if (output.length === 0) throw new Error("adi: empty provisioning adjustment output")
  const initial = state.slice()
  const working = mixerBase.slice()
  const local = new Uint8Array(64)
  const fixed = new Uint8Array(64)
  for (let index = 0; index < 64; index += 1) {
    local[index] = parameters[64 + index] ^ 0x7d
    fixed[index] = byte(parameters[index] + 0xba)
  }
  working[26] = byte(initial[54] ^ 0x73)
  working[40] = 0xfa
  local[25] = 0x4b
  local[47] = byte((((local[initial[144] & 0x3f] & 0xee) ^ 0xfe) + 0x15) ^ 0xca)
  local[58] = byte(-initial[97] + 0xe8)
  state[227] = initial[63]
  local[26] = byte(
    (((-(((0xed ^ 0xff) & 0xc9) | (0xed & (initial[148] + 0x6b))) + 0x31) ^ 0x7d) + 0x80) ^
      0x7d,
  )
  state[34] = byte(working[initial[28] & 0x3f] + initial[34] + 0x4b)
  local[8] = byte(
    ~(fixed[initial[41] & 0x3f] | 0xed) | ((0x8e * 0xfd + 0xba) & 0xec),
  )
  const rotationSource = fixed[initial[191] & 0x3f]
  const table2Left = working[initial[103] & 0x3f]
  const table2Right = working[initial[24] & 0x3f]
  working[2] = byte(
    ((initial[80] * table2Left & (table2Right * 0x9a)) |
      (table2Right * 0x9a & 0x76)) |
      (initial[80] * table2Left & 0x76),
  )
  state[199] = byte(initial[199] - ((initial[178] & 0xa5) | ((initial[114] * 3) & 0x5a)))
  working[38] = byte(0x41 + fixed[initial[29] & 0x3f])
  state[95] = byte(initial[95] - local[initial[5] & 0x3f])
  working[15] = byte(0xeb + 2 * working[initial[52] & 0x3f] - cubeByte(initial[54]))
  working[10] = byte((initial[148] + 0x4d) ^ 0x80)
  working[50] = 0x42
  const table11Lookup = working[initial[184] & 0x3f]
  const table11Shift = working[initial[65] & 0x3f]
  local[14] = byte(byte((local[58] & 0x6d) ^ 0x92) * ((local[58] & 0x6d) ^ 0x92) + 0x26)
  local[28] = byte(((initial[158] & local[initial[37] & 0x3f]) - initial[51]) ^ 0xad)
  local[11] = xorShifts(table11Lookup & 0x81, (table11Shift & 4) ^ 5, (table11Shift & 4) ^ 3)
  const output2Shift = working[initial[109] & 0x3f]
  const majorityLeft = fixed[initial[245] & 0x3f]
  const majorityRight = fixed[initial[45] & 0x3f]
  local[62] = byte((((initial[69] + 0x80) & 0x10) | ((initial[112] * 2) & 0x6c)) ^ 0x6b)
  const state24Mask = local[initial[24] & 0x3f]
  const lookupBias = byte(-(rotationSource >>> 1) + (rotationSource & 0x36) + 0x64)
  const rotatedBits = byte(
    ((initial[162] & rotl8(rotationSource, 7)) | ((initial[162] | lookupBias) & 0x18)) ^ 0x63,
  )
  const state24Lookup = fixed[rotatedBits & 0x3f]
  working[42] = 0x96
  state[24] = byte((state24Lookup | 0xcd) ^ ((state24Mask ^ 0x7d) & 0x47) ^ 0xe5)
  const state95Bits = byte(((initial[95] & 0x16) ^ 0x31) + 0x63)
  working[3] = byte((state95Bits & 0x8a) ^ 0x64)
  const combinedLeft = local[initial[74] & 0x3f]
  const cubedBits = cubeByte(byte(state95Bits | (initial[200] + 0x80)))
  const combinedRight = local[(-cubedBits + 0x16) & 0x3f]
  local[40] = byte(cubeByte(byte((initial[245] & 0x18) ^ 0x63)) + 0xae)
  state[174] = byte(
    -fixed[working[initial[92] & 0x3f] & 0x3f] - fixed[initial[6] & 0x3f] + initial[174],
  )
  const state103Lookup = working[initial[59] & 0x3f]
  const majorityBits = byte(
    (majorityRight & majorityLeft) | ((majorityRight | majorityLeft) & state95Bits),
  )
  const tableBits = byte(
    ((majorityBits & 0x99) | (local[26] & ((majorityBits ^ 0x19) | 0x99))) ^ 0xbe,
  )
  const selectedBits = byte(
    (state103Lookup & 0x2c) | (tableBits & ((state103Lookup & 0xd3) ^ 0x2c)),
  )
  const shiftSource = byte(initial[21] | fixed[state[34] & 0x3f])
  state[103] = byte(
    initial[103] ^ xorShifts(selectedBits, shiftSource & 7, -shiftSource & 7),
  )
  working[60] = byte(0x97 + 4)
  const state23Bits = byte(
    (initial[45] & 0xf4) | (Math.floor(fixed[initial[173] & 0x3f] / 3) & 9),
  )
  state[23] = byte(state23Bits ^ 2)
  const shiftedLookup = byte(
    xorShifts(fixed[((0xfd ^ 0x7f) + 0xc6) & 0x3f], -initial[120] & 7, initial[120] & 7),
  )
  const scaledBits = byte(((3 * rotatedBits) & 0x3d) + rotatedBits)
  state[235] = byte(
    initial[235] ^ ((shiftedLookup & scaledBits) | ((shiftedLookup | scaledBits) & 0xde)),
  )
  working[15] = byte(working[15] + 0x32)
  working[53] = byte(
    0x13 ^
      ((((0xe1 & 0xbc) ^ 0xbc) & (working[38] ^ 0xff)) |
        ((-cubedBits + 0x96) & working[38])),
  )
  state[126] = byte(initial[126] ^ (byte(local[initial[74] & 0x3f] + 0x3b) * 3))
  state[224] = 0xee
  state[253] = initial[146]
  const table36Left = local[state[235] & 0x3f]
  const table36Right = working[initial[111] & 0x3f]
  state[10] = byte(initial[10] + 0x7d)
  working[36] = byte(
    (((initial[99] * 2) ^
      (((table36Right ^ 0x5a) & 0xf0) | ((table36Left ^ 0x7d) & 0x0f))) ^
      0xe1) ^
      0x5d,
  )
  const output30Left = working[initial[9] & 0x3f]
  const output30Right = local[initial[168] & 0x3f]
  const combinedLookups = byte(
    ((combinedRight ^ 1) & (combinedLeft ^ 1)) |
      (0x2c & ((combinedRight ^ 1) | (combinedLeft ^ 1))),
  )
  const lookupIndex = byte((combinedLookups >>> 1) - (combinedLookups & 0x0c) + 6)
  working[13] = 0x0a
  const table2Mask = local[initial[53] & 0x3f]
  const table2Bits = byte(fixed[initial[105] & 0x3f] | 0x48)
  working[2] = byte(
    (table2Bits & (table2Mask ^ 0xff)) |
      ((table2Bits | (table2Mask ^ 0xff)) & 0xe8),
  )
  const product = byte(local[initial[22] & 0x3f] * fixed[initial[165] & 0x3f])
  working[55] = byte(product * product)
  const output7Lookup = fixed[working[initial[62] & 0x3f] & 0x3f]
  state[252] = byte(initial[252] ^ 0x5c)
  working[51] = byte(
    0xfa + (initial[210] | (local[58] + local[Math.floor(output7Lookup / 5) ^ 0x34])),
  )
  state[33] = byte(initial[33] - byte((working[initial[249] & 0x3f] * 0xa1) >>> 1))
  local[27] = byte(initial[217] * initial[217] + 0xdc)
  state[172] = byte(initial[172] ^ (initial[40] & 0x51) ^ 0xd5)
  working[56] = byte(
    (initial[106] & (lookupIndex ^ 0x18)) |
      ((lookupIndex ^ 0xa7) & ((initial[22] & 0x24) ^ 0x8b)),
  )
  const table32Lookup = fixed[initial[181] & 0x3f]
  working[32] = byte(
    0xe8 +
      (((((local[initial[130] & 0x3f] ^ 0x7d) & 0x32) |
        (fixed[initial[213] & 0x3f] & 0xcd)) ^
        0x30) &
        ((table32Lookup & local[8]) | (0xba & (table32Lookup | local[8])))),
  )
  const output18Left = working[initial[165] & 0x3f]
  local[1] = byte(local[initial[35] & 0x3f] ^ 0x3c)
  const output18Right = local[initial[85] & 0x3f]
  const adjustments = new Uint8Array(32)
  adjustments[0] = byte(lookupIndex ^ 0xe7)
  adjustments[1] = 0x46
  adjustments[2] = xorShifts(
    byte(fixed[initial[254] & 0x3f] * 3),
    output2Shift & 7,
    -output2Shift & 7,
  )
  adjustments[3] = 0xfa
  adjustments[4] = 0x0f
  adjustments[5] = 0x2c
  adjustments[6] = 0x0c
  adjustments[7] = byte(Math.floor(output7Lookup / 5) ^ 0x74)
  adjustments[8] = 0x26
  adjustments[9] = byte(fixed[initial[136] & 0x3f] + 0x25)
  adjustments[10] = 0xbc
  adjustments[11] = 0x6b
  adjustments[12] = 0x48
  adjustments[13] = state95Bits
  adjustments[14] = 0x48
  adjustments[15] = 0xa1
  adjustments[16] = 0xd0
  adjustments[17] = scaledBits
  adjustments[18] = byte(
    (((output18Right ^ 0x7d) & 0x5e) | ((byte(output18Left ^ 0x5a) * 2) & 0xa0)) ^ 0xfc,
  )
  adjustments[19] = 0x3a
  adjustments[20] = tableBits
  adjustments[21] = 0x7b
  adjustments[22] = 0x6b
  adjustments[23] = byte(-cubedBits + 0x96)
  adjustments[24] = 0xee
  adjustments[25] = 0x42
  adjustments[26] = 0x77
  adjustments[27] = initial[105]
  adjustments[28] = 0xfa
  adjustments[29] = 2
  adjustments[30] = byte(
    ((output30Left & output30Right) |
      (((output30Left ^ 8) | (output30Right ^ 9)) & 0x76)) &
      0xd6,
  )
  adjustments[31] = 0x67
  for (let index = 0; index < adjustments.length; index += 1) addWrapped(output, index, adjustments[index])
  foldAdjustmentTables(output, working, local)
}
