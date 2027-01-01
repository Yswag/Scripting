// What an IPA's own signature says, read out of the archive without unpacking it.
//
// A signature being there means little: a decrypted App Store build still carries the one it broke.
// So this reads the facts that tell the cases apart — whether the executable is still encrypted, and
// whether the certificate that signed it is one its embedded profile lists.
import { parseProvisioningProfile, type ProvisioningProfile } from "../profiles"
import {
  asDict, fromBase64, manifestFromPlists, parsePlist, pythonHeld, pythonHosted, runPython,
  type Bytes, type IpaManifest, type PythonRunner,
} from "../util"

export interface IpaSignature {
  manifest: IpaManifest
  /** The executable is still under FairPlay: signing it again leaves an app that cannot launch. */
  encrypted: boolean
  /** The signature's own `application-identifier`, team prefix included. */
  applicationIdentifier: string | null
  profile: ProvisioningProfile | null
  /** Every signed slice carries a certificate the embedded profile lists. */
  signedByProfile: boolean
  /** The App Store's licence for the executable, and the metadata that goes with it. */
  sinf: Bytes | null
  metadata: Bytes | null
}

const MARK = "@signature "

export function ipaSignatureScript(ipaPath: string, encryptionOnly: boolean): string {
  return `
import base64, json, plistlib, re, struct, zipfile

ENCRYPTION_ONLY = ${encryptionOnly ? "True" : "False"}
SIGNATURE_LIMIT = 64 * 1024 * 1024

def read_at(source, offset, size):
    source.seek(offset)
    return source.read(size)

def slice_offsets(source):
    head = read_at(source, 0, 8)
    magic, count = struct.unpack(">II", head)
    if magic not in (0xCAFEBABE, 0xCAFEBABF):
        return [0]
    width, layout = (20, ">IIIII") if magic == 0xCAFEBABE else (32, ">IIQQII")
    table = read_at(source, 8, width * count)
    return sorted(struct.unpack_from(layout, table, index * width)[2] for index in range(count))

def commands_of(source, base):
    head = read_at(source, base, 28)
    magic, _, _, _, count, size = struct.unpack_from("<IIIIII", head)
    if magic not in (0xFEEDFACE, 0xFEEDFACF):
        raise ValueError("not a Mach-O executable")
    table = read_at(source, base + (32 if magic == 0xFEEDFACF else 28), size)
    at = 0
    for _ in range(count):
        command, length = struct.unpack_from("<II", table, at)
        if length < 8:
            raise ValueError("bad load command")
        yield command, table[at:at + length]
        at += length

def certificates_of(profile):
    start = profile.find(b"<?xml")
    end = profile.find(b"</plist>", start)
    if start < 0 or end < 0:
        return []
    return plistlib.loads(profile[start:end + 8]).get("DeveloperCertificates", [])

result = {}
try:
    with zipfile.ZipFile(${JSON.stringify(ipaPath)}) as archive:
        names = set(archive.namelist())
        def find(name):
            for candidate in (name, name.encode("utf-8").decode("cp437")):
                if candidate in names:
                    return candidate
            return None
        def content(name):
            found = find(name)
            return None if found is None else archive.read(found)
        info_name = next(name for name in archive.namelist() if re.match(r"^Payload/[^/]+\\.app/Info\\.plist$", name))
        root = info_name[:-len("Info.plist")]
        info = archive.read(info_name)
        executable = plistlib.loads(info)["CFBundleExecutable"]
        path = root + executable
        if path not in names:
            path = root + executable.encode("utf-8").decode("cp437")
        profile = None if ENCRYPTION_ONLY else content(root + "embedded.mobileprovision")
        certificates = [] if profile is None else certificates_of(profile)
        encrypted = False
        signatures = 0
        listed = 0
        application = None
        with archive.open(path) as source:
            for base in slice_offsets(source):
                location = None
                for command, body in commands_of(source, base):
                    if command in (0x21, 0x2C) and struct.unpack_from("<I", body, 16)[0] != 0:
                        encrypted = True
                    elif command == 0x1D:
                        location = struct.unpack_from("<II", body, 8)
                if ENCRYPTION_ONLY or location is None or location[1] > SIGNATURE_LIMIT:
                    if location is not None:
                        signatures += 1
                    continue
                signature = read_at(source, base + location[0], location[1])
                signatures += 1
                if any(certificate in signature for certificate in certificates):
                    listed += 1
                named = re.search(rb"<key>application-identifier</key>\\s*<string>([^<]+)</string>", signature)
                if application is None and named is not None:
                    application = named.group(1).decode("utf-8")
        encode = lambda data: None if data is None else base64.b64encode(data).decode()
        result = {"info": encode(info), "encrypted": encrypted}
        if not ENCRYPTION_ONLY:
            result.update({
                "application": application,
                "profile": encode(profile),
                "signedByProfile": signatures > 0 and listed == signatures,
                "sinf": encode(content(root + "SC_Info/" + executable + ".sinf")) if encrypted else None,
                "metadata": encode(content("iTunesMetadata.plist")) if encrypted else None,
            })
except Exception as problem:
    result = {"error": str(problem)}
print(${JSON.stringify(MARK)} + json.dumps(result))
`
}

function bytesFrom(value: unknown): Bytes | null {
  return typeof value === "string" ? fromBase64(value) : null
}

function profileFrom(raw: Bytes | null): ProvisioningProfile | null {
  if (raw === null) return null
  try {
    return parseProvisioningProfile(raw)
  } catch {
    return null
  }
}

export function parseIpaSignatureOutput(output: string): IpaSignature | null {
  const line = output.split("\n").reverse().find(candidate => candidate.startsWith(MARK))
  if (line === undefined) return null
  try {
    const parsed = JSON.parse(line.slice(MARK.length))
    const info = bytesFrom(parsed?.info)
    if (info === null) return null
    return {
      manifest: manifestFromPlists(asDict(parsePlist(info)), null),
      encrypted: parsed.encrypted === true,
      applicationIdentifier: typeof parsed.application === "string" ? parsed.application : null,
      profile: profileFrom(bytesFrom(parsed.profile)),
      signedByProfile: parsed.signedByProfile === true,
      sinf: bytesFrom(parsed.sinf),
      metadata: bytesFrom(parsed.metadata),
    }
  } catch {
    return null
  }
}

function availableRunner(): PythonRunner | null {
  if (pythonHosted()) return runPython
  return !pythonHeld() && typeof (globalThis as any).Python?.run === "function" ? runPython : null
}

async function inspect(ipaPath: string, encryptionOnly: boolean, run: PythonRunner | null): Promise<IpaSignature | null> {
  if (run === null) return null
  try {
    const result = await run(ipaSignatureScript(ipaPath, encryptionOnly))
    return result.exitCode === 0 ? parseIpaSignatureOutput(result.output) : null
  } catch {
    return null
  }
}

/** Null when the archive could not be read this way; the caller then signs it as it always has. */
export function inspectIpaSignature(ipaPath: string, run: PythonRunner | null = availableRunner()): Promise<IpaSignature | null> {
  return inspect(ipaPath, false, run)
}

/** Only the encryption flag, which needs the start of the executable and not all of it. */
export async function isEncryptedIpa(ipaPath: string, run: PythonRunner | null = availableRunner()): Promise<boolean> {
  return (await inspect(ipaPath, true, run))?.encrypted === true
}
