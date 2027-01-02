// RSD services: connect to the device control plane (check-in), transfer files (AFC), and
// install apps (installation_proxy). Internal framing (length-prefixed plist) is hidden.

// Stream layer
export { PlistStream, rsdCheckin, SERVICES, TunnelStream, type ByteStream, type TunnelConnection } from "./stream"

// Reaching the device: the tunnel and the service table on it
export {
  nativeTunnelAvailable, openDeviceLink, type DeviceLink, type DeviceTransport, type RsdTunnel,
} from "./device"
export { REMOTED_PORT, probeTcp, type TcpProbe } from "../link-probe"
export { RsdClient, requireService, toPlain, type RsdHandshake, type RsdService } from "./rsd"

// RemoteXPC on a service port (CoreDevice services)
export { RemoteXpcSession } from "./remote-xpc"

// AFC — file transfer
export { AfcClient, AFC_ERROR, AFC_MODE, parseFileInfo } from "./afc"

// misagent — the device's provisioning profiles, which a refresh replaces
export { MisagentClient } from "./misagent"

// house_arrest — another app's container, as an AFC volume
export { HouseArrestClient, withAppContainer, type ContainerScope, type ServiceOpener } from "./housearrest"
export { listContainer, readFromDocuments, replaceDocument } from "./container"

// Seeding another app with the pairing file
export {
  LOCKDOWN_FILE_NAME,
  PAIRING_TARGETS,
  REMOTE_FILE_NAME,
  documentsPrefix,
  pairingTargetFor,
  preferencesPath,
  seedPairingFile,
  splitPairingRecords, handoffRecord,
  type PairingTarget,
  type SeedOutcome,
  type SideStoreHome,
  type SplitOutcome,
  type SplitRecords,
} from "./pairing"

// Deploy & install
export { afcUploader, openBundleUploader, openNativeAfcUploader, openServiceUploader, treeBytes, type BundleUploader, type ServiceLink, type TreeFile, type UploadTree, type UploadedTree } from "./uploader"
export { InstallationProxy, InstallUnconfirmedError, installCommand, upgradeCommand, readInstallStatus, stagingPath, uninstallBundle, type InstallerSession, type InstallProgress } from "./installation"
export {
  canStreamInstall, installStreamed, StreamInstallError,
  type StreamedApp, type StreamFailure, type StreamInstallHandlers, type StreamPackage,
} from "./coordinator"
export { installStaged, removeStaged, stageArchive, stageFolder, type DeliveryStage, type Staged, type StagedParts } from "./delivery"
