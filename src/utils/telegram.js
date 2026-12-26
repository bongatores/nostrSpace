const TELEGRAM_MOBILE_PLATFORMS = new Set(['android', 'android_x', 'ios'])
const TELEGRAM_DESKTOP_PLATFORMS = new Set(['tdesktop', 'macos', 'web', 'weba', 'webk', 'unigram'])

export function isTelegramMiniApp() {
  return typeof window !== 'undefined' && Boolean(window.Telegram?.WebApp?.initData)
}

export function isTelegramMobile() {
  if (!isTelegramMiniApp()) return false
  const platform = String(window.Telegram?.WebApp?.platform || '').trim().toLowerCase()
  if (TELEGRAM_MOBILE_PLATFORMS.has(platform)) return true
  if (TELEGRAM_DESKTOP_PLATFORMS.has(platform)) return false
  const ua = typeof navigator !== 'undefined' ? String(navigator.userAgent || '') : ''
  return /Android|iPhone|iPad|iPod|Mobile/i.test(ua)
}

export function getTelegramUserName() {
  if (typeof window === 'undefined') return ''
  const user = window.Telegram?.WebApp?.initDataUnsafe?.user
  if (!user) return ''
  const fullName = [user.first_name, user.last_name].filter(Boolean).join(' ').trim()
  if (fullName) return fullName
  return String(user.username || '').trim()
}

export function getTelegramProfile() {
  if (!isTelegramMiniApp()) return null
  const user = window.Telegram?.WebApp?.initDataUnsafe?.user
  if (!user) return null
  const name = getTelegramUserName() || 'Telegram Pilot'
  const username = String(user.username || '').trim()
  const rawPhoto = typeof user.photo_url === 'string' ? user.photo_url.trim() : ''
  const photoUrl = /^https:\/\//i.test(rawPhoto) ? rawPhoto : ''
  return { name, username, photoUrl }
}

/**
 * Returns a relay-safe host display name for Nostr announcements.
 * On Telegram, never leaks the player's Telegram name/username to public Nostr relays.
 */
export function getNostrSafeHostName(playerName, pubkey, isTelegram = isTelegramMiniApp()) {
  if (!isTelegram) {
    return String(playerName || '').trim() || 'Pilot'
  }
  const suffix = String(pubkey || '').replace(/[^a-f0-9]/gi, '').slice(0, 6)
  return suffix ? `Pilot-${suffix}` : 'Space Pilot'
}

export function parseTelegramStartLobby(startParam) {
  if (typeof startParam !== 'string') return ''
  const trimmed = startParam.trim()
  if (!trimmed.startsWith('lobby_')) return ''
  const rawId = trimmed.slice('lobby_'.length).trim()
  if (!rawId) return ''
  try {
    return decodeURIComponent(rawId)
  } catch {
    return rawId
  }
}

export function getTelegramStartLobby() {
  if (typeof window === 'undefined') return ''
  const startParam = window.Telegram?.WebApp?.initDataUnsafe?.start_param
  return parseTelegramStartLobby(startParam)
}

export function initTelegramMiniApp() {
  const webApp = typeof window !== 'undefined' ? window.Telegram?.WebApp : null
  if (webApp) {
    try {
      webApp.ready?.()
    } catch {
      // Ignore unsupported WebApp method errors
    }
    try {
      webApp.expand?.()
    } catch {
      // Ignore unsupported WebApp method errors
    }
    try {
      webApp.disableVerticalSwipes?.()
    } catch {
      // Ignore unsupported WebApp method errors
    }
    try {
      webApp.setHeaderColor?.('#030611')
    } catch {
      // Ignore unsupported WebApp method errors
    }
    try {
      webApp.setBackgroundColor?.('#030611')
    } catch {
      // Ignore unsupported WebApp method errors
    }
  }

  return {
    isTelegram: isTelegramMiniApp(),
    userName: getTelegramUserName(),
    profile: getTelegramProfile(),
    startLobbyId: getTelegramStartLobby(),
  }
}

export function buildLobbyInviteUrl(peerId, options = {}) {
  const {
    isTelegram = isTelegramMiniApp(),
    botApp = String(import.meta?.env?.VITE_TELEGRAM_BOT_APP || '').trim(),
    origin = typeof window !== 'undefined' ? window.location.origin : '',
    pathname = typeof window !== 'undefined' ? window.location.pathname : '/',
  } = options

  const encodedPeerId = encodeURIComponent(String(peerId || '').trim())
  const normalizedBotApp = String(botApp || '').trim().replace(/^\/+|\/+$/g, '')

  if (isTelegram && normalizedBotApp) {
    return `https://t.me/${normalizedBotApp}?startapp=lobby_${encodedPeerId}`
  }

  return `${origin}${pathname}#/?lobby=${encodedPeerId}`
}

export async function shareTelegramInvite(url, text = '') {
  const shareUrl = `https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text)}`
  if (isTelegramMiniApp() && typeof window !== 'undefined' && typeof window.Telegram?.WebApp?.openTelegramLink === 'function') {
    try {
      window.Telegram.WebApp.openTelegramLink(shareUrl)
      return true
    } catch {
      // Fall through to clipboard copy
    }
  }

  if (typeof navigator !== 'undefined' && typeof navigator.clipboard?.writeText === 'function') {
    try {
      await navigator.clipboard.writeText(url)
      return true
    } catch {
      return false
    }
  }

  return false
}
