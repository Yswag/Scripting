export function entitlementDifferences(
  granted: Record<string, unknown>,
  claimed: Record<string, unknown>,
): string[] {
  const lines: string[] = []
  for (const key of Object.keys(claimed).sort()) {
    if (!(key in granted)) lines.push(`${key}: claimed but not granted`)
    else if (showEntitlement(granted[key]) !== showEntitlement(claimed[key])) {
      lines.push(`${key}: granted ${showEntitlement(granted[key])} but claimed ${showEntitlement(claimed[key])}`)
    }
  }
  for (const key of Object.keys(granted).sort()) {
    if (!(key in claimed)) lines.push(`${key}: granted and not claimed`)
  }
  return lines
}

export function showEntitlement(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(entry => showEntitlement(entry)).join(", ")}]`
  return typeof value === "string" ? value : JSON.stringify(value) ?? String(value)
}
