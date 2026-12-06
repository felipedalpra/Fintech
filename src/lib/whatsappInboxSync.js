export const WHATSAPP_REALTIME_BATCH_MS = 300
export const WHATSAPP_REALTIME_FALLBACK_POLL_MS = 30_000
export const WHATSAPP_REALTIME_ID_BATCH_SIZE = 80

const byNewestFirst = (left, right) => Date.parse(right.created_at) - Date.parse(left.created_at)

export function mergeWhatsAppMessageRows(currentRows, incomingRows) {
  const merged = new Map((currentRows || []).map(row => [row.id, row]))
  for (const row of incomingRows || []) {
    if (!row?.id) continue
    merged.set(row.id, { ...(merged.get(row.id) || {}), ...row })
  }
  return Array.from(merged.values()).sort(byNewestFirst)
}

export function removeWhatsAppMessageRow(currentRows, messageId) {
  if (!messageId) return currentRows || []
  return (currentRows || []).filter(row => row.id !== messageId)
}

export function reconcileWhatsAppMessageRows(currentRows, requestedIds, authorizedRows) {
  const requested = new Set((requestedIds || []).filter(Boolean))
  const authorized = new Set((authorizedRows || []).map(row => row.id))
  const stillVisible = (currentRows || []).filter(row => !requested.has(row.id) || authorized.has(row.id))
  return mergeWhatsAppMessageRows(stillVisible, authorizedRows)
}

export function reconcileWhatsAppMessageWindow(currentRows, loadedRows, changedVersions, versionAtLoadStart, cappedScopeIds) {
  const current = new Map((currentRows || []).map(row => [row.id, row]))
  const loaded = loadedRows || []
  const reconciled = new Map(loaded.map(row => [row.id, row]))
  const capped = cappedScopeIds || new Set()
  // Para um scope "capped" (a consulta bateu no limite de linhas), a janela recente
  // não cobre todo o histórico: qualquer mensagem já carregada (ex.: pelo backfill em
  // segundo plano) mais antiga que a mais antiga devolvida agora está fora do alcance
  // desta busca, não foi excluída — preserva-la evita apagar histórico profundo a cada
  // refresh. Para um scope não capped, a janela é exaustiva e a ausência é remoção real.
  const oldestLoadedByScope = new Map()
  for (const row of loaded) {
    const scope = row?.whatsapp_number_id || null
    if (!capped.has(scope)) continue
    const createdAt = Date.parse(row.created_at)
    const previous = oldestLoadedByScope.get(scope)
    if (previous === undefined || createdAt < previous) oldestLoadedByScope.set(scope, createdAt)
  }
  for (const row of currentRows || []) {
    if (reconciled.has(row.id)) continue
    const scope = row?.whatsapp_number_id || null
    if (!capped.has(scope)) continue
    const cutoff = oldestLoadedByScope.get(scope)
    if (cutoff === undefined || Date.parse(row.created_at) < cutoff) reconciled.set(row.id, row)
  }
  for (const [messageId, version] of changedVersions || []) {
    if (version <= versionAtLoadStart) continue
    if (current.has(messageId)) reconciled.set(messageId, current.get(messageId))
    else reconciled.delete(messageId)
  }
  return Array.from(reconciled.values()).sort(byNewestFirst)
}

export function chunkWhatsAppMessageIds(messageIds, batchSize = WHATSAPP_REALTIME_ID_BATCH_SIZE) {
  const ids = Array.from(new Set((messageIds || []).filter(Boolean)))
  const chunks = []
  for (let offset = 0; offset < ids.length; offset += batchSize) chunks.push(ids.slice(offset, offset + batchSize))
  return chunks
}

export function whatsappNumberScopeChanged(previousRow, payload) {
  const row = payload?.new || payload?.old
  if (!row?.id) return false
  return payload.eventType === 'DELETE'
    || !previousRow
    || previousRow.assigned_user_id !== row.assigned_user_id
}

export function whatsappLoadIsCurrent(started, current) {
  return started.ownerId === current.ownerId
    && started.scopeGeneration === current.scopeGeneration
    && (started.requestId == null || started.requestId === current.requestId)
}

export function historicalPageTargetsConversation(rows, currentConversationKey, keyOf) {
  if (!currentConversationKey) return false
  return (rows || []).some(row => keyOf(row) === currentConversationKey)
}

export function shouldStartHistoricalLoad(lastStartedScopeGeneration, scopeGeneration) {
  return lastStartedScopeGeneration !== scopeGeneration
}
