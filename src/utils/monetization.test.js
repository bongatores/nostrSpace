import test from 'node:test'
import assert from 'node:assert/strict'

import { parseTelegramStartLobby, buildLobbyInviteUrl } from './telegram.js'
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

test('isAdsGramAvailable and showAdsGramRewardedAd fail safely in Node', async () => {
  assert.equal(isAdsGramAvailable(), false)

  const noBlockResult = await showAdsGramRewardedAd()
  assert.equal(noBlockResult.ok, false)
  assert.equal(noBlockResult.rewarded, false)
  assert.equal(typeof noBlockResult.reason, 'string')

  const noWindowResult = await showAdsGramRewardedAd({ blockId: '12345' })
  assert.equal(noWindowResult.ok, false)
  assert.equal(noWindowResult.rewarded, false)
  assert.equal(noWindowResult.reason, 'adsgram_unavailable')
})

test('showAdsGramRewardedAd handles resolved, skipped, and rejected controller responses', async () => {
  const originalWindow = globalThis.window
  try {
    globalThis.window = {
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
      Adsgram: {
        init: () => ({
          show: async () => ({ done: false, description: 'User skipped ad' }),
        }),
      },
    }
    const skipRes = await showAdsGramRewardedAd({ blockId: 'block-1' })
    assert.deepEqual(skipRes, { ok: false, rewarded: false, reason: 'User skipped ad' })

    globalThis.window = {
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
