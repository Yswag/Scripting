import type { Bytes } from "../../util"
import { fromHex } from "../../util"
import { byte, cubeByte, rotl8, xorShifts } from "./mix"
import { fileKeyFixedTable } from "./tables"

const fixedTable = fromHex(fileKeyFixedTable)

function reductionInput(bias: Bytes): Bytes {
  const input = new Uint8Array(16)
  input[0] = byte(bias[7] + bias[6] + 0x97)
  input[1] = 0x27
  input[2] = byte((rotl8(byte(bias[12]), 6) ^ 0x61) + 0x87)
  input[3] = byte(bias[5] + bias[8] + 0xa9)
  input[4] = 0xd5
  input[5] = 0x0f
  input[6] = byte((bias[1] ^ 0x70) + 0xb9)
  input[7] = byte((bias[2] ^ 0xda) + 0x47)
  input[8] = byte(bias[11] + 3)
  input[9] = 0x25
  input[10] = byte(-bias[3] + 0x0e)
  input[11] = 0x23
  input[12] = byte(-bias[0] + 0xeb)
  input[13] = byte(bias[4] + (bias[10] ^ 0x34) + 0x0b)
  input[14] = 0x93
  input[15] = byte((bias[9] ^ 0x24) + 0xcd)
  return input
}

export interface FileKeyNonlinearState {
  state: Bytes
  tables: Bytes
  input: Bytes
}

export function mutateFileKeyState(initial: Bytes, tables: Bytes): FileKeyNonlinearState {
  const state = initial.slice()
  const nextTables = tables.slice()
  const input = new Uint8Array(16)

  const state94Lookup = nextTables[initial[40] & 0x3f]
  const state94Mask = nextTables[64 + (initial[52] & 0x3f)]
  const selectedBits = byte(((state94Lookup ^ 0x73) & 0x75) | ((tables[33] ^ 0x73) & 0x8a))
  state[94] = byte(
    initial[94] -
      (((selectedBits ^ 0x73) & (((tables[36] ^ 0x73) & 0x20) | (state94Mask & tables[36]))) |
        (((selectedBits ^ 0xf3) | ((tables[36] ^ 0x73) & 0x20) | (state94Mask & tables[36])) & 0x2b)),
  )
  state[64] = byte(initial[64] ^ (fixedTable[initial[85] & 0x3f] & 0x0a) ^ 0x22)
  const bias2Lookup = nextTables[initial[157] & 0x3f]
  const bias6Lookup = nextTables[initial[104] & 0x3f]
  nextTables[8] = byte(0xfc)
  state[175] = byte(initial[175] - initial[52])
  const bias1Lookup = nextTables[64 + (initial[44] & 0x3f)]
  state[100] = byte(initial[100] - 3)
  nextTables[67] = byte(nextTables[initial[17] & 0x3f] + tables[67])
  state[101] = byte(
    initial[101] -
      Math.floor(
        byte(
          (((tables[96] ^ 0x73) & 0x8c) | ((fixedTable[initial[57] & 0x3f] ^ 0x73) & 0x73)) ^ 0x30,
        ) / 3,
      ),
  )
  const state249Lookup = fixedTable[initial[217] & 0x3f]
  state[249] = byte(
    initial[249] -
      ((initial[7] >>> 1) |
        ((state249Lookup & 0x36) ^ 6) |
        (tables[79] & ((state249Lookup ^ 0x73) | 0x36))),
  )
  state[30] = byte(initial[30] ^ 0x58)
  state[215] = cubeByte(byte((nextTables[initial[241] & 0x3f] & 0xc8) | (tables[64] & 0x37)))
  const cubedBits = cubeByte(byte((initial[21] & initial[109]) | ((initial[21] | initial[109]) & 0x73)))
  nextTables[127] = byte(nextTables[-cubedBits & 0x3f])
  const table62Lookup = nextTables[initial[13] & 0x3f]
  nextTables[62] = byte(
    xorShifts(
      table62Lookup & 0x2c,
      byte(cubeByte(initial[146])) & 7,
      -byte(cubeByte(initial[146])) & 7,
    ),
  )
  const table11Shift = nextTables[64 + (initial[220] & 0x3f)]
  const majorityBits = byte(
    (tables[74] & initial[131]) | (tables[81] & (tables[74] | initial[131])),
  )
  nextTables[11] = byte(
    tables[11] + xorShifts(majorityBits, -table11Shift & 7, table11Shift & 7),
  )
  const state67Shift = nextTables[64 + (initial[27] & 0x3f)]
  state[67] = byte(
    initial[67] -
      xorShifts(
        initial[10] >>> 1,
        -(state67Shift * state67Shift) & 7,
        byte(state67Shift * state67Shift) & 7,
      ),
  )
  state[195] = byte(initial[195] + ((fixedTable[initial[136] & 0x3f] & 0xac) ^ 0x16))
  const bias4Lookup = nextTables[initial[182] & 0x3f]
  const table104Left = nextTables[initial[196] & 0x3f]
  const table104Right = nextTables[64 + (initial[21] & 0x3f)]
  nextTables[104] = byte(
    tables[104] +
      nextTables[64 + (initial[127] & 0x3f)] -
      ((table104Right & table104Left) | (((table104Right ^ 0x32) | (table104Left ^ 0x32)) & 0x49)),
  )
  nextTables[50] = byte(
    ((((initial[140] + 0x40) & ((nextTables[64 + (initial[65] & 0x3f)] & 2) ^ 0x24)) ^ 0x22) +
      0x51) ^
      0x73,
  )
  state[151] = byte(0)
  nextTables[2] = Math.floor(byte((initial[134] & 0x89) | 0x74) / 5)
  nextTables[11] = byte(
    nextTables[11] +
      ((((nextTables[initial[39] & 0x3f] ^ 0x40) + 0x32) & 0x32) |
        (byte((tables[20] * 0xab) >>> 9) & 0x4d)),
  )
  state[237] = byte(initial[237] + (fixedTable[initial[201] & 0x3f] ^ 0xb8))
  const table16Lookup = nextTables[(bias4Lookup + 0x4d) & 0x3f]
  const bias0Lookup = nextTables[64 + (initial[120] & 0x3f)]
  nextTables[16] = byte(
    tables[16] +
      (((initial[208] + 0x2b) & (nextTables[8] ^ 0xff)) |
        (nextTables[8] & (table16Lookup >>> 1))),
  )
  const table75Lookup = nextTables[64 + (initial[162] & 0x3f)]
  nextTables[75] = byte(
    tables[75] ^
      (byte((table75Lookup & 0x7e) | ((tables[4] ^ 1) & ((table75Lookup ^ 0x73) | 0x7e))) >>> 1),
  )
  nextTables[37] = byte((nextTables[initial[65] & 0x3f] + 0x31) ^ tables[37] ^ 0x12)
  nextTables[117] = byte(-initial[103] + tables[117])
  state[227] = byte(initial[227] + 0xfe * nextTables[64 + (initial[173] & 0x3f)])
  const scaledLookup = byte((((fixedTable[initial[56] & 0x3f] ^ 0xa1) * 0xab) & 0xfe00) >>> 9)
  nextTables[64] = byte(nextTables[64 + (scaledLookup & 0x3f)] ^ tables[64])
  nextTables[31] = byte(tables[31] - initial[26] * initial[26])
  const table39Lookup = nextTables[initial[136] & 0x3f]
  const table39Bits = byte(
    (table39Lookup & tables[66]) | (tables[59] & (table39Lookup | tables[66])),
  )
  nextTables[39] = byte(
    ((tables[55] >>> 1) & table39Bits) |
      (((byte(tables[55] ^ 0x73) >>> 1) & 0x3d) ^ 0x39) |
      (table39Bits & 0xbd),
  )
  const shiftedBits = byte((initial[92] & (tables[103] ^ 0xff)) | (tables[103] & 0x8a))
  const fifth = Math.floor(initial[155] / 5)
  nextTables[76] = byte(tables[76] - xorShifts(shiftedBits, fifth & 7, -fifth & 7))
  nextTables[26] = byte(tables[26] ^ 0xfd)
  nextTables[24] = byte(tables[24] + 0xd3 * tables[47] * tables[47])
  const bias11Lookup = nextTables[initial[116] & 0x3f]
  state[96] = byte(0xfe * nextTables[64 + (initial[85] & 0x3f)] - 1)
  const state39Bits = byte((initial[39] >>> 1) & 0x33)
  nextTables[54] = byte(
    tables[54] ^
      (nextTables[(state39Bits + 0x26) & 0x3f] & (fixedTable[initial[33] & 0x3f] ^ 0x47)),
  )
  const table52Left = nextTables[64 + (initial[239] & 0x3f)]
  const bias9Lookup = nextTables[64 + (initial[105] & 0x3f)]
  const table122Bits = byte(
    (tables[20] & (tables[35] ^ 0x7f)) | ((initial[221] + 0x80) & tables[35]),
  )
  nextTables[122] = byte(
    (((initial[142] & 0x80) | (table122Bits & 0x7f)) - ((table122Bits * 2) & 0xe6) + 0x73) ^ 0x73,
  )
  state[44] = byte(
    initial[44] ^ (Math.floor(nextTables[initial[171] & 0x3f] / 5) + initial[24]),
  )
  nextTables[104] = byte(
    (((initial[137] >>> 1) & 0x5f) | ((tables[10] ^ 0x73) & 0x20)) ^ nextTables[104] ^ 0x20,
  )
  nextTables[25] = byte(tables[25] ^ (byte((state[67] & 0x4f) ^ 0x20) * 3))
  nextTables[51] = byte(0xb5)
  nextTables[100] = byte(tables[100] ^ 0xbd)
  state[188] = byte(
    ((((nextTables[initial[37] & 0x3f] ^ 0x73) & 0x5e) | ((tables[81] ^ 0x73) & 0xa1)) ^ 0x7d) +
      initial[188],
  )
  const table38Lookup = fixedTable[initial[193] & 0x3f]
  nextTables[38] = byte(
    tables[38] -
      (((table38Lookup ^ 0x47) & initial[61]) |
        (tables[84] & ((table38Lookup ^ 0x47) | initial[61]))),
  )
  const table52Right = nextTables[initial[159] & 0x3f]
  nextTables[52] = byte(
    (((((table52Left | initial[148]) & 6) ^ 6) & (table52Right ^ 0x71)) |
      ((table52Left | initial[148]) & 2) |
      ((table52Right ^ 0x73) & 0x11)) ^
      tables[52] ^
      0x31,
  )
  const state39Bias = byte(state39Bits + 0x66)
  const table28Bits = byte(
    (tables[97] & initial[116]) | (tables[30] & (tables[97] | initial[116])),
  )
  const shiftedBias = byte(state39Bias >>> 1)
  nextTables[28] = byte(
    (shiftedBias & table28Bits) | (nextTables[2] & (table28Bits | shiftedBias)),
  )
  const table35Lookup = nextTables[64 + (initial[41] & 0x3f)]
  const bias12Lookup = nextTables[64 + (state[188] & 0x3f)]
  const table35Bits = byte(
    (table35Lookup & initial[247]) | (tables[96] & (table35Lookup | initial[247])),
  )
  const shiftedTable = byte(xorShifts(tables[111], initial[4] & 7, -initial[4] & 7))
  nextTables[35] = byte(
    tables[35] +
      ((table35Bits & shiftedTable) |
        (nextTables[62] & shiftedTable) |
        (table35Bits & nextTables[62])),
  )
  const squareInput = byte((tables[53] & (tables[123] ^ 0xff)) | (tables[123] & 0x23))
  nextTables[20] = byte(squareInput * squareInput)
  nextTables[42] = byte(tables[42] + tables[3] - ((tables[125] & 0x25) ^ 0x0a))

  const biasBits = byte(
    (bias0Lookup & tables[81]) | (tables[73] & (bias0Lookup | tables[81])),
  )
  const shiftedConstant = xorShifts(0x37, tables[3] & 7, -tables[3] & 7)
  const biases = new Uint8Array(13)
  biases[0] = byte(
    (biasBits & tables[117]) | (((biasBits ^ 0x30) | (tables[117] ^ 0x30)) & 0x4f),
  )
  biases[1] = byte(Math.floor(bias1Lookup / 5))
  biases[2] = byte(((initial[125] & 0xc9) | 2) ^ ((bias2Lookup ^ 0xff) - 2))
  biases[3] = byte(cubedBits + 0x80)
  biases[4] = byte(bias4Lookup + 0x1a)
  biases[5] = byte(scaledLookup + 0x6f)
  biases[6] = byte(
    (((tables[68] & 0x9f) ^ 0x3e) & (bias6Lookup * bias6Lookup)) ^ 0x4b,
  )
  biases[7] = byte((shiftedConstant & 0x2d) | ((shiftedConstant | 0x2d) & tables[82]))
  biases[8] = state39Bias
  biases[9] = byte(
    ((bias9Lookup ^ 0x73) & 0x20) | (((table52Left | initial[148]) ^ 0x14) & 0xc6),
  )
  biases[10] = byte(fixedTable[initial[239] & 0x3f] ^ 0x73)
  biases[11] = byte(byte((initial[69] & 0x55) ^ 0x22) * (bias11Lookup ^ 0xff))
  biases[12] = byte(bias12Lookup ^ 0x73)
  input.set(reductionInput(biases))

  return { state, tables: nextTables, input }
}
