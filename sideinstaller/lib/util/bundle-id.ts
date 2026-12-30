const BUNDLE_IDENTIFIER = /^[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/

export function isValidBundleIdentifier(value: string): boolean {
  return BUNDLE_IDENTIFIER.test(value)
}
