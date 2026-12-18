import React, { useEffect, useState } from 'react';

const initialHud = {
  ready: false,
  connected: false,
  connecting: false,
  playerName: 'Guest Pilot',
  pubkey: null,
  npub: null,
  isEphemeral: false,
  hp: 100,
  maxHp: 100,
  boostEnergy: 100,
  isBoosting: false,
  score: 0,
  kills: 0,
  enemyCount: 0,
  speed: 0,
  position: { x: 0, y: 0, z: 0 },
  nearestEnemyDist: null,
  nearestBaseName: null,
  peerCount: 0,
  isServer: true,
  pointerLocked: false,
  recentNotes: [],
  toast: null,
  damageFlashAt: 0,
  hitMarkerAt: 0,
  invulnerable: false,
  isRespawning: false,
  respawnTimer: 0,
  respawnDuration: 2.8,
  respawnCause: '',
};

export const GameHUD = ({
  hudState,
  showInstructions,
  onConnectNostr,
  onSpawnWave,
  onOpenHelp,
  onLockPointer,
}) => {
  const hud = { ...initialHud, ...(hudState || {}) };
  const [showDamageFlash, setShowDamageFlash] = useState(false);
  const [showHitMarker, setShowHitMarker] = useState(false);
  const [visibleToast, setVisibleToast] = useState(null);

  useEffect(() => {
    if (!hud.damageFlashAt) return;
    setShowDamageFlash(true);
    const t = setTimeout(() => setShowDamageFlash(false), 260);
    return () => clearTimeout(t);
  }, [hud.damageFlashAt]);

  useEffect(() => {
    if (!hud.hitMarkerAt) return;
    setShowHitMarker(true);
    const t = setTimeout(() => setShowHitMarker(false), 160);
    return () => clearTimeout(t);
  }, [hud.hitMarkerAt]);

  useEffect(() => {
    if (!hud.toast) return;
    setVisibleToast(hud.toast);
    const t = setTimeout(() => {
      setVisibleToast((prev) => (prev?.id === hud.toast.id ? null : prev));
    }, 3200);
    return () => clearTimeout(t);
  }, [hud.toast]);

  if (!hud.ready) return null;

  const hpPct = Math.max(0, Math.min(100, (hud.hp / hud.maxHp) * 100));
  const hpColor =
    hpPct > 55 ? 'bg-emerald-400' : hpPct > 25 ? 'bg-amber-400' : 'bg-rose-500';

  const toastStyles = {
    success: 'border-emerald-400/50 bg-emerald-950/80 text-emerald-200',
    error: 'border-rose-400/50 bg-rose-950/85 text-rose-200',
    warning: 'border-amber-400/50 bg-amber-950/80 text-amber-200',
    info: 'border-cyan-400/50 bg-slate-900/85 text-cyan-200',
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-20 select-none overflow-hidden font-sans text-white">
      {/* Damage Vignette Flash */}
      <div
        className={`pointer-events-none fixed inset-0 transition-opacity duration-200 ${
          showDamageFlash ? 'opacity-100' : 'opacity-0'
        }`}
        style={{
          boxShadow: 'inset 0 0 110px 35px rgba(244, 63, 94, 0.55)',
        }}
      />

      {/* Center Reticle / Crosshair */}
      {!showInstructions && !hud.isRespawning && (
        <div className="pointer-events-none fixed inset-0 flex items-center justify-center">
          <div className="relative h-8 w-8">
            <div className="absolute left-1/2 top-0 h-2 w-[2px] -translate-x-1/2 bg-cyan-300/80" />
            <div className="absolute bottom-0 left-1/2 h-2 w-[2px] -translate-x-1/2 bg-cyan-300/80" />
            <div className="absolute left-0 top-1/2 h-[2px] w-2 -translate-y-1/2 bg-cyan-300/80" />
            <div className="absolute right-0 top-1/2 h-[2px] w-2 -translate-y-1/2 bg-cyan-300/80" />
            <div className="absolute left-1/2 top-1/2 h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-300" />
            {showHitMarker && (
              <div className="absolute inset-0 flex items-center justify-center">
                <span className="h-6 w-[2px] rotate-45 bg-amber-300 shadow-[0_0_8px_#fcd34d]" />
                <span className="h-6 w-[2px] -rotate-45 bg-amber-300 shadow-[0_0_8px_#fcd34d]" />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Ship Destroyed / Respawn Countdown Overlay */}
      {hud.isRespawning && (
        <div className="pointer-events-none fixed inset-0 flex items-center justify-center bg-rose-950/20 backdrop-blur-[2px]">
          <div className="w-80 rounded-2xl border border-rose-500/50 bg-slate-950/85 p-5 text-center shadow-[0_0_50px_rgba(244,63,94,0.3)] backdrop-blur-md">
            <div className="text-xs font-bold uppercase tracking-[0.22em] text-rose-400">
              {hud.respawnCause.toLowerCase().includes('black hole')
                ? 'Event Horizon Breached'
                : 'Ship Destroyed'}
            </div>
            <div className="mt-1 text-sm text-slate-300">
              Destroyed by <span className="font-semibold text-white">{hud.respawnCause}</span>
            </div>
            <div className="mt-4 font-mono text-2xl font-extrabold text-cyan-300">
              Respawning in {Math.ceil(hud.respawnTimer)}…
            </div>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-gradient-to-r from-rose-500 to-cyan-400 transition-all duration-100"
                style={{
                  width: `${Math.max(
                    0,
                    Math.min(100, (hud.respawnTimer / (hud.respawnDuration || 2.8)) * 100)
                  )}%`,
                }}
              />
            </div>
          </div>
        </div>
      )}

      {/* Top-Left: Pilot Identity & Connection */}
      <div className="pointer-events-auto fixed left-4 top-4 flex flex-col gap-2">
        <div className="flex items-center gap-3 rounded-xl border border-cyan-500/25 bg-slate-950/75 px-3.5 py-2 backdrop-blur-md">
          <div
            className={`h-2.5 w-2.5 rounded-full ${
              hud.connected
                ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                : hud.connecting
                ? 'animate-pulse bg-amber-400'
                : 'bg-slate-400'
            }`}
          />
          <div className="leading-tight">
            <div className="text-xs font-semibold tracking-wide text-cyan-100">
              {hud.playerName}
            </div>
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              {hud.connected
                ? hud.isEphemeral
                  ? 'Nostr Ephemeral Key'
                  : 'Nostr Connected'
                : 'Guest Pilot'}
              {' • '}
              {hud.peerCount} {hud.peerCount === 1 ? 'Peer' : 'Peers'}
            </div>
          </div>
          {!hud.connected && (
            <button
              onClick={onConnectNostr}
              disabled={hud.connecting}
              className="ml-2 cursor-pointer rounded-lg border border-cyan-400/50 bg-cyan-500/20 px-2.5 py-1 text-[11px] font-semibold text-cyan-200 transition hover:bg-cyan-500/35 disabled:opacity-50"
            >
              {hud.connecting ? 'Connecting…' : 'Connect [C]'}
            </button>
          )}
        </div>

        {/* Click to resume flight prompt when unlocked */}
        {!showInstructions && !hud.pointerLocked && (
          <button
            onClick={onLockPointer}
            className="w-fit cursor-pointer rounded-lg border border-white/15 bg-slate-950/70 px-3 py-1.5 text-[11px] font-medium text-slate-200 backdrop-blur-md transition hover:border-cyan-400/40 hover:text-cyan-200"
          >
            Click to lock mouse aim
          </button>
        )}
      </div>

      {/* Top-Right: Combat Telemetry */}
      <div className="pointer-events-auto fixed right-4 top-4 flex flex-col items-end gap-2">
        <div className="flex items-center gap-4 rounded-xl border border-cyan-500/25 bg-slate-950/75 px-4 py-2 backdrop-blur-md">
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              Score
            </div>
            <div className="font-mono text-lg font-bold leading-none text-cyan-300">
              {hud.score}
            </div>
          </div>
          <div className="h-7 w-px bg-white/10" />
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              Kills
            </div>
            <div className="font-mono text-lg font-bold leading-none text-emerald-300">
              {hud.kills}
            </div>
          </div>
          <div className="h-7 w-px bg-white/10" />
          <div className="text-right">
            <div className="text-[10px] uppercase tracking-wider text-slate-400">
              Hostiles
            </div>
            <div
              className={`font-mono text-lg font-bold leading-none ${
                hud.enemyCount > 0 ? 'text-rose-400' : 'text-slate-300'
              }`}
            >
              {hud.enemyCount}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {hud.nearestEnemyDist !== null && (
            <div className="rounded-lg border border-rose-500/35 bg-rose-950/70 px-2.5 py-1 font-mono text-[11px] text-rose-200 backdrop-blur-md">
              Nearest Bogey: {hud.nearestEnemyDist}m
            </div>
          )}
          <button
            onClick={onSpawnWave}
            className="cursor-pointer rounded-lg border border-amber-400/45 bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-200 backdrop-blur-md transition hover:bg-amber-500/35"
          >
            + Test Wave [X]
          </button>
          <button
            onClick={onOpenHelp}
            className="cursor-pointer rounded-lg border border-white/20 bg-slate-950/70 px-2.5 py-1 text-[11px] font-semibold text-slate-200 backdrop-blur-md transition hover:border-cyan-400/40"
          >
            Help [I]
          </button>
        </div>
      </div>

      {/* Transient Toast Banner */}
      {visibleToast && (
        <div className="pointer-events-none fixed left-1/2 top-5 -translate-x-1/2">
          <div
            className={`rounded-xl border px-4 py-2 text-xs font-semibold shadow-lg backdrop-blur-md ${
              toastStyles[visibleToast.type] || toastStyles.info
            }`}
          >
            {visibleToast.message}
          </div>
        </div>
      )}

      {/* Nearby Base Inspect Prompt */}
      {hud.nearestBaseName && !showInstructions && (
        <div className="pointer-events-none fixed left-1/2 top-20 -translate-x-1/2">
          <div className="rounded-lg border border-violet-400/50 bg-violet-950/80 px-3.5 py-1.5 text-xs font-medium text-violet-100 backdrop-blur-md">
            Press <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono">E</kbd> to inspect{' '}
            <span className="font-semibold text-white">{hud.nearestBaseName}</span>&apos;s base
          </div>
        </div>
      )}

      {/* Bottom-Left: Hull / Shield & Boost Bars */}
      <div className="pointer-events-none fixed bottom-4 left-4 w-64 rounded-xl border border-cyan-500/25 bg-slate-950/75 p-3 backdrop-blur-md">
        <div className="mb-1 flex items-center justify-between text-[11px]">
          <span className="font-semibold uppercase tracking-wider text-slate-300">
            Hull / Shields
            {hud.invulnerable && (
              <span className="ml-1.5 text-cyan-300">(SHIELDED)</span>
            )}
          </span>
          <span className="font-mono font-bold text-white">
            {hud.hp}/{hud.maxHp}
          </span>
        </div>
        <div className="mb-2.5 h-2.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full transition-all duration-150 ${hpColor}`}
            style={{ width: `${hpPct}%` }}
          />
        </div>

        <div className="mb-1 flex items-center justify-between text-[10px]">
          <span className="uppercase tracking-wider text-slate-400">
            Afterburner [Shift]
            {hud.isBoosting && (
              <span className="ml-1.5 font-semibold text-cyan-300">ACTIVE</span>
            )}
          </span>
          <span className="font-mono text-cyan-300">{hud.boostEnergy}%</span>
        </div>
        <div className="mb-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
          <div
            className={`h-full transition-all duration-100 ${
              hud.isBoosting
                ? 'bg-sky-300 shadow-[0_0_10px_#7dd3fc]'
                : 'bg-cyan-400'
            }`}
            style={{ width: `${hud.boostEnergy}%` }}
          />
        </div>

        <div className="flex items-center justify-between font-mono text-[10px] text-slate-400">
          <span>SPD {hud.speed} u/s</span>
          <span>
            {hud.position.x}, {hud.position.y}, {hud.position.z}
          </span>
        </div>
      </div>

      {/* Bottom-Right: Live Kind 1 Transmission Feed */}
      {hud.recentNotes.length > 0 && (
        <div className="pointer-events-none fixed bottom-4 right-4 hidden w-72 flex-col gap-1.5 sm:flex">
          <div className="text-right text-[10px] font-semibold uppercase tracking-wider text-rose-300/80">
            Incoming Kind 1 Signals
          </div>
          {hud.recentNotes.slice(0, 3).map((note) => (
            <div
              key={note.id}
              className="rounded-lg border border-rose-500/25 bg-slate-950/75 px-3 py-1.5 backdrop-blur-md"
            >
              <div className="font-mono text-[10px] font-semibold text-rose-300">
                {note.author}
              </div>
              <div className="truncate text-[11px] text-slate-200">
                {note.content}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Bottom-Center: Compact Key Hints */}
      {!showInstructions && (
        <div className="pointer-events-none fixed bottom-4 left-1/2 hidden -translate-x-1/2 items-center gap-3 rounded-xl border border-white/10 bg-slate-950/65 px-3.5 py-1.5 text-[11px] text-slate-300 backdrop-blur-md lg:flex">
          <span>
            <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] text-white">WASD</kbd> Fly
          </span>
          <span>
            <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] text-white">Shift</kbd> Boost
          </span>
          <span>
            <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] text-white">Space / Click</kbd> Fire
          </span>
          <span>
            <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] text-white">X</kbd> Wave
          </span>
          {hud.connected && (
            <span>
              <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] text-white">O</kbd> Occupy
            </span>
          )}
          <span>
            <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[10px] text-white">I</kbd> Help
          </span>
        </div>
      )}
    </div>
  );
};
