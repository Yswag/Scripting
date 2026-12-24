import { fileSize, patchFile, RandomAccessFile, type Bytes, type FileDigests } from "../util"
import { applySignaturePlan, signatureHeadLength, writeSignature, type SignaturePlan, type SignatureRegion } from "./attach"
import { loadCommandsEnd, MachO, MACHO_PREFIX_BYTES } from "./macho"
import { finishDigest, hashPages, type UnfinishedDigest } from "./page-hash"
import { codeSlotsFor, type CodeSlots } from "./writer"

export interface ThinImage {
  readonly macho: MachO
  codeSlots(plan: SignaturePlan): Promise<CodeSlots>
}

export class MemoryImage implements ThinImage {
  readonly macho: MachO
  private region: SignatureRegion | null = null

  constructor(private readonly file: Bytes) {
    this.macho = MachO.parse(file)
  }

  async codeSlots(plan: SignaturePlan): Promise<CodeSlots> {
    this.region = applySignaturePlan(this.file, plan)
    return codeSlotsFor(this.region.file, plan.codeLimit)
  }

  signed(signature: Bytes): Bytes {
    if (this.region === null) throw new Error("sign: the pages were never hashed")
    return writeSignature(this.region.file, signature, this.region)
  }
}

export class FileImage implements ThinImage {
  readonly macho: MachO
  private hashed: { plan: SignaturePlan, prefix: UnfinishedDigest } | null = null

  constructor(private readonly path: string) {
    const length = fileSize(path)
    const file = new RandomAccessFile(path)
    try {
      const commandsEnd = loadCommandsEnd(file.read(0, Math.min(MACHO_PREFIX_BYTES, length)))
      this.macho = MachO.parseThin(file.read(0, signatureHeadLength(commandsEnd, length)), 0, length)
    } finally {
      file.close()
    }
  }

  async codeSlots(plan: SignaturePlan): Promise<CodeSlots> {
    const { slots, prefix } = await hashPages(this.path, plan)
    this.hashed = { plan, prefix }
    return slots
  }

  async write(plan: SignaturePlan, signature: Bytes): Promise<FileDigests> {
    if (this.hashed?.plan !== plan) throw new Error("sign: the pages were never hashed")
    const tail = new Uint8Array(plan.zeroTo - plan.zeroFrom)
    tail.set(signature, plan.codeLimit - plan.zeroFrom)
    await patchFile(this.path, [{ offset: 0, bytes: plan.head }, { offset: plan.zeroFrom, bytes: tail }], plan.length)
    return finishDigest(this.path, this.hashed.prefix)
  }
}
