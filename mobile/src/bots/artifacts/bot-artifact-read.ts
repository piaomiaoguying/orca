// The bot's produced files as one read: `bots.artifacts` gathers each chat's scratch output, home
// work-product files, item file links and published artifacts. Older hosts skip it; the tab says so.
import { BotArtifactsResultSchema } from '#shared/bots/artifacts/bot-artifacts'
import { bindDeferredRpcOperation, defineRpcOperation } from '../../transport/rpc/rpc-operation'
import { rpcResultVariant } from '../../transport/rpc/rpc-operation-result-reader'

export const botArtifactsRead = bindDeferredRpcOperation(
  defineRpcOperation({
    name: 'bots.artifacts-or-skip',
    method: 'bots.artifacts',
    acceptance: 'success-result-or-skip',
    barrier: 'after-caller-barrier',
    read: rpcResultVariant('bot-artifacts', BotArtifactsResultSchema)
  })
)
