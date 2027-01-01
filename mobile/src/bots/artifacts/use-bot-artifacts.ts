// Reads a bot's produced files for its Artifacts tab. One read per open and per `reads` bump (the
// route's botsChanged/reconnect/foreground counter); a failed re-read keeps nothing stale because the
// tab shows the live state, and an older host's skip reads as `unavailable`, not an error.
import { useEffect, useState } from 'react'
import type { BotArtifactsResult } from '#shared/bots/artifacts/bot-artifacts'
import { readHostMethodReply } from '../../host-screen/sidebar-feed/host-sidebar-feed-operations'
import { isHostNotConnectedError } from '../../query/host-query-errors'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { botArtifactsRead } from './bot-artifact-read'

type BotArtifactsState =
  | { status: 'loading' }
  | { status: 'ready'; result: BotArtifactsResult }
  /** The host has no `bots.artifacts` (an older Orca): the tab says to update, not that it failed. */
  | { status: 'unavailable' }
  | { status: 'offline' }
  | { status: 'failed'; error: string }

export function useBotArtifacts({
  client,
  botId,
  chatId,
  enabled,
  reads = 0
}: {
  client: RpcClient | null
  botId: string
  /** Narrow the chat-scratch source to one chat; absent reads every chat's. */
  chatId?: string | null
  enabled: boolean
  reads?: number
}): BotArtifactsState {
  const [state, setState] = useState<BotArtifactsState>({ status: 'loading' })
  useEffect(() => {
    if (!client || !enabled) {
      return
    }
    let live = true
    setState({ status: 'loading' })
    botArtifactsRead.request(client, { botId, ...(chatId ? { chatId } : {}) }).then(
      (reply) => {
        if (!live) {
          return
        }
        const answer = readHostMethodReply(reply, botArtifactsRead.interpret)
        if (answer.kind === 'answered') {
          setState({ status: 'ready', result: answer.value })
        } else if (answer.kind === 'unavailable') {
          setState({ status: 'unavailable' })
        } else {
          setState({ status: 'failed', error: answer.message ?? '' })
        }
      },
      (error: unknown) => {
        if (!live) {
          return
        }
        setState(
          isHostNotConnectedError(error)
            ? { status: 'offline' }
            : { status: 'failed', error: error instanceof Error ? error.message : '' }
        )
      }
    )
    return () => {
      live = false
    }
  }, [client, botId, chatId, enabled, reads])
  return state
}
