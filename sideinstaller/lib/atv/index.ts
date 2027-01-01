// Apple TV over RemotePairing: discovery on the LAN, manual pairing with a PIN, the encrypted
// tunnel plus RSD, and installing a signed bundle through AFC and installation_proxy.

export {
  discoverTvAt, discoverTvs, localAddresses, localHostName,
  type TvDiscoveryResult, type TvServiceInfo, type TvServiceKind,
} from "./discovery"

export { TvRecordStore, type TvHostKey, type TvRecord } from "./records"

export { TvPairing, type TvPairingOptions } from "./pairing"

export { openTvSession, TV_TUNNEL_PORT, type OpenTvSessionOptions, type TvSession } from "./session"

export {
  openTvLink, probeTvLink, TvLinkCancelledError, TvRefusedError, TvTunnelPortError, type OpenTvLinkOptions, type TvLinkState,
} from "./connect"

export { TvInstalledStore, tvRecordOfInstall, type TvInstalledRecord } from "./installed"

export {
  openTvProfileStore, readTvApps, readTvFacts, readTvProfiles, uninstallFromTv,
  type TvDeviceFacts, type TvProfileStore,
} from "./device"

export {
  installAppOnTv, installStagedOnTv, openTvUploader, preflightTvInstall, tvStagingPath, uploadAppToTv,
  type TvInstallHooks, type UploadProgress, type UploadResult,
} from "./install"

export {
  deviceInfoFromKvs, probeTvPort, scanOpenPorts, scanTvPorts,
  type OpenPortsOptions, type OpenPortsResult, type ScanTvPortsOptions, type TvPortProbe, type TvProbePeer, type TvScanResult,
} from "./scan"

export {
  discoverManualPairingPort, discoverManualTunnelPort, isTvIpv4,
  type ManualDiscoveryOptions, type ManualDiscoveryProgress, type ManualDiscoveryStage, type ManualPortDiscovery,
} from "./manual"
