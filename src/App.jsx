import React, { useEffect, useState, useRef, useCallback } from 'react';
import Phaser from 'phaser';
import { enable3d, Canvas } from '@enable3d/phaser-extension';
import Peer from 'peerjs';
import { MainScene } from './scenes/MainScene';
import { LobbyModal } from './components/LobbyModal';
import { GameHUD } from './components/GameHUD';
import { TouchControls } from './components/TouchControls';
import { BaseInfoModal } from './components/BaseInfoModal';
import { ShipUpgradeModal } from './components/ShipUpgradeModal';
import { ZapModal } from './components/ZapModal';
import {
  isTelegramMiniApp,
  initTelegramMiniApp,
  buildLobbyInviteUrl,
  shareTelegramInvite,
} from './utils/telegram';
import { isAdsGramAvailable, showAdsGramRewardedAd } from './utils/adsgram';

function parseInitialJoinCode() {
  if (typeof window === 'undefined') return '';
  try {
    const fromSearch = new URLSearchParams(window.location.search).get('lobby');
    if (fromSearch) return fromSearch.trim();
    const hash = window.location.hash || '';
    const qIdx = hash.indexOf('?');
    if (qIdx !== -1) {
      const fromHash = new URLSearchParams(hash.slice(qIdx + 1)).get('lobby');
      if (fromHash) return fromHash.trim();
    }
  } catch {
    // Ignore malformed URL params
  }
  return '';
}

function App() {
  const isDemoMode =
    typeof window !== 'undefined' &&
    (new URLSearchParams(window.location.search).get('demo') === '1' ||
      window.location.hash.includes('demo=1'));
  const [phaserInitialized, setPhaserInitialized] = useState(false);
  const [peerReady, setPeerReady] = useState(null); // { instance, id }
  const [enteredGame, setEnteredGame] = useState(false);
  const [showLobby, setShowLobby] = useState(true);
  const [lobbies, setLobbies] = useState([]);
  const [loadingLobbies, setLoadingLobbies] = useState(false);
  const [initialJoinCode, setInitialJoinCode] = useState(() => parseInitialJoinCode());
  const [telegramCallsign, setTelegramCallsign] = useState('');
  const [telegramProfile, setTelegramProfile] = useState(null);
  const [adsGramReady, setAdsGramReady] = useState(() => isAdsGramAvailable());
  const [watchingAd, setWatchingAd] = useState(false);
  const [showZapModal, setShowZapModal] = useState(false);
  const [showUpgrades, setShowUpgrades] = useState(false);
  const [hudState, setHudState] = useState(null);
  const [inspectedBase, setInspectedBase] = useState(null);

  const gameContainerRef = useRef(null);
  const gameRef = useRef(null);
  const mainSceneRef = useRef(null);

  // Initialize Telegram Mini App integration on mount
  useEffect(() => {
    const tg = initTelegramMiniApp();
    if (tg?.profile) {
      setTelegramProfile(tg.profile);
    }
    if (tg?.startLobbyId) {
      setInitialJoinCode((prev) => prev || tg.startLobbyId);
    }
    if (tg?.userName) {
      let hasSavedCallsign = false;
      try {
        hasSavedCallsign = Boolean(localStorage.getItem('nostr-callsign'));
      } catch {
        // Ignore storage errors
      }
      if (!hasSavedCallsign) {
        setTelegramCallsign(tg.userName);
      }
    }
  }, []);

  // Detect AdsGram SDK (re-check briefly after async sad.min.js loads)
  useEffect(() => {
    const checkAdsGram = () => {
      if (isAdsGramAvailable()) {
        setAdsGramReady(true);
        return true;
      }
      return false;
    };
    if (checkAdsGram()) return undefined;
    const t1 = setTimeout(checkAdsGram, 600);
    const t2 = setTimeout(checkAdsGram, 1800);
    const t3 = setTimeout(checkAdsGram, 4000);
    window.addEventListener('load', checkAdsGram);
    return () => {
      clearTimeout(t1);
      clearTimeout(t2);
      clearTimeout(t3);
      window.removeEventListener('load', checkAdsGram);
    };
  }, []);

  // Initialize PeerJS once with proper cleanup
  useEffect(() => {
    if (isDemoMode) {
      setPeerReady({ instance: null, id: 'demo_pilot' });
      return undefined;
    }

    const newPeer = new Peer();
    let active = true;

    newPeer.on('open', (id) => {
      if (!active) return;
      setPeerReady({ instance: newPeer, id });
    });

    newPeer.on('error', (err) => {
      console.error('PeerJS error during setup:', err);
      // Still allow game to load offline/solo if PeerJS signaling server fails
      if (active) {
        setPeerReady((prev) => prev || { instance: null, id: `solo_${Date.now()}` });
      }
    });

    return () => {
      active = false;
      if (!newPeer.destroyed) {
        newPeer.destroy();
      }
    };
  }, []);

  // Initialize Phaser + enable3d once PeerJS is ready (or solo fallback)
  useEffect(() => {
    if (phaserInitialized || !peerReady) return;

    const scene = new MainScene({
      peerId: peerReady.id,
      peerJsInstance: peerReady.instance,
      serverId: peerReady.id,
      onHudUpdate: (state) => {
        setHudState(state);
      },
      onInspectBase: (baseInfo) => {
        setInspectedBase(baseInfo);
      },
    });
    mainSceneRef.current = scene;

    const isTouchMobile =
      typeof window !== 'undefined' &&
      ('ontouchstart' in window || navigator.maxTouchPoints > 0) &&
      window.innerWidth < 1024;
    const resolutionScale = isDemoMode
      ? 1
      : isTouchMobile
      ? 0.85
      : Math.max(1, window.devicePixelRatio / 2);

    const config = {
      type: Phaser.WEBGL,
      transparent: true,
      parent: 'game-container',
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH,
        width: Math.round(window.innerWidth * resolutionScale),
        height: Math.round(window.innerHeight * resolutionScale),
      },
      scene,
      ...Canvas({ antialias: !isTouchMobile }),
    };

    enable3d(() => {
      const game = new Phaser.Game(config);
      gameRef.current = game;
      game.events.on('ready', () => {
        const activeScene = game.scene.getScene('MainScene');
        if (activeScene) mainSceneRef.current = activeScene;
      });
      return game;
    }).withPhysics('/lib/ammo');

    setPhaserInitialized(true);
  }, [phaserInitialized, peerReady]);

  const handleRefreshLobbies = useCallback(async () => {
    setLoadingLobbies(true);
    try {
      const list = (await mainSceneRef.current?.fetchLobbies?.()) || [];
      setLobbies(list);
    } catch (err) {
      console.warn('Failed to refresh lobbies:', err);
    } finally {
      setLoadingLobbies(false);
    }
  }, []);

  // Toggle lobby modal with 'I' (only once in game, and not while typing) and dismiss modals with 'Escape'
  useEffect(() => {
    const handleKeyDown = (event) => {
      const tag = event.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || event.target?.isContentEditable) {
        return;
      }
      if ((event.key === 'i' || event.key === 'I') && enteredGame && !showZapModal && !showUpgrades) {
        event.preventDefault();
        setShowLobby((prev) => {
          const next = !prev;
          if (next) {
            setInspectedBase(null);
            mainSceneRef.current?.unlockPointer?.();
          } else {
            mainSceneRef.current?.lockPointer?.();
          }
          return next;
        });
      } else if ((event.key === 'g' || event.key === 'G') && enteredGame && !showLobby && !showZapModal) {
        if (!showUpgrades && !hudState?.upgradeProximity?.allowed) {
          return;
        }
        event.preventDefault();
        setShowUpgrades((prev) => {
          const next = !prev;
          if (next) {
            setInspectedBase(null);
            mainSceneRef.current?.unlockPointer?.();
          } else {
            mainSceneRef.current?.lockPointer?.();
          }
          return next;
        });
      } else if (event.key === 'Escape') {
        if (showUpgrades) {
          setShowUpgrades(false);
          mainSceneRef.current?.lockPointer?.();
        } else if (showZapModal) {
          setShowZapModal(false);
        } else {
          setInspectedBase(null);
        }
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [enteredGame, showLobby, showZapModal, showUpgrades, hudState?.upgradeProximity?.allowed]);

  const handleCloseBaseModal = useCallback(() => {
    setInspectedBase(null);
    mainSceneRef.current?.lockPointer?.();
  }, []);

  const handleCloseLobby = useCallback(() => {
    setShowLobby(false);
    mainSceneRef.current?.lockPointer?.();
  }, []);

  const handleOpenHelp = useCallback(() => {
    mainSceneRef.current?.unlockPointer?.();
    setShowLobby(true);
    handleRefreshLobbies();
  }, [handleRefreshLobbies]);

  const handleCreateLobby = useCallback(async (lobbyName, callsign, useExtension, isPublic = true) => {
    await mainSceneRef.current?.createLobby?.({ name: lobbyName, callsign, useExtension, isPublic });
    setEnteredGame(true);
    setShowLobby(false);
    mainSceneRef.current?.lockPointer?.();
  }, []);

  const handleJoinLobby = useCallback(async (hostPeerId, callsign, useExtension) => {
    await mainSceneRef.current?.joinLobby?.({ hostPeerId, callsign, useExtension });
    setEnteredGame(true);
    setShowLobby(false);
    mainSceneRef.current?.lockPointer?.();
  }, []);

  const handleCopyInvite = useCallback(() => {
    const code = hudState?.lobby?.code || peerReady?.id;
    if (!code) return;
    const inTelegram = isTelegramMiniApp();
    const url = buildLobbyInviteUrl(code, {
      isTelegram: inTelegram,
      botApp: import.meta.env.VITE_TELEGRAM_BOT_APP || '',
      origin: window.location.origin,
      pathname: window.location.pathname,
    });
    if (inTelegram) {
      shareTelegramInvite(url, 'Join my NostrSpace galaxy lobby!');
    }
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    mainSceneRef.current?.emitToast?.(
      inTelegram ? 'Opening Telegram invite share…' : 'Lobby invite link copied!',
      'success'
    );
  }, [hudState?.lobby?.code, peerReady?.id]);

  const handleOpenZap = useCallback(() => {
    mainSceneRef.current?.unlockPointer?.();
    setShowZapModal(true);
  }, []);

  const handleCloseZap = useCallback(() => {
    setShowZapModal(false);
    if (enteredGame && !showLobby && !inspectedBase && !showUpgrades) {
      mainSceneRef.current?.lockPointer?.();
    }
  }, [enteredGame, showLobby, inspectedBase, showUpgrades]);

  const handleOpenUpgrades = useCallback(() => {
    if (!hudState?.upgradeProximity?.allowed) return;
    mainSceneRef.current?.unlockPointer?.();
    setShowUpgrades(true);
  }, [hudState?.upgradeProximity?.allowed]);

  const handleCloseUpgrades = useCallback(() => {
    setShowUpgrades(false);
    if (enteredGame && !showLobby && !inspectedBase && !showZapModal) {
      mainSceneRef.current?.lockPointer?.();
    }
  }, [enteredGame, showLobby, inspectedBase, showZapModal]);

  const handleUpgradeShip = useCallback((trackId) => {
    mainSceneRef.current?.upgradeShip?.(trackId);
  }, []);

  const handleRepairShip = useCallback(() => {
    mainSceneRef.current?.repairShip?.();
  }, []);

  const handleWatchRewardedAd = useCallback(async () => {
    if (watchingAd) return;
    setWatchingAd(true);
    mainSceneRef.current?.unlockPointer?.();
    mainSceneRef.current?.setAudioPausedForAd?.(true);
    try {
      const res = await showAdsGramRewardedAd();
      if (res?.rewarded) {
        mainSceneRef.current?.grantRewardAlloy?.(150, 'AdsGram reward');
      } else if (res?.reason) {
        mainSceneRef.current?.emitToast?.(`Reward ad not completed: ${res.reason}`, 'warning');
      }
    } catch {
      mainSceneRef.current?.emitToast?.('Could not load reward ad right now.', 'warning');
    } finally {
      mainSceneRef.current?.setAudioPausedForAd?.(false);
      setWatchingAd(false);
    }
  }, [watchingAd]);

  const handleConnectNostr = useCallback(() => {
    mainSceneRef.current?.connect?.();
  }, []);

  const handleBroadcastPosition = useCallback(() => {
    mainSceneRef.current?.broadcastPosition?.();
  }, []);

  const handleAction = useCallback((action) => {
    mainSceneRef.current?.uiAction?.(action);
  }, []);

  const handleLockPointer = useCallback(() => {
    mainSceneRef.current?.lockPointer?.();
  }, []);

  const handleToggleMute = useCallback(() => {
    mainSceneRef.current?.toggleMute?.();
  }, []);

  const handleTouchStick = useCallback((x, y) => {
    mainSceneRef.current?.setTouchStick?.(x, y);
  }, []);

  const handleTouchLook = useCallback((dx, dy) => {
    mainSceneRef.current?.addTouchLookDelta?.(dx, dy);
  }, []);

  const handleTouchControl = useCallback((control, value) => {
    mainSceneRef.current?.setTouchControl?.(control, value);
  }, []);

  const sceneReady = Boolean(hudState?.ready);

  // Populate public lobbies automatically once the scene is ready
  useEffect(() => {
    if (!sceneReady || isDemoMode) return;
    handleRefreshLobbies();
  }, [sceneReady, isDemoMode, handleRefreshLobbies]);

  // Menus take the controls; stay docked until a lobby is entered
  useEffect(() => {
    if (!sceneReady || isDemoMode) return;
    mainSceneRef.current?.setUiBlocked?.(
      !enteredGame || showLobby || Boolean(inspectedBase) || showZapModal || showUpgrades
    );
  }, [sceneReady, isDemoMode, enteredGame, showLobby, inspectedBase, showZapModal, showUpgrades]);

  return (
    <div
      id="game-container"
      ref={gameContainerRef}
      className="relative h-screen w-screen overflow-hidden bg-[#030611]"
    >
      {(!phaserInitialized || !sceneReady) && (
        <div className="absolute inset-0 z-[9999] flex flex-col items-center justify-center bg-[#030611] text-white">
          <div className="mb-5 h-12 w-12 animate-spin rounded-full border-2 border-cyan-500/20 border-t-cyan-400" />
          <h2 className="bg-gradient-to-r from-cyan-300 to-violet-300 bg-clip-text text-3xl font-extrabold tracking-tight text-transparent">
            NostrSpace
          </h2>
          <p className="mt-2 text-sm text-slate-400">
            {!phaserInitialized ? 'Opening a channel to other pilots…' : 'Charting the universe from Nostr relays…'}
          </p>
        </div>
      )}

      {!isDemoMode && sceneReady && enteredGame && (
        <>
          {hudState?.touch && !showLobby && !inspectedBase && !showZapModal && !showUpgrades && !hudState?.isRespawning && (
            <TouchControls
              mode={
                hudState?.onFoot?.kind === 'planetTurret'
                  ? 'turret'
                  : hudState?.onFoot?.kind === 'planet'
                  ? 'planet'
                  : hudState?.onFoot
                  ? 'base'
                  : 'space'
              }
              onStickChange={handleTouchStick}
              onLookDelta={handleTouchLook}
              onControlChange={handleTouchControl}
            />
          )}
          <GameHUD
            hudState={hudState}
            showInstructions={showLobby}
            onConnectNostr={handleConnectNostr}
            onBroadcastPosition={handleBroadcastPosition}
            onOpenHelp={handleOpenHelp}
            onToggleMute={handleToggleMute}
            onLockPointer={handleLockPointer}
            onAction={handleAction}
            onCopyInvite={handleCopyInvite}
            onOpenZap={handleOpenZap}
            onOpenUpgrades={handleOpenUpgrades}
            adsGramReady={adsGramReady}
            watchingAd={watchingAd}
            onWatchRewardedAd={handleWatchRewardedAd}
            telegramProfile={telegramProfile}
            currentLobby={hudState?.lobby || null}
          />
        </>
      )}

      {!isDemoMode && showLobby && sceneReady && (
        <LobbyModal
          inGame={enteredGame}
          onClose={enteredGame ? handleCloseLobby : undefined}
          onCreateLobby={handleCreateLobby}
          onJoinLobby={handleJoinLobby}
          onRefreshLobbies={handleRefreshLobbies}
          lobbies={lobbies}
          loadingLobbies={loadingLobbies}
          connecting={Boolean(hudState?.connecting)}
          nostrConnected={Boolean(hudState?.connected)}
          hasNostrExtension={typeof window !== 'undefined' && Boolean(window.nostr)}
          playerName={hudState?.playerName || ''}
          initialCallsign={telegramCallsign}
          telegramProfile={telegramProfile}
          currentLobby={hudState?.lobby || null}
          onCopyInvite={handleCopyInvite}
          onOpenZap={handleOpenZap}
          adsGramReady={adsGramReady}
          watchingAd={watchingAd}
          onWatchRewardedAd={handleWatchRewardedAd}
          alloy={hudState?.alloy ?? null}
          initialJoinCode={initialJoinCode}
          ready={sceneReady}
        />
      )}

      {!isDemoMode && inspectedBase && !showLobby && (
        <BaseInfoModal
          base={inspectedBase}
          onClose={handleCloseBaseModal}
        />
      )}

      {!isDemoMode && showZapModal && (
        <ZapModal onClose={handleCloseZap} />
      )}

      {!isDemoMode && showUpgrades && (
        <ShipUpgradeModal
          upgrades={hudState?.shipUpgrades || []}
          alloy={hudState?.alloy ?? 0}
          hp={hudState?.hp ?? null}
          maxHp={hudState?.maxHp ?? null}
          shipRepair={hudState?.shipRepair || null}
          proximity={hudState?.upgradeProximity || { allowed: false, baseLabel: null, baseType: null }}
          onUpgrade={handleUpgradeShip}
          onRepairShip={handleRepairShip}
          onClose={handleCloseUpgrades}
        />
      )}
    </div>
  );
}

export default App;
