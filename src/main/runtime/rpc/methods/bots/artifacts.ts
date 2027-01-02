// A bot's produced files as one list, for its Artifacts view: each chat's scratch output and the files
// its completed edit calls wrote, files saved in the bot's home, item file links and published
// artifacts. Every source is read best-effort, so one missing folder or an unsigned-in cloud never
// blanks the rest; `unreadable` names what failed.
import type { Dirent } from 'node:fs'
import { readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import {
  botArtifactKindOf,
  type BotArtifactFile,
  type BotArtifactSource
} from '#shared/bots/artifacts/bot-artifacts'
import { BOT_ITEM_STATUSES, type BotItemLinkView } from '#shared/bots/items/bot-items'
import { BotArtifactsRead } from '#shared/rpc-contract/bots-params'
import type { RpcResultByMethod } from '#shared/rpc-contract/rpc-result-by-method'
import { getProfileUserDataPath } from '../../../../orca-profiles/profile-storage-paths'
import { nativeChatScratchFolderFor } from '../../../../native-chat/conversation-files/native-chat-scratch-folder'
import { botHomeFolder } from '../../../../bots/workspaces/bot-home'
import { namedOrCallerBot } from './access/caller-bot'
import { readBotChats } from './chats/chat-list'
import { readChatJournalWrittenFiles } from './chat-journal-files'
import { defineMethod } from '../../core'

// The bot's own files, not its work product: skipped everywhere in the home scan.
const HOME_SKIP_NAMES = new Set([
  'SOUL.md',
  'MEMORY.md',
  'AGENTS.md',
  'CLAUDE.md',
  'bot.json',
  '.DS_Store',
  'Thumbs.db'
])
const HOME_SKIP_DIRS = new Set(['memory', 'skills', '.agents', '.claude', '.git', 'node_modules'])
const HOME_MAX_DEPTH = 3
// Bound each source so one huge folder cannot dominate the reply.
const MAX_FILES_PER_SOURCE = 200
const MAX_CHATS_SCANNED = 50
const MAX_ITEMS_SCANNED = 100

type ScannedFile = { name: string; abs: string; size: number; mtime: number }

async function statOrNull(path: string): Promise<{ size: number; mtime: number } | null> {
  try {
    const s = await stat(path)
    if (!s.isFile()) {
      return null
    }
    return { size: s.size, mtime: Math.round(s.mtimeMs) }
  } catch {
    return null
  }
}

/** One folder's files (not its subfolders), each sized. A missing folder reads as none. */
async function listFolderFiles(folder: string): Promise<ScannedFile[]> {
  let names: string[]
  try {
    names = await readdir(folder)
  } catch {
    return []
  }
  const out: ScannedFile[] = []
  for (const name of names.slice(0, MAX_FILES_PER_SOURCE)) {
    if (name.startsWith('.')) {
      continue
    }
    const abs = join(folder, name)
    const s = await statOrNull(abs)
    if (s) {
      out.push({ name, abs, size: s.size, mtime: s.mtime })
    }
  }
  return out
}

/** The home folder's work-product files, recursing to a bounded depth and skipping the bot's own files. */
async function listHomeFiles(home: string): Promise<ScannedFile[]> {
  const out: ScannedFile[] = []
  async function walk(folder: string, depth: number): Promise<void> {
    if (out.length >= MAX_FILES_PER_SOURCE || depth > HOME_MAX_DEPTH) {
      return
    }
    let names: Dirent[]
    try {
      names = await readdir(folder, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of names) {
      if (out.length >= MAX_FILES_PER_SOURCE) {
        return
      }
      if (entry.name.startsWith('.') || HOME_SKIP_NAMES.has(entry.name)) {
        continue
      }
      const abs = join(folder, entry.name)
      if (entry.isDirectory()) {
        if (!HOME_SKIP_DIRS.has(entry.name)) {
          await walk(abs, depth + 1)
        }
        continue
      }
      const s = await statOrNull(abs)
      if (s) {
        out.push({ name: entry.name, abs, size: s.size, mtime: s.mtime })
      }
    }
  }
  await walk(home, 0)
  return out
}

function fileLinkPath(link: Extract<BotItemLinkView, { kind: 'file' }>): string {
  return link.ref
}

export const BOT_ARTIFACTS_METHODS = [
  defineMethod({
    name: 'bots.artifacts',
    permission: 'workspace',
    share: 'not-shared',
    callers: { phone: 'execution-host', teammate: 'refused' },
    params: BotArtifactsRead,
    handler: async (params, context) => {
      const { runtime } = context
      runtime.parts.bots.records.assertEnabled()
      const { bot } = namedOrCallerBot(params, context)
      const limit = params.limit ?? MAX_FILES_PER_SOURCE
      const unreadable: BotArtifactSource[] = []
      const files: BotArtifactFile[] = []
      const push = (file: BotArtifactFile): void => {
        if (files.length < limit) {
          files.push(file)
        }
      }

      // 1. Each chat's produced files: its scratch output, plus every file its completed edit
      // calls wrote anywhere on disk, as its journal records them.
      try {
        const chats = await readBotChats(runtime, bot, null, true, 'sessions')
        const wanted = params.chatId?.replace(/^chat:/, '')
        const stateDir = getProfileUserDataPath()
        const titles = new Map(chats.map((chat) => [chat.id, chat.title]))
        // One file belongs to the list once, whoever wrote it and wherever it landed.
        const listed = new Set<string>()
        const scannedIds: string[] = []
        let scanned = 0
        for (const chat of chats) {
          if (scanned >= MAX_CHATS_SCANNED) {
            break
          }
          if (wanted !== undefined && chat.id !== wanted) {
            continue
          }
          scanned += 1
          scannedIds.push(chat.id)
          const folder = nativeChatScratchFolderFor(stateDir, chat.id)
          for (const file of await listFolderFiles(folder)) {
            listed.add(file.abs)
            push({
              id: `chat:${chat.id}:${file.abs}`,
              name: file.name,
              source: 'chat',
              kind: botArtifactKindOf(file.name),
              path: file.abs,
              ref: chat.id,
              label: chat.title,
              sizeBytes: file.size,
              mtimeMs: file.mtime,
              shareUrl: null
            })
          }
        }
        for (const [chatId, paths] of await readChatJournalWrittenFiles(runtime, scannedIds)) {
          for (const abs of paths.slice(0, MAX_FILES_PER_SOURCE)) {
            if (listed.has(abs)) {
              continue
            }
            listed.add(abs)
            const s = await statOrNull(abs)
            if (!s) {
              continue
            }
            push({
              id: `chat:${chatId}:${abs}`,
              name: basename(abs),
              source: 'chat',
              kind: botArtifactKindOf(abs),
              path: abs,
              ref: chatId,
              label: titles.get(chatId) ?? null,
              sizeBytes: s.size,
              mtimeMs: s.mtime,
              shareUrl: null
            })
          }
        }
      } catch {
        unreadable.push('chat')
      }

      // 2. Work-product files saved in the bot's home.
      try {
        for (const file of await listHomeFiles(botHomeFolder(bot))) {
          push({
            id: `home:${file.abs}`,
            name: file.name,
            source: 'home',
            kind: botArtifactKindOf(file.name),
            path: file.abs,
            ref: null,
            label: null,
            sizeBytes: file.size,
            mtimeMs: file.mtime,
            shareUrl: null
          })
        }
      } catch {
        unreadable.push('home')
      }

      // 3. Files linked from the bot's items (its deliverables).
      try {
        const page = await runtime.parts.bots.botItems.store().list({
          botId: bot.id,
          statuses: BOT_ITEM_STATUSES,
          limit: MAX_ITEMS_SCANNED
        })
        const items = await runtime.parts.bots.botItems.views(
          page.items.slice(0, MAX_ITEMS_SCANNED)
        )
        for (const item of items) {
          for (const link of item.links ?? []) {
            if (link.kind !== 'file') {
              continue
            }
            const path = fileLinkPath(link)
            const s = await statOrNull(path)
            push({
              id: `item:${item.number}:${path}`,
              name: basename(path) || path,
              source: 'item',
              kind: botArtifactKindOf(path),
              path,
              ref: `#${item.number}`,
              label: item.title,
              sizeBytes: s?.size ?? null,
              mtimeMs: s?.mtime ?? null,
              shareUrl: null
            })
          }
        }
      } catch {
        unreadable.push('item')
      }

      // 4. Published (shared) artifacts, when this host's cloud session can list them.
      try {
        const result = await runtime.parts.commands.artifacts.list({})
        if (result.status === 'ok') {
          for (const { artifact, shareUrl } of result.value.artifacts) {
            if (artifact.deletedAt) {
              continue
            }
            const name = artifact.originalFileName ?? artifact.title ?? artifact.slug
            push({
              id: `shared:${artifact.slug}`,
              name,
              source: 'shared',
              kind: botArtifactKindOf(name),
              path: null,
              ref: artifact.slug,
              label: artifact.title,
              sizeBytes: artifact.byteSize,
              mtimeMs: Date.parse(artifact.updatedAt) || null,
              shareUrl
            })
          }
        }
      } catch {
        unreadable.push('shared')
      }

      // Chat output first (newest chats first), then items, home, shared.
      const rank: Record<BotArtifactSource, number> = { chat: 0, item: 1, home: 2, shared: 3 }
      files.sort(
        (a, b) =>
          rank[a.source] - rank[b.source] ||
          (b.mtimeMs ?? 0) - (a.mtimeMs ?? 0) ||
          a.name.localeCompare(b.name)
      )
      return {
        botId: bot.id,
        files: files.slice(0, limit),
        unreadable
      } satisfies RpcResultByMethod['bots.artifacts']
    }
  })
]
