import React, { useEffect, useState, useRef, useCallback } from 'react';
import Phaser from 'phaser';
import { enable3d, Canvas } from '@enable3d/phaser-extension';
import Peer from 'peerjs';
import { MainScene } from './scenes/MainScene';
import { LobbyModal } from './components/LobbyModal';
import { GameHUD } from './components/GameHUD';
import { BaseInfoModal } from './components/BaseInfoModal';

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
  const [initialJoinCode] = useState(() => parseInitialJoinCode());
  const [hudState, setHudState] = useState(null);
  const [inspectedBase, setInspectedBase] = useState(null);

  const gameContainerRef = useRef(null);
  const gameRef = useRef(null);
  const mainSceneRef = useRef(null);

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

    const config = {
      type: Phaser.WEBGL,
      transparent: true,
      parent: 'game-container',
      scale: {
        mode: Phaser.Scale.FIT,
        autoCenter: Phaser.Scale.CENTER_BOTH,
        width: isDemoMode
          ? window.innerWidth
          : window.innerWidth * Math.max(1, window.devicePixelRatio / 2),
        height: isDemoMode
          ? window.innerHeight
          : window.innerHeight * Math.max(1, window.devicePixelRatio / 2),
      },
      scene,
      ...Canvas({ antialias: true }),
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

  // Toggle lobby modal with 'I' (only once in game, and not while typing) and dismiss base modal with 'Escape'
  useEffect(() => {
    const handleKeyDown = (event) => {
      const tag = event.target?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || event.target?.isContentEditable) {
        return;
      }
      if ((event.key === 'i' || event.key === 'I') && enteredGame) {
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
      } else if (event.key === 'Escape') {
        setInspectedBase(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [enteredGame]);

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

  const handleCreateLobby = useCallback(async (lobbyName, callsign, useExtension) => {
    await mainSceneRef.current?.createLobby?.({ name: lobbyName, callsign, useExtension });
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
    const url = `${window.location.origin}${window.location.pathname}#/?lobby=${encodeURIComponent(code)}`;
    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(url).catch(() => {});
    }
    mainSceneRef.current?.emitToast?.('Lobby invite link copied!', 'success');
  }, [hudState?.lobby?.code, peerReady?.id]);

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

  const sceneReady = Boolean(hudState?.ready);

  // Populate public lobbies automatically once the scene is ready
  useEffect(() => {
    if (!sceneReady || isDemoMode) return;
    handleRefreshLobbies();
  }, [sceneReady, isDemoMode, handleRefreshLobbies]);

  // Menus take the controls; stay docked until a lobby is entered
  useEffect(() => {
    if (!sceneReady || isDemoMode) return;
    mainSceneRef.current?.setUiBlocked?.(!enteredGame || showLobby || Boolean(inspectedBase));
  }, [sceneReady, isDemoMode, enteredGame, showLobby, inspectedBase]);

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
          currentLobby={hudState?.lobby || null}
        />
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
          currentLobby={hudState?.lobby || null}
          onCopyInvite={handleCopyInvite}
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
    </div>
  );
}

export default App;
