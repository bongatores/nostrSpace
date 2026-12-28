import { isTelegramMiniApp } from './telegram.js'

export function getAdsGramBlockId() {
  return String(import.meta?.env?.VITE_ADSGRAM_BLOCK_ID || '').trim()
}

export function isAdsGramAvailable() {
  return Boolean(
    isTelegramMiniApp() &&
      getAdsGramBlockId() &&
      typeof window !== 'undefined' &&
      window.Adsgram
  )
}

export async function showAdsGramRewardedAd({ blockId } = {}) {
  if (!isTelegramMiniApp()) {
    return { ok: false, rewarded: false, reason: 'telegram_only' }
  }
  const resolvedId = String(blockId ?? getAdsGramBlockId()).trim()
  if (!resolvedId) {
    return { ok: false, rewarded: false, reason: 'missing_block_id' }
  }
  if (typeof window === 'undefined' || !window.Adsgram || typeof window.Adsgram.init !== 'function') {
    return { ok: false, rewarded: false, reason: 'adsgram_unavailable' }
  }

  try {
    const controller = window.Adsgram.init({ blockId: resolvedId })
    if (!controller || typeof controller.show !== 'function') {
      return { ok: false, rewarded: false, reason: 'invalid_controller' }
    }
    const result = await controller.show()
    if (result && (result.done === false || result.error === true)) {
      return {
        ok: false,
        rewarded: false,
        reason: result.description || result.state || 'skipped',
      }
    }
    return { ok: true, rewarded: true }
  } catch (err) {
    return {
      ok: false,
      rewarded: false,
      reason: err?.description || err?.message || 'ad_error',
    }
  }
}
