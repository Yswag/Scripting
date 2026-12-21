let baseClientCtor: any = null
let storageCtor: any = null
let intermediateCtor: any = null
let longCtor: any = null
let fileMethods: FileMethods | null = null

export interface FileMethods {
  downloadAsIterable: (client: any, location: any, params?: any) => AsyncIterable<Uint8Array>
  uploadFile: (client: any, params: any) => Promise<{ inputFile: any; size: number; mime: string }>
}

function coreFile(rel: string): string {
  return `${FileManager.appGroupDocumentsDirectory}/.npm-global/node_modules/@mtcute/core/${rel}`
}

export async function loadBaseRuntime(): Promise<void> {
  if (!baseClientCtor) {
    const m = await import(coreFile("highlevel/base.cjs"))
    baseClientCtor = m.BaseTelegramClient
  }
  if (!storageCtor) {
    const m = await import(coreFile("storage/memory/index.cjs"))
    storageCtor = m.MemoryStorage
  }
  if (!intermediateCtor) {
    const m = await import(coreFile("network/transports/intermediate.cjs"))
    intermediateCtor = m.IntermediatePacketCodec
  }
  if (!longCtor) {
    const m = await import(`${FileManager.appGroupDocumentsDirectory}/.npm-global/node_modules/@mtcute/core/node_modules/long/index.js`)
    longCtor = m.default
  }
}

export function getBaseClientCtor(): any {
  return baseClientCtor
}

export function getStorageCtor(): any {
  return storageCtor
}

export function getIntermediateCtor(): any {
  return intermediateCtor
}

export function getLongCtor(): any {
  return longCtor
}

export async function loadFileMethods(): Promise<FileMethods> {
  if (!fileMethods) {
    const download = await import(coreFile("highlevel/methods/files/download-iterable.cjs"))
    const upload = await import(coreFile("highlevel/methods/files/upload-file.cjs"))
    fileMethods = { downloadAsIterable: download.downloadAsIterable, uploadFile: upload.uploadFile }
  }
  return fileMethods
}
