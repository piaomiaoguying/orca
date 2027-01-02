// The files a chat's completed edit calls wrote, from its journal rows: where a Write or Edit
// landed anywhere on disk, beyond the chat's own scratch folder.
import { isAbsolute } from 'node:path'
import type { AgentJournalItemBody } from '#shared/agent-session/journal/agent-session-journal-types'
import { editFilesFromToolPair } from '#shared/native-chat/tools/native-chat-edit-normalize'
import { requireStructuredHost } from '../../../../bots/hosts/bot-structured-host'
import type { ChatHostRuntime } from '../../../session-tabs/chat/structured-chat-host-contract'

// The direct-path tools each name one file they land, as a bot turn reads them.
const DIRECT_PATH_TOOLS = new Set(['Edit', 'MultiEdit', 'Write', 'str_replace'])

function inputField(input: unknown, key: string): string | null {
  const value =
    typeof input === 'object' && input !== null
      ? Object.getOwnPropertyDescriptor(input, key)?.value
      : undefined
  return typeof value === 'string' ? value : null
}

/** The absolute paths one completed tool call wrote; commands and failed edits write none. */
function writtenPathsOf(body: AgentJournalItemBody): string[] {
  if (body.kind !== 'tool-call' || body.state !== 'completed') {
    return []
  }
  const landed: (string | null)[] = DIRECT_PATH_TOOLS.has(body.name)
    ? [inputField(body.input, 'file_path') ?? inputField(body.input, 'path')]
    : (
        editFilesFromToolPair({
          name: body.name,
          input: body.input,
          state: body.state,
          ...(body.output ? { result: { output: body.output.head } } : {})
        }) ?? []
      ).flatMap((file) => (file.oldPath ? [file.path, file.oldPath] : [file.path]))
  return landed.flatMap((path): string[] => (path !== null && isAbsolute(path) ? [path] : []))
}

/** Every absolute path the given chats' journals record a completed edit call writing, per chat.
 *  A chat whose journal cannot be read adds nothing. */
export async function readChatJournalWrittenFiles(
  runtime: ChatHostRuntime,
  chatIds: readonly string[]
): Promise<Map<string, string[]>> {
  const written = new Map<string, string[]>()
  if (chatIds.length === 0) {
    return written
  }
  const host = await requireStructuredHost(runtime).catch(() => null)
  if (host === null) {
    return written
  }
  for (const chatId of chatIds) {
    const paths: string[] = []
    const seen = new Set<string>()
    try {
      const reads = await host.journalReads(chatId)
      await reads.visitItems({ kinds: ['tool-call'] }, (_itemId, _sequence, body) => {
        for (const path of writtenPathsOf(body)) {
          if (!seen.has(path)) {
            seen.add(path)
            paths.push(path)
          }
        }
      })
    } catch {
      // A journal that cannot be read adds no files; the chat's scratch listing still stands.
    }
    if (paths.length > 0) {
      written.set(chatId, paths)
    }
  }
  return written
}
