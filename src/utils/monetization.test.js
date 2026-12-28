import test from 'node:test'
import assert from 'node:assert/strict'

import {
  parseTelegramStartLobby,
  buildLobbyInviteUrl,
  isTelegramMobile,
  getTelegramProfile,
  getNostrSafeHostName,
} from './telegram.js'
import { isAdsGramAvailable, showAdsGramRewardedAd } from './adsgram.js'

test('parseTelegramStartLobby extracts peerId from lobby_<peerId>', () => {
  assert.equal(parseTelegramStartLobby('lobby_abc123'), 'abc123')
  assert.equal(parseTelegramStartLobby('  lobby_peer-42_xyz  '), 'peer-42_xyz')
  assert.equal(parseTelegramStartLobby('lobby_peer%20id'), 'peer id')
  assert.equal(parseTelegramStartLobby('lobby_'), '')
  assert.equal(parseTelegramStartLobby('room_abc123'), '')
  assert.equal(parseTelegramStartLobby(''), '')
  assert.equal(parseTelegramStartLobby(null), '')
  assert.equal(parseTelegramStartLobby(undefined), '')
})

test('buildLobbyInviteUrl builds Telegram deep link when inside Telegram with botApp', () => {
  const url = buildLobbyInviteUrl('peer-99', {
    isTelegram: true,
    botApp: '/NostrSpaceBot/play/',
    origin: 'https://nostr-space.vercel.app',
    pathname: '/',
  })
  assert.equal(url, 'https://t.me/NostrSpaceBot/play?startapp=lobby_peer-99')
})

test('buildLobbyInviteUrl builds standard web URL outside Telegram or without botApp', () => {
  const webUrl = buildLobbyInviteUrl('peer 99', {
    isTelegram: false,
    botApp: 'NostrSpaceBot/play',
    origin: 'https://nostr-space.vercel.app',
    pathname: '/game/',
  })
  assert.equal(webUrl, 'https://nostr-space.vercel.app/game/#/?lobby=peer%2099')

  const fallbackUrl = buildLobbyInviteUrl('peer-77', {
    isTelegram: true,
    botApp: '',
    origin: 'https://nostr-space.vercel.app',
    pathname: '/',
  })
  assert.equal(fallbackUrl, 'https://nostr-space.vercel.app/#/?lobby=peer-77')
})

test('getTelegramProfile extracts local Telegram profile and getNostrSafeHostName redacts it from Nostr relays', () => {
  const originalWindow = globalThis.window
  try {
    assert.equal(getTelegramProfile(), null)

    globalThis.window = {
      Telegram: {
        WebApp: {
          initData: 'user=1',
          initDataUnsafe: {
            user: {
              first_name: 'Henrique',
              last_name: 'Silva',
              username: 'henrique_tg',
              photo_url: 'https://t.me/i/userpic/320/avatar.jpg',
            },
          },
        },
      },
    }

    assert.deepEqual(getTelegramProfile(), {
      name: 'Henrique Silva',
      username: 'henrique_tg',
      photoUrl: 'https://t.me/i/userpic/320/avatar.jpg',
    })

    // On Telegram, Nostr relay hostName must NEVER contain Telegram name or username
    const safeTgName = getNostrSafeHostName('Henrique Silva', 'abcdef1234567890', true)
    assert.equal(safeTgName, 'Pilot-abcdef')
    assert.equal(safeTgName.includes('Henrique'), false)

    // Outside Telegram, regular Nostr callsign is preserved
    assert.equal(getNostrSafeHostName('StarLord', 'abcdef1234567890', false), 'StarLord')
  } finally {
    if (originalWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = originalWindow
    }
  }
})

test('isTelegramMobile allows only mobile Telegram clients and rejects desktop/web', () => {
  const originalWindow = globalThis.window
  try {
    assert.equal(isTelegramMobile(), false)

    for (const platform of ['android', 'android_x', 'ios']) {
      globalThis.window = { Telegram: { WebApp: { initData: 'user=1', platform } } }
      assert.equal(isTelegramMobile(), true, `expected ${platform} to be mobile Telegram`)
    }

    for (const platform of ['tdesktop', 'macos', 'web', 'weba', 'webk', 'unigram']) {
      globalThis.window = { Telegram: { WebApp: { initData: 'user=1', platform } } }
      assert.equal(isTelegramMobile(), false, `expected ${platform} to be rejected`)
    }

    // Outside Telegram (no initData), even if platform says android
    globalThis.window = { Telegram: { WebApp: { initData: '', platform: 'android' } } }
    assert.equal(isTelegramMobile(), false)
  } finally {
    if (originalWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = originalWindow
    }
  }
})

test('isAdsGramAvailable and showAdsGramRewardedAd require Telegram (mobile or desktop) and fail safely outside Telegram', async () => {
  assert.equal(isAdsGramAvailable(), false)

  const noTelegramResult = await showAdsGramRewardedAd({ blockId: '12345' })
  assert.equal(noTelegramResult.ok, false)
  assert.equal(noTelegramResult.rewarded, false)
  assert.equal(noTelegramResult.reason, 'telegram_only')

  const originalWindow = globalThis.window
  try {
    // Telegram Desktop works when Adsgram SDK is present
    globalThis.window = {
      Telegram: { WebApp: { initData: 'user=1', platform: 'tdesktop' } },
      Adsgram: { init: () => ({ show: async () => ({ done: true }) }) },
    }
    const desktopResult = await showAdsGramRewardedAd({ blockId: '12345' })
    assert.deepEqual(desktopResult, { ok: true, rewarded: true })

    // Outside Telegram (no initData) is rejected even if Adsgram global exists
    globalThis.window = {
      Telegram: { WebApp: { initData: '', platform: 'web' } },
      Adsgram: { init: () => ({ show: async () => ({ done: true }) }) },
    }
    assert.equal(isAdsGramAvailable(), false)
    const outsideResult = await showAdsGramRewardedAd({ blockId: '12345' })
    assert.equal(outsideResult.ok, false)
    assert.equal(outsideResult.reason, 'telegram_only')

    globalThis.window = {
      Telegram: { WebApp: { initData: 'user=1', platform: 'android' } },
    }
    const noSdkResult = await showAdsGramRewardedAd({ blockId: '12345' })
    assert.equal(noSdkResult.ok, false)
    assert.equal(noSdkResult.rewarded, false)
    assert.equal(noSdkResult.reason, 'adsgram_unavailable')
  } finally {
    if (originalWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = originalWindow
    }
  }
})

test('showAdsGramRewardedAd handles resolved, skipped, and rejected controller responses on Telegram mobile', async () => {
  const originalWindow = globalThis.window
  const mobileTelegram = { WebApp: { initData: 'user=1', platform: 'ios' } }
  try {
    globalThis.window = {
      Telegram: mobileTelegram,
      Adsgram: {
        init: ({ blockId }) => {
          assert.equal(blockId, 'block-1')
          return {
            show: async () => ({ done: true }),
          }
        },
      },
    }
    const okRes = await showAdsGramRewardedAd({ blockId: 'block-1' })
    assert.deepEqual(okRes, { ok: true, rewarded: true })

    globalThis.window = {
      Telegram: mobileTelegram,
      Adsgram: {
        init: () => ({
          show: async () => ({ done: false, description: 'User skipped ad' }),
        }),
      },
    }
    const skipRes = await showAdsGramRewardedAd({ blockId: 'block-1' })
    assert.deepEqual(skipRes, { ok: false, rewarded: false, reason: 'User skipped ad' })

    globalThis.window = {
      Telegram: mobileTelegram,
      Adsgram: {
        init: () => ({
          show: async () => {
            throw { description: 'Ad load failed' }
          },
        }),
      },
    }
    const errRes = await showAdsGramRewardedAd({ blockId: 'block-1' })
    assert.deepEqual(errRes, { ok: false, rewarded: false, reason: 'Ad load failed' })
  } finally {
    if (originalWindow === undefined) {
      delete globalThis.window
    } else {
      globalThis.window = originalWindow
    }
  }
})
