import React, { useEffect, useState, useRef, useCallback } from 'react';
import Phaser from 'phaser';
import { enable3d, Canvas } from '@enable3d/phaser-extension';
import Peer from 'peerjs';
import { MainScene } from './scenes/MainScene';
import { InstructionsModal } from './components/InstructionsModal';
import { GameHUD } from './components/GameHUD';
import { BaseInfoModal } from './components/BaseInfoModal';

function App() {
  const [phaserInitialized, setPhaserInitialized] = useState(false);
  const [peerReady, setPeerReady] = useState(null); // { instance, id }
  const [showInstructions, setShowInstructions] = useState(true);
  const [hudState, setHudState] = useState(null);
  const [inspectedBase, setInspectedBase] = useState(null);

  const gameContainerRef = useRef(null);
  const gameRef = useRef(null);
  const mainSceneRef = useRef(null);

  // Initialize PeerJS once with proper cleanup
  useEffect(() => {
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
        width: window.innerWidth * Math.max(1, window.devicePixelRatio / 2),
        height: window.innerHeight * Math.max(1, window.devicePixelRatio / 2),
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

  // Toggle help modal with 'I' and dismiss base modal with 'Escape'
  useEffect(() => {
    const handleKeyDown = (event) => {
      if (event.key === 'i' || event.key === 'I') {
        event.preventDefault();
        setShowInstructions((prev) => {
          const next = !prev;
          if (next) {
            setInspectedBase(null);
            mainSceneRef.current?.unlockPointer?.();
          }
          return next;
        });
      } else if (event.key === 'Escape') {
        setInspectedBase(null);
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleCloseBaseModal = useCallback(() => {
    setInspectedBase(null);
    mainSceneRef.current?.lockPointer?.();
  }, []);

  const handleCloseInstructions = useCallback(() => {
    setShowInstructions(false);
    mainSceneRef.current?.lockPointer?.();
  }, []);

  const handleOpenHelp = useCallback(() => {
    mainSceneRef.current?.unlockPointer?.();
    setShowInstructions(true);
  }, []);

  const handleConnectNostr = useCallback(() => {
    mainSceneRef.current?.connect?.();
  }, []);

  const handleSpawnWave = useCallback(() => {
    mainSceneRef.current?.spawnTestWave?.(3);
  }, []);

  const handleAction = useCallback((action) => {
    mainSceneRef.current?.uiAction?.(action);
  }, []);

  const handleLockPointer = useCallback(() => {
    mainSceneRef.current?.lockPointer?.();
  }, []);

  const sceneReady = Boolean(hudState?.ready);

  // Menus take the controls. The first launch also undocks the ship.
  useEffect(() => {
    if (!sceneReady) return;
    mainSceneRef.current?.setUiBlocked?.(showInstructions || Boolean(inspectedBase));
  }, [sceneReady, showInstructions, inspectedBase]);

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

      {sceneReady && (
        <GameHUD
          hudState={hudState}
          showInstructions={showInstructions}
          onConnectNostr={handleConnectNostr}
          onSpawnWave={handleSpawnWave}
          onOpenHelp={handleOpenHelp}
          onLockPointer={handleLockPointer}
          onAction={handleAction}
        />
      )}

      {showInstructions && sceneReady && (
        <InstructionsModal
          onClose={handleCloseInstructions}
          onConnectNostr={handleConnectNostr}
          nostrConnected={Boolean(hudState?.connected)}
          connecting={Boolean(hudState?.connecting)}
          ready={sceneReady}
        />
      )}

      {inspectedBase && !showInstructions && (
        <BaseInfoModal
          base={inspectedBase}
          onClose={handleCloseBaseModal}
        />
      )}
    </div>
  );
}

export default App;
