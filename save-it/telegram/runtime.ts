const PACKAGES: Record<string, string> = {
  "@mtcute/core": "0.32.9",
  "@mtcute/wasm": "0.32.9",
  "@fuman/net": "0.0.24",
  "@fuman/io": "0.0.24",
  "@fuman/utils": "0.0.24",
}

const REQUIRED_FILES = [
  "@mtcute/core/highlevel/base.cjs",
  "@mtcute/core/storage/memory/index.cjs",
  "@mtcute/core/network/transports/intermediate.cjs",
  "@mtcute/core/node_modules/long/index.js",
  "@mtcute/wasm/mtcute.wasm",
]

const INSTALL_TIMEOUT_SECONDS = 300

function modulesDir(): string {
  return `${FileManager.appGroupDocumentsDirectory}/.npm-global/node_modules`
}

async function installedVersion(name: string): Promise<string | null> {
  try {
    const json = JSON.parse(await FileManager.readAsString(`${modulesDir()}/${name}/package.json`))
    return typeof json?.version === "string" ? json.version : null
  } catch {
    return null
  }
}

export async function isRuntimeInstalled(): Promise<boolean> {
  for (const file of REQUIRED_FILES) {
    if (!FileManager.existsSync(`${modulesDir()}/${file}`)) return false
  }
  for (const [name, version] of Object.entries(PACKAGES)) {
    if ((await installedVersion(name)) !== version) return false
  }
  return true
}

export async function installRuntime(): Promise<void> {
  const cwd = `${FileManager.temporaryDirectory}/npm-install-${Date.now()}`
  await FileManager.createDirectory(cwd, true)
  try {
    const specs = Object.entries(PACKAGES).map(([name, version]) => `${name}@${version}`)
    const res = await Shell.run(`npm install -g ${specs.join(" ")}`, { cwd, timeout: INSTALL_TIMEOUT_SECONDS })
    if (res.exitCode !== 0) throw new Error(`npm install failed: ${String(res.output ?? "").slice(-200)}`)
  } finally {
    try {
      await FileManager.remove(cwd)
    } catch {}
  }
  if (!(await isRuntimeInstalled())) throw new Error("npm install failed: runtime files missing")
}
