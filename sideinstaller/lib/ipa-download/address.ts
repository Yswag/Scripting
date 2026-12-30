export function parseArchiveAddress(input: string): string | null {
  const text: string = input.trim()
  if (text.length === 0) return null
  const absolute: string = /^[a-z][a-z0-9+.-]*:/i.test(text) && !/^[^/:]+:\d+(\/|$)/.test(text) ? text : `https://${text}`
  const address: string = absolute.split("#")[0]
  if (!/^https?:\/\/[^\s/@?]+([/?]\S*)?$/i.test(address)) return null
  return address.replace(/[^\x00-\x7F]+/g, part => encodeURIComponent(part))
}

export function addressHost(address: string): string {
  return address.replace(/^https?:\/\//i, "").split(/[/?]/)[0]
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

function dispositionName(headers: Record<string, string>): string | null {
  const key: string | undefined = Object.keys(headers).find(name => name.toLowerCase() === "content-disposition")
  if (key === undefined) return null
  const value: string = headers[key]
  const extended: RegExpMatchArray | null = value.match(/filename\*\s*=\s*[^']*'[^']*'([^;]+)/i)
  if (extended !== null) return decoded(extended[1].trim())
  const plain: RegExpMatchArray | null = value.match(/filename\s*=\s*(?:"([^"]*)"|([^;]+))/i)
  return plain === null ? null : (plain[1] ?? plain[2]).trim()
}

function lastSegment(address: string): string {
  const path: string = address.replace(/^https?:\/\/[^/?]*/i, "").split("?")[0]
  return decoded(path.split("/").pop() ?? "")
}

export function archiveNameOf(address: string, responseAddress: string | undefined, headers: Record<string, string>): string {
  const candidates: string[] = [dispositionName(headers) ?? "", lastSegment(responseAddress ?? ""), lastSegment(address)]
    .map(name => name.split(/[/\\]/).pop() ?? "")
  const named: string | undefined = candidates.find(name => /.\.ipa$/i.test(name))
  if (named !== undefined) return named
  return `${lastSegment(address) || addressHost(address)}.ipa`
}
