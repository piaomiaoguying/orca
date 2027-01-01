// The files a bot produced, gathered for its "Artifacts" view: chat scratch output, files saved in the
// bot's home, item file links and published artifacts. One shape for every source so a client renders a
// single list and opens each row through the route its source needs.
import * as z from 'zod'
import { lazyZodSchema } from '../../schema/lazy-zod-schema'

/** Where an artifact came from: the bot's home folder, a chat's scratch folder, an item's file link,
 *  or a published (shared) artifact. */
const BOT_ARTIFACT_SOURCES = ['chat', 'home', 'item', 'shared'] as const
export type BotArtifactSource = (typeof BOT_ARTIFACT_SOURCES)[number]

/** The icon kind a client picks from a file's name. */
const BOT_ARTIFACT_KINDS = ['html', 'image', 'markdown', 'pdf', 'text', 'other'] as const
export type BotArtifactKind = (typeof BOT_ARTIFACT_KINDS)[number]

const BotArtifactFileSchema = lazyZodSchema(() =>
  z.object({
    /** Stable row key: `${source}:${ref ?? ''}:${path ?? name}`. */
    id: z.string(),
    name: z.string(),
    source: z.enum(BOT_ARTIFACT_SOURCES),
    kind: z.enum(BOT_ARTIFACT_KINDS),
    /** Absolute path on the bot's host for chat/home/item files; null for a shared artifact (open by URL). */
    path: z.string().nullable(),
    /** 'chat': the session that produced it. 'item': its `#number`. 'shared': the artifact slug. */
    ref: z.string().nullable(),
    /** A human label: the chat title, the item title, or the artifact title. */
    label: z.string().nullable(),
    sizeBytes: z.number().nullable(),
    mtimeMs: z.number().nullable(),
    /** 'shared' only: the public share URL. */
    shareUrl: z.string().nullable()
  })
)
export type BotArtifactFile = z.infer<typeof BotArtifactFileSchema>

export const BotArtifactsResultSchema = lazyZodSchema(() =>
  z.object({
    botId: z.string(),
    files: z.array(BotArtifactFileSchema),
    /** Sources the host could not read (offline store, missing folder); the readable ones still show. */
    unreadable: z.array(z.enum(BOT_ARTIFACT_SOURCES))
  })
)
export type BotArtifactsResult = z.infer<typeof BotArtifactsResultSchema>

/** The kind a client shows for a file name, from its extension. */
export function botArtifactKindOf(name: string): BotArtifactKind {
  const base = name.split(/[\\/]/).pop() ?? ''
  const dot = base.lastIndexOf('.')
  const ext = dot <= 0 ? '' : base.slice(dot + 1).toLowerCase()
  if (ext === 'html' || ext === 'htm') {
    return 'html'
  }
  if (
    ext === 'png' ||
    ext === 'jpg' ||
    ext === 'jpeg' ||
    ext === 'gif' ||
    ext === 'webp' ||
    ext === 'avif' ||
    ext === 'bmp' ||
    ext === 'svg'
  ) {
    return 'image'
  }
  if (ext === 'md' || ext === 'markdown') {
    return 'markdown'
  }
  if (ext === 'pdf') {
    return 'pdf'
  }
  if (
    ext === 'txt' ||
    ext === 'csv' ||
    ext === 'json' ||
    ext === 'log' ||
    ext === 'xml' ||
    ext === 'yaml' ||
    ext === 'yml'
  ) {
    return 'text'
  }
  return 'other'
}
