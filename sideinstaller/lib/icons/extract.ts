import { pythonHeld, pythonHosted, runPython } from "../util"
import { iconDirectory, iconPathFor } from "./store"

export interface ExtractedIcon {
  bundleId: string
  path: string | null
}

export type RunPython = (script: string) => Promise<{ exitCode: number, output: string }>

const MARK = "@icon "

export function iconScript(ipaPath: string, directory: string): string {
  return [
    "import json, os, plistlib, re, shutil, zipfile",
    "APP_INFO = re.compile(r\"^Payload/[^/]+\\.app/Info\\.plist$\")",
    "def strings(value):",
    "    if isinstance(value, str):",
    "        return [value]",
    "    if isinstance(value, list):",
    "        return [item for item in value if isinstance(item, str)]",
    "    return []",
    "def icon_bases(info):",
    "    bases = [\"AppIcon\"]",
    "    for key in (\"CFBundleIcons\", \"CFBundleIcons~ipad\"):",
    "        icons = info.get(key)",
    "        primary = icons.get(\"CFBundlePrimaryIcon\") if isinstance(icons, dict) else None",
    "        if isinstance(primary, dict):",
    "            bases += strings(primary.get(\"CFBundleIconFiles\")) + strings(primary.get(\"CFBundleIconName\"))",
    "        else:",
    "            bases += strings(primary)",
    "    bases += strings(info.get(\"CFBundleIconFiles\")) + strings(info.get(\"CFBundleIconFile\"))",
    "    return [re.sub(r\"\\.png$\", \"\", base, flags=re.I).lower() for base in bases]",
    "def icon_score(name):",
    "    scale = re.search(r\"@(\\d)x\", name)",
    "    size = re.search(r\"(\\d+(?:\\.\\d+)?)x\\1\", name)",
    "    return (int(scale.group(1)) if scale else 1) * (float(size.group(1)) if size else 60)",
    "def icon_entry(names, prefix, info):",
    "    bases = icon_bases(info)",
    "    found = [",
    "        name[len(prefix):] for name in names",
    "        if name.startswith(prefix) and name.lower().endswith(\".png\") and \"/\" not in name[len(prefix):]",
    "        and any(name[len(prefix):].lower().startswith(base) for base in bases)",
    "    ]",
    "    if not found:",
    "        return None",
    "    found.sort(key=icon_score, reverse=True)",
    "    return prefix + found[0]",
    "result = {}",
    "try:",
    `    with zipfile.ZipFile(${JSON.stringify(ipaPath)}) as archive:`,
    "        names = archive.namelist()",
    "        prefix = next(name[:-len(\"Info.plist\")] for name in names if APP_INFO.match(name))",
    "        info = plistlib.loads(archive.read(prefix + \"Info.plist\"))",
    "        bundle = info.get(\"CFBundleIdentifier\")",
    "        if isinstance(bundle, str) and re.match(r\"^[A-Za-z0-9.\\-]+$\", bundle):",
    "            result[\"bundleId\"] = bundle",
    "            entry = icon_entry(names, prefix, info)",
    "            member = archive.getinfo(entry) if entry else None",
    "            if member is not None and member.compress_type != 99:",
    `                os.makedirs(${JSON.stringify(directory)}, exist_ok=True)`,
    `                target = os.path.join(${JSON.stringify(directory)}, bundle + ".png")`,
    "                with archive.open(member) as source, open(target, \"wb\") as out:",
    "                    shutil.copyfileobj(source, out)",
    "                result[\"path\"] = target",
    "except Exception as problem:",
    "    result[\"error\"] = str(problem)",
    `print(${JSON.stringify(MARK)} + json.dumps(result))`,
  ].join("\n")
}

export function parseIconOutput(output: string): ExtractedIcon | null {
  const line = output.split("\n").reverse().find(candidate => candidate.startsWith(MARK))
  if (line === undefined) return null
  try {
    const parsed = JSON.parse(line.slice(MARK.length))
    if (typeof parsed?.bundleId !== "string") return null
    return { bundleId: parsed.bundleId, path: typeof parsed.path === "string" ? parsed.path : null }
  } catch {
    return null
  }
}

function defaultRunner(): RunPython | null {
  if (pythonHosted()) return script => runPython(script)
  const python: any = (globalThis as any).Python
  return typeof python?.run === "function" ? script => runPython(script) : null
}

export async function extractIpaIcon(ipaPath: string, run: RunPython | null = defaultRunner(), directory = iconDirectory()): Promise<ExtractedIcon | null> {
  if (run === null || (pythonHeld() && !pythonHosted())) return null
  try {
    const result = await run(iconScript(ipaPath, directory))
    if (result.exitCode !== 0) return null
    const parsed = parseIconOutput(result.output)
    if (parsed === null) return null
    return { bundleId: parsed.bundleId, path: parsed.path ?? iconPathFor(parsed.bundleId, directory) }
  } catch {
    return null
  }
}
