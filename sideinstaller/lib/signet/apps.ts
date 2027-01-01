import {
  BUILD_PROFILES, RELEASE_CHANNELS, buildCatalog, displayName, downloadURL, repo, versionHasRemark, versionTitle,
  type BuildChoice, type GHRelease, type InstallSource, type ReleaseChannel, type ReleaseVersion,
} from "../builds"
import type { SourceApp, SourceVersion } from "../sources"

export function signetApp(source: InstallSource, releases: GHRelease[], latestLabel: string): SourceApp {
  const { bundleIdentifier, icon, tint } = BUILD_PROFILES[source]
  const listed = listedVersions(source, releases)
  return {
    id: `signet|${source}`,
    bundleIdentifier,
    name: displayName(source),
    developer: repo(source).split("/")[0],
    iconURL: icon,
    tint,
    beta: false,
    screenshots: [],
    versions: listed.length > 0 ? listed : unlistedVersions(source, latestLabel),
  }
}

function listedVersions(source: InstallSource, releases: GHRelease[]): SourceVersion[] {
  const { latest, others } = buildCatalog(source, releases, 0)
  const seen = new Set<string>()
  const versions: SourceVersion[] = []
  const add = (version: ReleaseVersion | undefined, build: BuildChoice): void => {
    if (version === undefined || seen.has(version.tag)) return
    seen.add(version.tag)
    versions.push(sourceVersion(version, build))
  }
  for (const channel of RELEASE_CHANNELS) add(latest[channel], { source, channel })
  const older = RELEASE_CHANNELS
    .flatMap(channel => others[channel].map(version => ({ channel, version })))
    .sort((a, b) => timeOf(b.version) - timeOf(a.version))
  for (const { channel, version } of older) add(version, { source, channel, version })
  return versions
}

function unlistedVersions(source: InstallSource, latestLabel: string): SourceVersion[] {
  const label: Record<ReleaseChannel, string> = { stable: latestLabel, nightly: "nightly" }
  return RELEASE_CHANNELS.map(channel => ({
    version: label[channel],
    downloadURL: downloadURL(source, channel),
    build: { source, channel },
  }))
}

function sourceVersion(version: ReleaseVersion, build: BuildChoice): SourceVersion {
  const entry: SourceVersion = { version: versionTitle(version), downloadURL: version.assetURL, build }
  if (version.date !== undefined) entry.date = version.date
  if (version.size !== undefined) entry.size = version.size
  if (versionHasRemark(version)) entry.notes = version.name
  return entry
}

function timeOf(version: ReleaseVersion): number {
  const time = Date.parse(version.date ?? "")
  return Number.isNaN(time) ? 0 : time
}
