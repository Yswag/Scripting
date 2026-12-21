import { VStack, HStack, Text, Image, Rectangle, RoundedRectangle } from "scripting"
import type { PostPreview } from "../store"
import { usePalette, fonts } from "../theme"
import { t } from "../i18n"

const THUMB = 72
const RADIUS = 6

function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

function formatDuration(total: number): string {
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = `${total % 60}`.padStart(2, "0")
  return h > 0 ? `${h}:${`${m}`.padStart(2, "0")}:${s}` : `${m}:${s}`
}

export function postMeta(post: PostPreview): string {
  if (post.kind === "text") return ""
  const s = t().main.post
  const parts = [s.kind[post.kind]]
  if (post.count > 1) parts.push(s.count(post.count))
  if (post.duration != null && post.duration > 0) parts.push(formatDuration(post.duration))
  if (post.bytes > 0) parts.push(formatBytes(post.bytes))
  return parts.join(" · ")
}

function Thumb({ image, spoiler }: { image: UIImage | null; spoiler: boolean }) {
  const p = usePalette()
  return (
    <Rectangle
      fill={p.soft}
      frame={{ width: THUMB, height: THUMB }}
      overlay={
        image ? (
          <Image
            image={image}
            resizable={true}
            aspectRatio={{ contentMode: "fill" }}
            frame={{ width: THUMB, height: THUMB }}
            blur={spoiler ? 10 : 0}
            transition={Transition.opacity()}
          />
        ) : undefined
      }
      animation={{ animation: Animation.easeOut(0.2), value: image !== null }}
      clipShape={{ type: "rect", cornerRadius: RADIUS }}
    />
  )
}

export function PostCard({ post }: { post: PostPreview }) {
  const p = usePalette()
  const meta = postMeta(post)
  return (
    <HStack alignment="top" spacing={14} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      {post.hasThumb ? <Thumb image={post.thumb} spoiler={post.spoiler} /> : null}
      <VStack alignment="leading" spacing={6} frame={{ maxWidth: "infinity", alignment: "leading" }}>
        {post.text ? (
          <Text
            font={fonts.ping(15)}
            foregroundStyle={p.ink}
            lineLimit={post.hasThumb ? 3 : 4}
            truncationMode="tail"
            lineSpacing={2}
            frame={{ maxWidth: "infinity", alignment: "leading" }}
          >
            {post.text}
          </Text>
        ) : null}
        {meta ? (
          <Text font={fonts.mono(11)} foregroundStyle={p.muted} lineLimit={1}>
            {meta}
          </Text>
        ) : null}
      </VStack>
    </HStack>
  )
}

export function PostSkeleton() {
  const p = usePalette()
  return (
    <HStack alignment="top" spacing={14} frame={{ maxWidth: "infinity", alignment: "leading" }}>
      <RoundedRectangle cornerRadius={RADIUS} fill={p.soft} frame={{ width: THUMB, height: THUMB }} />
      <VStack alignment="leading" spacing={9} padding={{ top: 4 }}>
        <RoundedRectangle cornerRadius={3} fill={p.soft} frame={{ width: 196, height: 11 }} />
        <RoundedRectangle cornerRadius={3} fill={p.soft} frame={{ width: 132, height: 11 }} />
        <RoundedRectangle cornerRadius={3} fill={p.soft} frame={{ width: 88, height: 8 }} />
      </VStack>
    </HStack>
  )
}
