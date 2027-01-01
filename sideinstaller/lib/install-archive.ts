import { fetch } from "scripting"
import { sourceArchiveName } from "./archive-name"
import {
  DEFAULT_BUILD, channelName, displayName as buildDisplayName, fileSha256, getJson, repo as repoOf, repoGone, searchFor,
  type BuildChoice,
} from "./builds"
import type { DownloadedIpa, EngineContext } from "./engine-contracts"
import { StepError } from "./step-error"
import { archivePath } from "./util"

export type ArchiveDownload = (url: string, ctx: EngineContext, fileName?: string) => Promise<DownloadedIpa>

export async function downloadIpa(url: string, ctx: EngineContext, fileName?: string): Promise<DownloadedIpa> {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) throw new StepError("install.noFileManager")

  ctx.say("install.downloading", { url })
  const response: any = await fetch(url, { timeout: 120 })
  if (response.status !== 200) throw new StepError("install.downloadFailed", { status: response.status })

  const bytes = new Uint8Array(await response.arrayBuffer())
  if (bytes.length === 0) throw new StepError("install.downloadedEmpty")

  const path = archivePath(fileName ?? url.split("/").pop() ?? "app.ipa")
  manager.writeAsBytesSync(path, bytes)
  return { path, bytes: bytes.length }
}

export async function acquireArchive(
  ctx: EngineContext,
  download: ArchiveDownload = downloadIpa,
  chosen: (ctx: EngineContext, choice: BuildChoice) => Promise<DownloadedIpa> = fetchChosenBuild,
): Promise<{ ipa: DownloadedIpa, imported: boolean }> {
  const build = ctx.build
  if (build?.source === "import") {
    if (build.ipa === null) throw new StepError("install.importRequired")
    return { ipa: build.ipa, imported: true }
  }
  if (build?.source === "source" && build.target.build === undefined) {
    const { target } = build
    const ipa = await download(target.url, ctx, sourceArchiveName(target))
    if (target.sha256 !== undefined && fileSha256(ipa.path) !== target.sha256) {
      const manager: any = (globalThis as any).FileManager
      if (manager?.existsSync(ipa.path)) manager.removeSync(ipa.path)
      throw new StepError("install.sourceHashMismatch", { name: target.name, version: target.version })
    }
    return { ipa, imported: false }
  }
  const choice: BuildChoice = build?.target.build ?? DEFAULT_BUILD
  const override = (Storage.get<string>("install.ipaURL") ?? "").trim()
  return { ipa: override.length > 0 ? await download(override, ctx) : await chosen(ctx, choice), imported: false }
}

export async function fetchChosenBuild(ctx: EngineContext, choice: BuildChoice): Promise<DownloadedIpa> {
  const search = searchFor(choice.source, choice.channel, choice.version, {
    getJson,
    repoGone,
    log: (key, params) => ctx.say(key, params),
    channelLabel: channel => ctx.t(channelName(channel)),
  })

  let failure: { status: number } | undefined
  for (;;) {
    const candidate = await search.next(failure)
    if (candidate === null) {
      throw new StepError("build.noBuild", {
        name: buildDisplayName(choice.source),
        channel: ctx.t(channelName(choice.channel)),
        repo: repoOf(choice.source),
      })
    }
    try {
      const downloaded = await downloadIpa(candidate.url, ctx)
      if (candidate.sha256 !== undefined) {
        const actual = fileSha256(downloaded.path)
        if (actual !== candidate.sha256) {
          ctx.say("build.mirrorReplaced", {
            asset: candidate.name, url: candidate.url, sha256: candidate.sha256,
          }, "warn")
          throw new StepError("build.mirrorReplaced", {
            asset: candidate.name, url: candidate.url, sha256: candidate.sha256,
          })
        }
      }
      return downloaded
    } catch (error) {
      const status = error instanceof StepError ? Number((error.params as any)?.status) : NaN
      if (status !== 404) throw error
      failure = { status }
    }
  }
}
