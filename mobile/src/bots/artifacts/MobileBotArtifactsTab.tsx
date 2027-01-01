// The bot's Artifacts tab: the files it produced, gathered by its host (each chat's scratch output,
// home work-product files, item file links, published artifacts), newest first. Tapping a file opens it
// through the bot panel's file opener; a published artifact opens its share link.
import { useMemo } from 'react'
import { Text, View } from 'react-native'
import {
  FileCode,
  FileText,
  FolderOpen,
  Image as ImageIcon,
  ListChecks,
  MessageSquare,
  Package,
  Share2
} from 'lucide-react-native'
import type {
  BotArtifactFile,
  BotArtifactKind,
  BotArtifactSource
} from '#shared/bots/artifacts/bot-artifacts'
import { ListGroup, ListRow, SectionHeader } from '../../components/list/ListGroup'
import { MobileStateView, MobileLoadErrorState } from '../../components/feedback/MobileStateView'
import { MobileOfflineState } from '../../components/host-connection/MobileOfflineState'
import { RouteOfflineBanner } from '../../components/host-connection/RouteOfflineBanner'
import { useMobileTranslation } from '../../i18n/use-mobile-translation'
import { spacing } from '../../theme/mobile-theme'
import { themedStyleSheet, useThemedStyles } from '../../theme/themed-styles'
import { useMobileColors } from '../../theme/use-mobile-color-scheme'
import type { RpcClient } from '../../transport/rpc/rpc-client-contract'
import { useBotArtifacts } from './use-bot-artifacts'

const SOURCE_ORDER: readonly BotArtifactSource[] = ['chat', 'item', 'home', 'shared']

function KindIcon({ kind }: { kind: BotArtifactKind }) {
  const colors = useMobileColors()
  const size = 18
  const color = colors.textSecondary
  if (kind === 'html') {
    return <FileCode size={size} color={color} strokeWidth={2} />
  }
  if (kind === 'image') {
    return <ImageIcon size={size} color={color} strokeWidth={2} />
  }
  if (kind === 'markdown' || kind === 'pdf' || kind === 'text') {
    return <FileText size={size} color={color} strokeWidth={2} />
  }
  return <Package size={size} color={color} strokeWidth={2} />
}

function SourceIcon({ source }: { source: BotArtifactSource }) {
  const colors = useMobileColors()
  const size = 15
  const color = colors.textMuted
  if (source === 'chat') {
    return <MessageSquare size={size} color={color} strokeWidth={2} />
  }
  if (source === 'item') {
    return <ListChecks size={size} color={color} strokeWidth={2} />
  }
  if (source === 'home') {
    return <FolderOpen size={size} color={color} strokeWidth={2} />
  }
  return <Share2 size={size} color={color} strokeWidth={2} />
}

function formatBytes(bytes: number | null): string | null {
  if (bytes === null || bytes < 0) {
    return null
  }
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(1)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function formatDate(mtimeMs: number | null): string | null {
  if (mtimeMs === null || !Number.isFinite(mtimeMs)) {
    return null
  }
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit'
    }).format(new Date(mtimeMs))
  } catch {
    return null
  }
}

function metaOf(file: BotArtifactFile): string {
  const parts: string[] = []
  const size = formatBytes(file.sizeBytes)
  if (size) {
    parts.push(size)
  }
  const when = formatDate(file.mtimeMs)
  if (when) {
    parts.push(when)
  }
  if (file.label) {
    parts.push(file.label)
  }
  return parts.join(' · ')
}

function ArtifactRow({
  file,
  onOpen
}: {
  file: BotArtifactFile
  onOpen: (file: BotArtifactFile) => void
}) {
  const meta = metaOf(file)
  return (
    <ListRow
      title={file.name}
      titleLines={1}
      subtitle={meta || undefined}
      subtitleLines={1}
      leading={<KindIcon kind={file.kind} />}
      accessory={<SourceIcon source={file.source} />}
      navigates={file.path !== null || file.shareUrl !== null}
      onPress={() => onOpen(file)}
    />
  )
}

export function MobileBotArtifactsTab({
  client,
  botId,
  chatId,
  online,
  hostName,
  reads = 0,
  onOpenArtifact
}: {
  client: RpcClient | null
  botId: string
  chatId?: string | null
  online: boolean
  hostName: string
  reads?: number
  onOpenArtifact: (file: BotArtifactFile) => void
}) {
  const t = useMobileTranslation()
  const colors = useMobileColors()
  const styles = useThemedStyles(stylesSheet)
  const state = useBotArtifacts({ client, botId, chatId, enabled: online, reads })

  const grouped = useMemo(() => {
    if (state.status !== 'ready') {
      return []
    }
    const bySource = new Map<BotArtifactSource, BotArtifactFile[]>()
    for (const file of state.result.files) {
      const list = bySource.get(file.source) ?? []
      list.push(file)
      bySource.set(file.source, list)
    }
    return SOURCE_ORDER.filter((source) => (bySource.get(source)?.length ?? 0) > 0).map(
      (source) => ({
        source,
        files: bySource.get(source) ?? []
      })
    )
  }, [state])

  if (!online) {
    return <MobileOfflineState hostName={hostName} />
  }
  if (state.status === 'loading') {
    return <MobileStateView loading title={t('bots.artifacts.loading', 'Loading artifacts…')} />
  }
  if (state.status === 'offline') {
    return <MobileOfflineState hostName={hostName} />
  }
  if (state.status === 'unavailable') {
    return (
      <MobileStateView
        icon={Package}
        title={t('bots.artifacts.unavailable', 'Artifacts need a newer Orca')}
        message={t(
          'bots.artifacts.unavailableBody',
          'Update the computer running {{host}} to see this bot’s produced files.',
          { host: hostName }
        )}
      />
    )
  }
  if (state.status === 'failed') {
    return (
      <MobileLoadErrorState
        error={null}
        title={t('bots.artifacts.readFailed', 'Couldn’t load artifacts')}
        onRetry={() => undefined}
      />
    )
  }
  if (grouped.length === 0) {
    return (
      <MobileStateView
        icon={Package}
        title={t('bots.artifacts.empty', 'No artifacts yet')}
        message={t(
          'bots.artifacts.emptyBody',
          'Files this bot produces — chat output, saved documents, item deliverables — show up here.'
        )}
      />
    )
  }

  return (
    <View style={styles.tab}>
      <RouteOfflineBanner host={{ name: hostName, client, online }} />
      {grouped.map((group) => (
        <View key={group.source} style={styles.section}>
          <SectionHeader
            title={sourceTitle(group.source, t)}
            count={group.files.length}
            first={group.source === grouped[0]?.source}
          />
          <ListGroup>
            {group.files.map((file) => (
              <ArtifactRow key={file.id} file={file} onOpen={onOpenArtifact} />
            ))}
          </ListGroup>
        </View>
      ))}
      {state.result.unreadable.length > 0 ? (
        <Text style={[styles.note, { color: colors.textMuted }]}>
          {t(
            'bots.artifacts.partial',
            'Some sources couldn’t be read right now; the rest are shown.'
          )}
        </Text>
      ) : null}
    </View>
  )
}

function sourceTitle(
  source: BotArtifactSource,
  t: ReturnType<typeof useMobileTranslation>
): string {
  if (source === 'chat') {
    return t('bots.artifacts.source.chat', 'Chat output')
  }
  if (source === 'item') {
    return t('bots.artifacts.source.item', 'Item deliverables')
  }
  if (source === 'home') {
    return t('bots.artifacts.source.home', 'Saved files')
  }
  return t('bots.artifacts.source.shared', 'Published')
}

const stylesSheet = themedStyleSheet(() => ({
  tab: { flex: 1 },
  section: { marginBottom: spacing.lg },
  note: { fontSize: 12, marginTop: spacing.sm, marginHorizontal: spacing.lg }
}))
