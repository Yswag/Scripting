function fm(): any {
  const manager: any = (globalThis as any).FileManager
  if (manager === undefined) throw new Error("this build has no file access")
  return manager
}

export function iconDirectory(): string {
  return `${fm().appGroupDocumentsDirectory}/SideInstaller/Icons`
}

export function iconPathFor(bundleId: string, directory = iconDirectory()): string | null {
  const path = `${directory}/${bundleId}.png`
  try {
    return fm().existsSync(path) === true ? path : null
  } catch {
    return null
  }
}

export function iconFile(bundleId: string): string | null {
  return /^[A-Za-z0-9.\-]+$/.test(bundleId) ? iconPathFor(bundleId) : null
}
