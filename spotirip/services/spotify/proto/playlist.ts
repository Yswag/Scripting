import type { Bytes } from "../crypto"
import { ProtoReader, readBytes, readString } from "./wire"

export interface PlaylistFormatAttribute {
  key: string
  value: string
}

export interface PlaylistListAttributes {
  name: string
  description: string
  picture: Bytes
  format: string
  formatAttributes: PlaylistFormatAttribute[]
}

export interface PlaylistItemAttributes {
  addedBy: string
  timestamp: number | null
  itemId: Bytes
  formatAttributes: PlaylistFormatAttribute[]
}

export interface PlaylistItem {
  uri: string
  attributes: PlaylistItemAttributes | null
}

export interface PlaylistListItems {
  pos: number
  truncated: boolean
  items: PlaylistItem[]
}

export interface SelectedListContent {
  revision: Bytes
  length: number
  attributes: PlaylistListAttributes | null
  contents: PlaylistListItems | null
  ownerUsername: string
}

function decodeFormatAttribute(bytes: Bytes): PlaylistFormatAttribute {
  const result: PlaylistFormatAttribute = { key: "", value: "" }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.key = readString(field)
    else if (field.field === 2) result.value = readString(field)
  }
  return result
}

export function decodeListAttributes(bytes: Bytes): PlaylistListAttributes {
  const result: PlaylistListAttributes = { name: "", description: "", picture: new Uint8Array(0), format: "", formatAttributes: [] }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.name = readString(field)
    else if (field.field === 2) result.description = readString(field)
    else if (field.field === 3) result.picture = readBytes(field)
    else if (field.field === 11) result.format = readString(field)
    else if (field.field === 12 && field.bytes !== undefined) result.formatAttributes.push(decodeFormatAttribute(field.bytes))
  }
  return result
}

function decodeItemAttributes(bytes: Bytes): PlaylistItemAttributes {
  const result: PlaylistItemAttributes = { addedBy: "", timestamp: null, itemId: new Uint8Array(0), formatAttributes: [] }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.addedBy = readString(field)
    else if (field.field === 2 && field.int !== undefined) result.timestamp = Number(field.int)
    else if (field.field === 11 && field.bytes !== undefined) result.formatAttributes.push(decodeFormatAttribute(field.bytes))
    else if (field.field === 12) result.itemId = readBytes(field)
  }
  return result
}

function decodeItem(bytes: Bytes): PlaylistItem {
  const result: PlaylistItem = { uri: "", attributes: null }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.uri = readString(field)
    else if (field.field === 2 && field.bytes !== undefined) result.attributes = decodeItemAttributes(field.bytes)
  }
  return result
}

function decodeListItems(bytes: Bytes): PlaylistListItems {
  const result: PlaylistListItems = { pos: 0, truncated: false, items: [] }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1 && field.int !== undefined) result.pos = Number(field.int)
    else if (field.field === 2 && field.int !== undefined) result.truncated = field.int !== 0n
    else if (field.field === 3 && field.bytes !== undefined) result.items.push(decodeItem(field.bytes))
  }
  return result
}

export function decodeSelectedListContent(bytes: Bytes): SelectedListContent {
  const result: SelectedListContent = {
    revision: new Uint8Array(0),
    length: 0,
    attributes: null,
    contents: null,
    ownerUsername: "",
  }
  const reader = new ProtoReader(bytes)
  for (let field = reader.next(); field !== null; field = reader.next()) {
    if (field.field === 1) result.revision = readBytes(field)
    else if (field.field === 2 && field.int !== undefined) result.length = Number(field.int)
    else if (field.field === 3 && field.bytes !== undefined) result.attributes = decodeListAttributes(field.bytes)
    else if (field.field === 5 && field.bytes !== undefined) result.contents = decodeListItems(field.bytes)
    else if (field.field === 16) result.ownerUsername = readString(field)
  }
  return result
}
