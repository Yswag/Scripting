import { HStack, VStack, useEffect, useState } from "scripting"
import type { Artwork, CollectionRef } from "../../services/catalog"
import type { AppController } from "../app/controller"
import { Cover } from "./cover"

export function MosaicCover({ tiles, size }: { tiles: Artwork[]; size: number }) {
  if (tiles.length < 4) return <Cover artwork={tiles[0] ?? null} size={size} />
  const half = size / 2
  return (
    <VStack spacing={0} frame={{ width: size, height: size }}>
      <HStack spacing={0}>
        <Cover artwork={tiles[0]} size={half} />
        <Cover artwork={tiles[1]} size={half} />
      </HStack>
      <HStack spacing={0}>
        <Cover artwork={tiles[2]} size={half} />
        <Cover artwork={tiles[3]} size={half} />
      </HStack>
    </VStack>
  )
}

function LoadedMosaic({ app, collection, size }: { app: AppController; collection: CollectionRef; size: number }) {
  const [tiles, setTiles] = useState<Artwork[]>([])
  useEffect(() => {
    let disposed = false
    app.engine()
      .then(({ catalog }) => catalog.mosaic(collection))
      .then(loaded => { if (!disposed) setTiles(loaded) })
      .catch(() => {})
    return () => {
      disposed = true
    }
  }, [collection.id])
  return <MosaicCover tiles={tiles} size={size} />
}

export function CollectionCover({ app, collection, size }: { app: AppController; collection: CollectionRef; size: number }) {
  if (collection.artwork === null && collection.type === "playlist") return <LoadedMosaic app={app} collection={collection} size={size} />
  return <Cover artwork={collection.artwork} size={size} />
}
