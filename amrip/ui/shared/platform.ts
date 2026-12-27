import { Device, type ButtonStyle } from "scripting"

export const HAS_LIQUID_GLASS: boolean = Number.parseInt(Device.systemVersion, 10) >= 26

export const GLASS_BUTTON: ButtonStyle = HAS_LIQUID_GLASS ? "glass" : "bordered"
export const PROMINENT_BUTTON: ButtonStyle = HAS_LIQUID_GLASS ? "glassProminent" : "borderedProminent"

export const PLAIN_TOP_EDGE: { scrollEdgeEffectHidden?: "top" } = HAS_LIQUID_GLASS ? { scrollEdgeEffectHidden: "top" } : {}
export const SEARCH_TAB_ACTIVATION: { tabViewSearchActivation?: "searchTabSelection" } = HAS_LIQUID_GLASS ? { tabViewSearchActivation: "searchTabSelection" } : {}
