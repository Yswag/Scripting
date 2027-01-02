// The Apps page's model: the records this app keeps of what it installed, and the countdown on the
// profile each one is running under. Pure — no device, no UI.
export {
  expiryOf, forgetInstalled, installedRecords, loadRefreshScope, recordAfterRefresh, recordOfInstall, rememberInstalled,
  saveInstalledRecords, saveRefreshScope, updateCertificateStatus, updateDeviceStates, updateInstalledDates,
  updateRefreshFailure,
  type CertificateStatus, type DeviceState, type InstallFacts, type InstalledRecord, type RefreshScope,
} from "./record"
export {
  certificateBlocksRefresh, certificateStatusOf, listsCertificate, statusOfRecord,
  type CertificateReading, type ListedCertificate,
} from "./certificates"
export {
  conflictingSignature, deviceAppFrom, deviceStateOf, isSignedElsewhere, missingRecords, refreshableOnDevice, refusesDebugger,
  splitApplicationIdentifier,
  type DeviceApp, type DeviceFacts, type DeviceProfile,
} from "./reconcile"
export { APP_GROUPS_ENTITLEMENT, appGroupsOf, lackingEntitlements, supersededProfiles } from "./profiles"
export {
  countNeedingRefresh, daysLeft, daysUntil, isExpired, urgencyOf,
  type ExpiryUrgency,
} from "./expiry"
