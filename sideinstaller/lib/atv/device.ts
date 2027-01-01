import { deviceAppFrom, splitApplicationIdentifier, type DeviceApp, type DeviceProfile } from "../apps"
import { InstallationProxy, MisagentClient, SERVICES, uninstallBundle } from "../rsd"
import { parseProvisioningProfile } from "../sign"
import type { Bytes } from "../util"
import type { TvSession } from "./session"

export interface TvDeviceFacts {
  apps: DeviceApp[]
  profiles: DeviceProfile[]
}

export interface TvProfileStore {
  install(profile: Bytes): Promise<void>
  copyAll(): Promise<Bytes[]>
  remove(profileId: string): Promise<void>
  close(): Promise<void>
}

async function withTvInstaller<T>(session: TvSession, body: (proxy: InstallationProxy) => Promise<T>): Promise<T> {
  const stream = await session.open(SERVICES.installationProxy)
  const proxy = await InstallationProxy.connect(stream, "Signet")
  try {
    return await body(proxy)
  } finally {
    await proxy.disconnect()
  }
}

export async function uninstallFromTv(session: TvSession, bundleId: string): Promise<boolean> {
  return uninstallBundle(body => withTvInstaller(session, body), bundleId)
}

export async function readTvApps(session: TvSession, bundleIds: string[] = []): Promise<DeviceApp[]> {
  const stream = await session.open(SERVICES.installationProxy)
  const proxy = await InstallationProxy.connect(stream, "installer")
  try {
    const apps = Object.entries(await proxy.lookupNamed(bundleIds)).map(([identifier, info]) => deviceAppFrom(identifier, info))
    if (apps.length === 0) throw new Error("Apple TV reported no apps")
    return apps
  } finally {
    await proxy.disconnect()
  }
}

export async function readTvProfiles(session: TvSession): Promise<DeviceProfile[]> {
  const store = await openTvProfileStore(session)
  try {
    const raw = await store.copyAll()
    const profiles: DeviceProfile[] = []
    for (const bytes of raw) {
      try {
        const profile = parseProvisioningProfile(bytes)
        const split = splitApplicationIdentifier(profile.applicationIdentifier ?? "")
        if (split !== null) profiles.push({ applicationIdentifier: split.applicationIdentifier, expirationDate: profile.expirationDate })
      } catch {
      }
    }
    return profiles
  } finally {
    await store.close()
  }
}

export async function readTvFacts(session: TvSession): Promise<TvDeviceFacts> {
  return { apps: await readTvApps(session), profiles: await readTvProfiles(session) }
}

export async function openTvProfileStore(session: TvSession): Promise<TvProfileStore> {
  const client = await MisagentClient.connect(await session.open(SERVICES.misagent), "misagent")
  return {
    install: bytes => client.install(bytes),
    copyAll: () => client.copyAll(),
    remove: profileId => client.remove(profileId),
    close: () => client.disconnect(),
  }
}
