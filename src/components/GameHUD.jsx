import React, { useEffect, useState } from 'react';
import { Action, Alloy, BaseHUD } from './BaseHUD';
import { Radar } from './Radar';

function useIsNarrow(breakpoint = 768) {
  const [narrow, setNarrow] = useState(
    () => typeof window !== 'undefined' && window.innerWidth < breakpoint
  );
  useEffect(() => {
    if (typeof window === 'undefined') return undefined;
    const onResize = () => setNarrow(window.innerWidth < breakpoint);
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, [breakpoint]);
  return narrow;
}

const initialHud = {
  ready: false,
  connected: false,
  connecting: false,
  playerName: 'Guest Pilot',
  isEphemeral: false,
  hp: 100,
  maxHp: 100,
  boostEnergy: 100,
  isBoosting: false,
  score: 0,
  kills: 0,
  enemyCount: 0,
  citadel: null,
  speed: 0,
  position: { x: 0, y: 0, z: 0 },
  nearestEnemyDist: null,
  nearestBase: null,
  nearPlanet: null,
  gravityWell: null,
  hasBase: false,
  occupying: false,
  alloy: 0,
  beaconActive: false,
  spaceBaseCost: 100,
  planetBaseCost: 300,
  planetGarrisonCost: 50,
  onFoot: null,
  pilotCount: 1,
  lobby: null,
  pilots: [],
  pointerLocked: false,
  recentNotes: [],
  toast: null,
  damageFlashAt: 0,
  hitMarkerAt: 0,
  invulnerable: false,
  isRespawning: false,
  respawnTimer: 0,
  respawnDuration: 10,
  respawnCause: '',
  contacts: [],
  threats: [],
  lockedBy: 0,
  rim: null,
  rimDistance: null,
  edge: 0,
  dilation: 1,
  touch: false,
  muted: false,
  dockedAtBase: null,
};

const PANEL_DESKTOP = 'rounded-xl border border-white/10 bg-slate-950/70 backdrop-blur-md';
const PANEL_TOUCH = 'rounded-lg border border-white/15 bg-slate-950/80';

const Key = ({ children }) => (
  <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[11px] text-white">{children}</kbd>
);

const Stat = ({ label, value, tone = 'text-white', compact = false }) => (
  <div className="text-right">
    <div className={compact ? 'text-[9px] text-slate-400' : 'text-[11px] text-slate-400'}>{label}</div>
    <div
      className={`font-mono font-bold leading-none tabular-nums ${
        compact ? 'text-xs' : 'text-lg'
      } ${tone}`}
    >
      {value}
    </div>
  </div>
);

const Meter = ({ label, note, value, pct, color, thick, compact = false }) => (
  <div>
    <div className={`flex items-center justify-between ${compact ? 'mb-0.5 text-[10px]' : 'mb-1 text-xs'}`}>
      <span className="text-slate-300">
        {label}
        {note && !compact && <span className="ml-1.5 font-semibold text-cyan-300">{note}</span>}
      </span>
      <span className="font-mono font-semibold tabular-nums text-white">{value}</span>
    </div>
    <div
      className={`w-full overflow-hidden rounded-full bg-slate-800 ${
        compact ? 'h-1.5' : thick ? 'h-2.5' : 'h-1.5'
      }`}
    >
      <div
        className={`h-full transition-[width] duration-150 ${color}`}
        style={{ width: `${Math.max(0, Math.min(100, pct))}%` }}
      />
    </div>
  </div>
);

const TOAST_STYLES = {
  success: 'border-emerald-400/50 bg-emerald-950/80 text-emerald-200',
  error: 'border-rose-400/50 bg-rose-950/85 text-rose-200',
  warning: 'border-amber-400/50 bg-amber-950/80 text-amber-200',
  info: 'border-cyan-400/50 bg-slate-900/85 text-cyan-200',
};

/** True for `ms` after `stamp` changes. */
function useFlash(stamp, ms) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!stamp) return undefined;
    setOn(true);
    const t = setTimeout(() => setOn(false), ms);
    return () => clearTimeout(t);
  }, [stamp, ms]);
  return on;
}

export const GameHUD = ({
  hudState,
  showInstructions,
  onConnectNostr,
  onBroadcastPosition,
  onOpenHelp,
  onToggleMute,
  onLockPointer,
  onAction,
  onCopyInvite,
  onOpenZap,
  onOpenUpgrades,
  adsGramReady = false,
  watchingAd = false,
  onWatchRewardedAd,
  telegramProfile = null,
  currentLobby,
}) => {
  const hud = { ...initialHud, ...(hudState || {}) };
  const isNarrow = useIsNarrow(768);
  const compact = Boolean(hud.touch || isNarrow);
  const showDamageFlash = useFlash(hud.damageFlashAt, 260);
  const showHitMarker = useFlash(hud.hitMarkerAt, 160);
  const showToast = useFlash(hud.toast?.id, 3200);
  const [copiedInvite, setCopiedInvite] = useState(false);

  if (!hud.ready) return null;

  const active = !showInstructions && !hud.isRespawning;
  const flying = active && !hud.onFoot;
  const aiming = active && (!hud.onFoot || hud.onFoot.kind === 'planet' || hud.onFoot.kind === 'planetTurret');
  const showRadar = !hud.onFoot || hud.onFoot.kind === 'planet' || hud.onFoot.kind === 'planetTurret';
  const lobbyInfo = hud.lobby || currentLobby;
  const near = hud.nearestBase;
  const hpPct = (hud.hp / hud.maxHp) * 100;
  const hpColor = hpPct > 55 ? 'bg-emerald-400' : hpPct > 25 ? 'bg-amber-400' : 'bg-rose-500';
  const PANEL = compact ? PANEL_TOUCH : PANEL_DESKTOP;
  const tgProfile = telegramProfile || hud.telegramProfile || null;
  const status = tgProfile
    ? 'Telegram Pilot'
    : hud.connected
    ? hud.isEphemeral
      ? 'Temporary Nostr key'
      : 'Nostr connected'
    : 'Not signed in';

  const handleCopyInvite = () => {
    onCopyInvite?.();
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 1800);
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-20 select-none overflow-hidden font-sans text-white">
      {/* Damage vignette */}
      <div
        className={`fixed inset-0 transition-opacity duration-200 ${showDamageFlash ? 'opacity-100' : 'opacity-0'}`}
        style={{ boxShadow: 'inset 0 0 110px 35px rgba(244, 63, 94, 0.55)' }}
      />

      {/* Reticle, with arrows toward attackers outside the view */}
      {aiming && (
        <div className="fixed inset-0 flex items-center justify-center">
          <div className="relative h-8 w-8">
            <div className="absolute left-1/2 top-0 h-2 w-[2px] -translate-x-1/2 bg-cyan-300/80" />
            <div className="absolute bottom-0 left-1/2 h-2 w-[2px] -translate-x-1/2 bg-cyan-300/80" />
            <div className="absolute left-0 top-1/2 h-[2px] w-2 -translate-y-1/2 bg-cyan-300/80" />
            <div className="absolute right-0 top-1/2 h-[2px] w-2 -translate-y-1/2 bg-cyan-300/80" />
            <div className="absolute left-1/2 top-1/2 h-1 w-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-cyan-300" />
            {showHitMarker && (
              <>
                <span className="absolute left-1/2 top-1/2 h-7 w-[2px] -translate-x-1/2 -translate-y-1/2 rotate-45 bg-amber-300" />
                <span className="absolute left-1/2 top-1/2 h-7 w-[2px] -translate-x-1/2 -translate-y-1/2 -rotate-45 bg-amber-300" />
              </>
            )}
            {hud.threats.map((t) => (
              <div
                key={t.id}
                className="absolute left-1/2 top-1/2"
                style={{ transform: `rotate(${t.angle}deg) translateY(-92px)` }}
              >
                <svg width="22" height="14" viewBox="0 0 22 14" className="-ml-[11px]">
                  <path d="M11 0 L22 14 L11 9.5 L0 14 Z" fill="#fb4d6d" />
                </svg>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Top centre: one stack, cleanly below top bars on compact/mobile viewports */}
      <div
        className={`fixed left-1/2 flex w-max max-w-[92vw] -translate-x-1/2 flex-col items-center gap-1 text-center ${
          compact ? 'top-[146px]' : 'top-4 gap-1.5'
        }`}
      >
        {active && hud.citadel && (
          <div
            className={`w-64 max-w-[88vw] rounded-lg border ${
              hud.citadel.cityDestroyed
                ? 'border-emerald-400/60 bg-emerald-950/85 text-emerald-100'
                : 'border-rose-500/65 bg-slate-950/85 text-rose-100'
            } ${compact ? 'px-2.5 py-1' : 'px-3.5 py-1.5'}`}
          >
            <div className={`flex items-center justify-between gap-2 font-bold ${compact ? 'text-[10px]' : 'text-xs'}`}>
              <span>{hud.citadel.cityDestroyed ? '✓ Brimstone Citadel Cleared' : '🏰 Brimstone Citadel'}</span>
              <span className="font-mono text-rose-300">
                {hud.citadel.aliveCount}/{hud.citadel.totalStructures}
              </span>
            </div>
            {!hud.citadel.cityDestroyed && (
              <>
                <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className="h-full bg-gradient-to-r from-rose-500 to-amber-400 transition-[width] duration-150"
                    style={{
                      width: `${Math.max(
                        0,
                        Math.min(100, (hud.citadel.coreHp / Math.max(1, hud.citadel.coreMaxHp)) * 100)
                      )}%`,
                    }}
                  />
                </div>
                <div className={`mt-0.5 flex items-center justify-between font-mono text-slate-300 ${compact ? 'text-[9px]' : 'text-[10px]'}`}>
                  <span>
                    {hud.citadel.generatorsAlive > 0
                      ? `⚡ ${hud.citadel.generatorsAlive} Shield Gen · Core Protected`
                      : `Core ${Math.round(hud.citadel.coreHp)}/${hud.citadel.coreMaxHp}`}
                  </span>
                  <span>AA {hud.citadel.turretsAlive} · Bay {hud.citadel.hangarsAlive}</span>
                </div>
              </>
            )}
          </div>
        )}
        {flying && hud.lockedBy > 0 && (
          <div className={`rounded-lg border border-rose-400/60 bg-rose-950/85 font-semibold text-rose-100 ${compact ? 'px-2.5 py-1 text-[11px]' : 'px-3.5 py-1.5 text-sm'}`}>
            {hud.lockedBy === 1 ? 'An enemy is locked on you' : `${hud.lockedBy} enemies are locked on you`}
          </div>
        )}
        {flying && hud.gravityWell && (() => {
          const gw = hud.gravityWell;
          const isStar = gw.type === 'star';
          const isBh = gw.type === 'blackhole';
          const borderTone = gw.overheating
            ? 'border-rose-400/75 bg-rose-950/80 text-rose-100'
            : isStar
            ? 'border-amber-300/55 bg-slate-950/80 text-amber-100'
            : isBh
            ? 'border-fuchsia-400/55 bg-slate-950/80 text-fuchsia-100'
            : 'border-teal-300/45 bg-slate-950/75 text-teal-100';
          const gColor = gw.overheating
            ? 'text-rose-300'
            : isStar
            ? 'text-amber-300'
            : isBh
            ? 'text-fuchsia-300'
            : 'text-teal-300';
          const statusLine = gw.overheating
            ? isStar
              ? 'STAR HEAT — LOSING HULL'
              : 'EXTREME PULL — BOOST TO ESCAPE'
            : gw.inOrbit
            ? isStar
              ? 'In solar orbit'
              : isBh
              ? 'In black hole orbit'
              : 'In orbit'
            : gw.inAtmosphere
            ? 'In atmosphere'
            : isStar
            ? 'Stellar gravity well'
            : isBh
            ? 'Black hole gravity well'
            : 'Gravity well';
          return (
            <div className={`rounded-lg border ${compact ? 'px-2.5 py-1' : 'px-3.5 py-1.5 backdrop-blur-md'} ${borderTone}`}>
              <div className={compact ? 'text-[11px] font-semibold' : 'text-sm font-semibold'}>
                {gw.name} ·{' '}
                <span className={`font-mono ${gColor}`}>{gw.pullG.toFixed(2)}g</span>
              </div>
              <div className={compact ? 'text-[10px] text-slate-300' : 'text-xs text-slate-300'}>
                {statusLine} · Alt {gw.altitude} u
                {!gw.inAtmosphere && gw.orbitalSpeed > 0 ? ` · Orbit ${gw.orbitalSpeed} u/s` : ''}
              </div>
            </div>
          );
        })()}
        {flying && hud.edge > 0.03 && (
          <div className="rounded-lg border border-violet-300/50 bg-violet-950/75 px-4 py-2 text-violet-100">
            <div className="text-sm font-semibold">
              Space is stretching{' '}
              <span className="font-mono tabular-nums">×{hud.dilation.toFixed(1)}</span>
            </div>
            <div className="text-xs text-violet-200/90">
              {hud.edge > 0.8 ? 'The rim keeps receding. Turn back.' : `Rim of the universe ${hud.rimDistance} u ahead`}
            </div>
          </div>
        )}
        {showToast && (
          <div
            role="status"
            className={`rounded-lg border font-medium ${
              compact ? 'max-w-[88vw] px-2.5 py-1 text-[11px] leading-snug' : 'px-3.5 py-1.5 text-sm'
            } ${TOAST_STYLES[hud.toast.type] || TOAST_STYLES.info}`}
          >
            {hud.toast.message}
          </div>
        )}
      </div>

      {/* Ship destroyed */}
      {hud.isRespawning && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-rose-950/25 p-4">
          <div
            className={`pointer-events-auto w-80 max-w-[92vw] rounded-2xl border border-rose-500/50 bg-slate-950/90 p-5 text-center shadow-[0_0_40px_rgba(244,63,94,0.25)] ${
              compact ? '' : 'backdrop-blur-md'
            }`}
          >
            <div className="text-lg font-bold text-rose-300">Ship destroyed</div>
            <div className="mt-1 text-sm text-slate-300">
              Taken out by <span className="font-semibold text-white">{hud.respawnCause}</span>
            </div>
            <div className="mt-4 font-mono text-2xl font-bold text-cyan-300">
              Back in {Math.max(1, Math.ceil(hud.respawnTimer))}s
            </div>
            <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className="h-full bg-cyan-400 transition-[width] duration-100"
                style={{
                  width: `${Math.max(0, Math.min(100, (1 - hud.respawnTimer / (hud.respawnDuration || 10)) * 100))}%`,
                }}
              />
            </div>
            {adsGramReady && onWatchRewardedAd && (
              <button
                type="button"
                onClick={onWatchRewardedAd}
                disabled={watchingAd}
                style={{ touchAction: 'manipulation' }}
                className="mt-4 w-full cursor-pointer rounded-xl border border-emerald-400/60 bg-gradient-to-r from-emerald-500/30 to-cyan-500/30 px-4 py-2.5 text-sm font-bold text-emerald-100 shadow-[0_0_20px_rgba(16,185,129,0.28)] transition active:scale-95 hover:from-emerald-500/45 hover:to-cyan-500/45 disabled:cursor-not-allowed disabled:opacity-60"
              >
                {watchingAd ? 'Loading reward ad…' : '🎁 Watch Ad · +150 Alloy'}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Left column: single non-overlapping stack (compact on mobile or narrow viewports) */}
      <div
        className={`fixed flex flex-col items-start ${
          compact ? 'left-2 top-2 max-w-[46vw] gap-1' : 'left-4 top-4 gap-2'
        }`}
      >
        <div className="flex flex-wrap items-center gap-1 sm:gap-2">
          <div
            className={`pointer-events-auto flex items-center ${
              compact ? 'gap-1.5 px-2 py-1' : 'gap-3 px-3.5 py-2'
            } ${PANEL}`}
          >
            {tgProfile ? (
              tgProfile.photoUrl ? (
                <img
                  src={tgProfile.photoUrl}
                  alt={tgProfile.name}
                  className={`shrink-0 rounded-full border border-sky-300/50 object-cover ${
                    compact ? 'h-5 w-5' : 'h-7 w-7'
                  }`}
                />
              ) : (
                <div
                  className={`flex shrink-0 items-center justify-center rounded-full border border-sky-300/40 bg-sky-500/30 font-bold text-sky-100 ${
                    compact ? 'h-5 w-5 text-[10px]' : 'h-7 w-7 text-xs'
                  }`}
                >
                  {(tgProfile.name || hud.playerName || 'T').slice(0, 1).toUpperCase()}
                </div>
              )
            ) : (
              <div
                className={`shrink-0 rounded-full ${compact ? 'h-2 w-2' : 'h-2.5 w-2.5'} ${
                  hud.connected ? 'bg-emerald-400' : hud.connecting ? 'animate-pulse bg-amber-400' : 'bg-slate-500'
                }`}
              />
            )}
            <div className={`${compact ? 'max-w-24' : 'max-w-60'} whitespace-nowrap leading-tight`}>
              <div className={`truncate font-semibold text-cyan-100 ${compact ? 'text-[11px]' : 'text-sm'}`}>
                {hud.playerName}
              </div>
              {!compact && (
                <div className="text-[11px] text-slate-400">
                  {status} · {hud.pilotCount === 1 ? 'flying solo' : `${hud.pilotCount} pilots`}
                </div>
              )}
            </div>
            {!hud.connected && (
              <button
                onClick={onConnectNostr}
                disabled={hud.connecting}
                className={`cursor-pointer rounded-lg border border-cyan-400/50 bg-cyan-500/20 font-semibold text-cyan-100 transition hover:bg-cyan-500/35 disabled:opacity-50 ${
                  compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs'
                }`}
              >
                {hud.connecting ? '…' : 'Connect'}
              </button>
            )}
          </div>
          {lobbyInfo && (
            <div
              className={`pointer-events-auto flex items-center ${
                compact ? 'gap-1 px-2 py-0.5 text-[10px]' : 'gap-2 px-3 py-2 text-xs'
              } ${PANEL}`}
            >
              <span className={`${compact ? 'max-w-16' : 'max-w-40'} truncate font-semibold text-cyan-200`}>
                {compact ? `${lobbyInfo.playerCount}/${lobbyInfo.maxPlayers}` : `${lobbyInfo.name} · ${lobbyInfo.playerCount}/${lobbyInfo.maxPlayers}`}
              </span>
              {onCopyInvite && (
                <button
                  onClick={handleCopyInvite}
                  className={`cursor-pointer rounded-md border border-cyan-400/45 bg-cyan-500/20 font-semibold text-cyan-100 transition hover:bg-cyan-500/35 ${
                    compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[11px]'
                  }`}
                >
                  {copiedInvite ? 'Copied!' : compact ? 'Invite' : 'Copy Invite'}
                </button>
              )}
            </div>
          )}
        </div>

        {/* Compact ship status lives cleanly inside the left flex column so nothing overlaps */}
        {!hud.onFoot && compact && (
          <div className={`w-36 space-y-1 p-2 ${PANEL}`}>
            <Alloy amount={hud.alloy} />
            <Meter label="Hull" value={hud.hp} pct={hpPct} color={hpColor} compact />
            <Meter
              label="Boost"
              value={`${hud.boostEnergy}%`}
              pct={hud.boostEnergy}
              color={hud.isBoosting ? 'bg-sky-200' : 'bg-cyan-400'}
              compact
            />
          </div>
        )}

        {active && hud.onFoot && hud.onFoot.kind !== 'planet' && hud.onFoot.kind !== 'planetTurret' && (
          <div className={`${compact ? 'w-36 space-y-0.5 px-2 py-1.5' : 'space-y-1 px-3.5 py-2.5'} ${PANEL}`}>
            <div className={`truncate font-semibold text-violet-100 ${compact ? 'text-[11px]' : 'max-w-56 text-sm'}`}>
              {hud.onFoot.own ? 'Your base' : `${hud.onFoot.name}'s base`}
            </div>
            <div className={compact ? 'text-[10px] text-slate-300' : 'text-xs text-slate-300'}>
              {hud.onFoot.turrets}/{hud.onFoot.bays} turrets
            </div>
            {hud.onFoot.own && <Alloy amount={hud.alloy} />}
          </div>
        )}

        {active && hud.onFoot?.kind === 'planet' && (
          <div className={`${compact ? 'w-36 space-y-1 px-2 py-1.5' : 'w-56 space-y-1.5 px-3.5 py-2.5'} ${PANEL}`}>
            <div className={`truncate font-semibold text-teal-200 ${compact ? 'text-[11px]' : 'text-sm'}`}>
              {hud.onFoot.name}
            </div>
            <div className={compact ? 'text-[10px] text-slate-300' : 'text-xs text-slate-300'}>
              <span className="font-mono text-teal-300">{hud.onFoot.gravityRatio.toFixed(2)}g</span>
              {hud.onFoot.wet ? ' · wading' : ''}
            </div>
            <Alloy amount={hud.alloy} />
            <Meter label="Hull" value={hud.hp} pct={hpPct} color={hpColor} compact={compact} />
            {!hud.onFoot.isSpaceBase && hud.onFoot.own && (
              <div className={`${compact ? 'text-[9px]' : 'text-xs'} text-emerald-200`}>
                🛡 Guards:{' '}
                <span className="font-mono font-semibold text-emerald-300">
                  {hud.onFoot.planetBaseGarrison ?? 0}/{hud.onFoot.planetBaseGarrisonMax ?? 6}
                </span>
              </div>
            )}
            {hud.onFoot.mining && (
              <div className={`${compact ? 'text-[9px]' : 'text-[11px]'} truncate text-amber-200`}>
                ⛏ {hud.onFoot.mining.oreName} (+{hud.onFoot.mining.alloyPerNode})
              </div>
            )}
            {hud.onFoot.hasPlanetBase && (
              <div className={`${compact ? 'text-[9px]' : 'text-xs'} text-emerald-200`}>
                🛡 Guards:{' '}
                <span className="font-mono font-semibold text-emerald-300">
                  {hud.onFoot.planetBaseGarrison ?? 0}/{hud.onFoot.planetBaseGarrisonMax ?? 6}
                </span>
              </div>
            )}
            {!compact && hud.onFoot.wildlife && (
              <div className="text-xs text-slate-300">
                Wildlife:{' '}
                <span className="font-mono text-rose-300">
                  {hud.onFoot.wildlife.hostile ?? hud.onFoot.wildlife.hostiles ?? 0}
                </span>{' '}
                {(hud.onFoot.wildlife.hostile ?? hud.onFoot.wildlife.hostiles ?? 0) === 1 ? 'hostile' : 'hostiles'} ·{' '}
                <span className="font-mono text-emerald-300">{hud.onFoot.wildlife.passive ?? 0}</span> passive
              </div>
            )}
            {(hud.onFoot.canBoardShip || hud.onFoot.shipDist != null) && (
              <div className={`${compact ? 'text-[10px]' : 'text-xs'} ${hud.onFoot.canBoardShip ? 'font-medium text-emerald-300' : 'text-slate-300'}`}>
                {hud.onFoot.canBoardShip ? 'Ship ready' : `Ship ${hud.onFoot.shipDist} u`}
              </div>
            )}
          </div>
        )}

        {active && hud.onFoot?.kind === 'planetTurret' && (
          <div className={`${compact ? 'w-36 space-y-1 px-2 py-1.5' : 'w-56 space-y-1.5 px-3.5 py-2.5'} ${PANEL}`}>
            <div className={`truncate font-semibold text-emerald-300 ${compact ? 'text-[11px]' : 'text-sm'}`}>
              {compact ? 'Machine Gun' : `${hud.onFoot.name} · Machine Gun`}
            </div>
            {!compact && (
              <div className="text-xs text-slate-300">
                {hud.onFoot.isSpaceBase
                  ? 'Space base dorsal cupola · Exposed'
                  : `Inside ${hud.onFoot.own ? 'your outpost' : `${hud.onFoot.ownerName || 'Pilot'}'s outpost`} · Cupola`}
              </div>
            )}
            <Alloy amount={hud.alloy} />
            <Meter label="Hull" value={hud.hp} pct={hpPct} color={hpColor} compact={compact} />
            {!hud.onFoot.isSpaceBase && hud.onFoot.own && (
              <div className={`${compact ? 'text-[9px]' : 'text-xs'} text-emerald-200`}>
                🛡 Guards:{' '}
                <span className="font-mono font-semibold text-emerald-300">
                  {hud.onFoot.planetBaseGarrison ?? 0}/{hud.onFoot.planetBaseGarrisonMax ?? 6}
                </span>
              </div>
            )}
            {!compact && !hud.onFoot.isSpaceBase && hud.onFoot.wildlife && (
              <div className="text-xs text-slate-300">
                Wildlife:{' '}
                <span className="font-mono text-rose-300">
                  {hud.onFoot.wildlife.hostile ?? hud.onFoot.wildlife.hostiles ?? 0}
                </span>{' '}
                {(hud.onFoot.wildlife.hostile ?? hud.onFoot.wildlife.hostiles ?? 0) === 1 ? 'hostile' : 'hostiles'} ·{' '}
                <span className="font-mono text-emerald-300">{hud.onFoot.wildlife.passive ?? 0}</span> passive
              </div>
            )}
          </div>
        )}
      </div>

      {/* Desktop bottom-left ship status card */}
      {!hud.onFoot && !compact && (
      <div className={`fixed bottom-4 left-4 w-64 space-y-2 p-3 ${PANEL}`}>
        <Alloy amount={hud.alloy} />
        <Meter
          label="Hull"
          note={hud.invulnerable ? 'shielded' : null}
          value={hud.hp}
          pct={hpPct}
          color={hpColor}
          thick
        />
        <Meter
          label="Boost"
          note={hud.isBoosting ? 'burning' : null}
          value={`${hud.boostEnergy}%`}
          pct={hud.boostEnergy}
          color={hud.isBoosting ? 'bg-sky-200' : 'bg-cyan-400'}
        />
        <div className="flex items-center justify-between font-mono text-[11px] tabular-nums text-slate-400">
          <span>{hud.speed} u/s</span>
          <span>
            {hud.position.x}, {hud.position.y}, {hud.position.z}
          </span>
        </div>
      </div>
      )}

      {/* Right column: score, compact radar stacked cleanly (never overlapping left), actions */}
      <div
        className={`fixed flex flex-col items-end ${
          compact ? 'right-2 top-2 max-w-[49vw] gap-1' : 'right-4 top-4 gap-2'
        }`}
      >
        <div className={`flex items-center ${compact ? 'gap-2.5 px-2.5 py-1' : 'gap-4 px-4 py-2'} ${PANEL}`}>
          <Stat label="Score" value={hud.score} tone="text-cyan-300" compact={compact} />
          <Stat label="Kills" value={hud.kills} compact={compact} />
          <Stat
            label="Hostiles"
            value={hud.enemyCount}
            tone={hud.lockedBy > 0 ? 'text-rose-400' : 'text-amber-300'}
            compact={compact}
          />
        </div>
        {showRadar && (
          <Radar
            className={compact ? 'h-14 w-14' : 'h-40 w-40'}
            contacts={hud.contacts}
            rim={hud.rim}
            label={`Radar: ${hud.enemyCount} hostiles, ${hud.lockedBy} locked on you`}
          />
        )}
        {!compact && !hud.onFoot && hud.nearestEnemyDist !== null && (
          <div className="font-mono text-xs tabular-nums text-slate-100 [text-shadow:0_1px_4px_#000]">
            Nearest hostile {hud.nearestEnemyDist} u
          </div>
        )}
        <div className={`pointer-events-auto flex flex-wrap items-center justify-end ${compact ? 'gap-1' : 'gap-2'}`}>
          <button
            onClick={onBroadcastPosition}
            className={`cursor-pointer rounded-lg border font-semibold transition ${
              compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs'
            } ${
              hud.beaconActive
                ? 'border-emerald-400/70 bg-emerald-950/75 text-emerald-200 shadow-[0_0_12px_rgba(52,211,153,0.35)] hover:bg-emerald-900/80'
                : 'border-cyan-400/45 bg-cyan-950/60 text-cyan-200 hover:bg-cyan-900/70'
            }`}
          >
            {compact
              ? hud.beaconActive
                ? '📡 On'
                : '📡 Ping'
              : hud.beaconActive
              ? 'Beacon active [X]'
              : 'Share position [X]'}
          </button>
          {onOpenZap && (
            <button
              onClick={onOpenZap}
              className={`cursor-pointer rounded-lg border border-amber-400/55 bg-amber-950/75 font-semibold text-amber-200 transition hover:bg-amber-900/80 ${
                compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs'
              }`}
            >
              {compact ? '⚡' : '⚡ Zap'}
            </button>
          )}
          <button
            onClick={onToggleMute}
            aria-pressed={Boolean(hud.muted)}
            className={`cursor-pointer rounded-lg border font-semibold transition ${
              compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs'
            } ${
              hud.muted
                ? 'border-amber-400/50 bg-amber-950/70 text-amber-200 hover:bg-amber-900/75'
                : 'border-white/20 bg-slate-950/70 text-slate-200 hover:border-cyan-400/60'
            }`}
          >
            {compact ? (hud.muted ? '🔇' : '🔊') : hud.muted ? 'Muted' : 'Sound'}
          </button>
          <button
            onClick={onOpenHelp}
            className={`cursor-pointer rounded-lg border border-white/20 bg-slate-950/70 font-semibold text-slate-200 transition hover:border-cyan-400/60 ${
              compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2.5 py-1 text-xs'
            }`}
          >
            {compact ? '?' : 'Help'}
          </button>
        </div>
        {!compact && hud.pilots && hud.pilots.length > 0 && (
          <div className={`hidden w-60 space-y-1.5 px-3 py-2.5 md:block ${PANEL}`}>
            <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-cyan-300">
              <span>Pilots in Lobby</span>
              <span className="font-mono text-slate-300">{hud.pilots.length}</span>
            </div>
            <div className="max-h-40 space-y-1 overflow-y-auto">
              {hud.pilots.map((p) => {
                const loc = p.location || (p.planetName ? `on ${p.planetName}` : 'in space');
                return (
                  <div
                    key={p.id}
                    className="flex items-center justify-between gap-2 text-xs leading-tight"
                  >
                    <div className="flex min-w-0 items-center gap-1.5">
                      <span className="h-2 w-2 shrink-0 rounded-full bg-cyan-300 shadow-[0_0_6px_#22d3ee]" />
                      <span className="truncate font-medium text-white">{p.name || 'Pilot'}</span>
                    </div>
                    <div className="shrink-0 text-right font-mono text-[11px] text-slate-300">
                      <span className="text-cyan-200">{p.dist} u</span>{' '}
                      <span className="font-sans text-slate-400">· {loc}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Nostr notes currently flying around as enemies */}
      {hud.recentNotes.length > 0 && !hud.touch && !hud.onFoot && (
        <div className="fixed bottom-4 right-4 hidden w-72 flex-col gap-1.5 md:flex">
          <div className="text-right text-xs text-slate-100 [text-shadow:0_1px_4px_#000]">Latest hostile notes</div>
          {hud.recentNotes.slice(0, 3).map((note) => (
            <div key={note.id} className={`px-3 py-1.5 ${PANEL}`}>
              <div className="font-mono text-[11px] font-semibold text-rose-300">{note.author}</div>
              <div className="truncate text-xs text-slate-200">{note.content}</div>
            </div>
          ))}
        </div>
      )}

      {/* Bottom centre: contextual action buttons (positioned cleanly above touch controls on mobile) */}
      {active && (
        <div
          className={`fixed left-1/2 z-30 flex -translate-x-1/2 flex-col items-center gap-1.5 ${
            hud.touch ? 'bottom-36 max-w-[92vw] sm:bottom-4' : compact ? 'bottom-3 max-w-[92vw]' : 'bottom-4'
          }`}
        >
          {hud.upgradeProximity?.allowed &&
            onOpenUpgrades &&
            hud.shipUpgrades?.some((t) => t.nextCost !== null) && (
              <Action
                keyName="G"
                label="Upgrade Ship"
                touch={hud.touch}
                onClick={onOpenUpgrades}
              />
            )}
          {hud.onFoot && hud.onFoot.kind !== 'planet' && hud.onFoot.kind !== 'planetTurret' && (
            <BaseHUD
              foot={hud.onFoot}
              alloy={hud.alloy}
              touch={compact}
              onAction={onAction}
              shipRepair={hud.shipRepair}
              baseCombat={hud.spaceBaseCombat}
              shieldNextCost={hud.spaceShieldNextCost}
            />
          )}
          {hud.onFoot?.kind === 'planetTurret' && (
            <div className="flex flex-col items-center gap-2">
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Action
                  keyName="E"
                  label={hud.onFoot.isSpaceBase ? 'Exit gun' : 'Exit base'}
                  touch={hud.touch}
                  onClick={() => onAction('exitPlanetBase')}
                />
                {!hud.onFoot.isSpaceBase && hud.onFoot.own && hud.onFoot.planetBaseNextCost != null && (
                  <Action
                    keyName="U"
                    label={`Upgrade turret (${hud.onFoot.planetBaseNextCost} alloy)`}
                    touch={compact}
                    disabled={hud.alloy < hud.onFoot.planetBaseNextCost}
                    onClick={() => onAction('upgradePlanetBase')}
                  />
                )}
                {!hud.onFoot.isSpaceBase &&
                  hud.onFoot.own &&
                  (hud.onFoot.planetBaseGarrison ?? 0) < (hud.onFoot.planetBaseGarrisonMax ?? 6) && (
                    <Action
                      keyName="J"
                      label={`Deploy guard (${hud.planetGarrisonCost} alloy)`}
                      touch={compact}
                      disabled={hud.alloy < hud.planetGarrisonCost}
                      onClick={() => onAction('recruitPlanetGarrison')}
                    />
                  )}
              </div>
              {!hud.touch && (
                <div className={`flex items-center gap-3 whitespace-nowrap px-3.5 py-1.5 text-xs text-slate-300 ${PANEL}`}>
                  <span><Key>Mouse</Key> Aim</span>
                  <span>Hold <Key>F</Key> / Click Rapid Fire</span>
                  {!hud.onFoot.isSpaceBase && <span><Key>U</Key> Upgrade</span>}
                  {!hud.onFoot.isSpaceBase && hud.onFoot.own && <span><Key>J</Key> Guard</span>}
                  <span><Key>E</Key> {hud.onFoot.isSpaceBase ? 'Exit gun' : 'Exit base'}</span>
                </div>
              )}
            </div>
          )}
          {hud.onFoot?.kind === 'planet' && (
            <div className="flex flex-col items-center gap-2">
              <div className="flex flex-wrap items-center justify-center gap-2">
                {hud.onFoot.canBoardShip ? (
                  <Action
                    keyName="B"
                    label="Board ship"
                    touch={hud.touch}
                    onClick={() => onAction('leave')}
                  />
                ) : (
                  <div className={`px-3 py-1.5 text-xs text-slate-300 ${PANEL}`}>
                    Walk to your ship ({hud.onFoot.shipDist ?? 0} u) to fly
                  </div>
                )}
                <Action
                  keyName="O"
                  label={
                    hud.onFoot.hasPlanetBase
                      ? `Move planetary base (${hud.planetBaseCost} alloy)`
                      : `Claim planetary base (${hud.planetBaseCost} alloy)`
                  }
                  touch={hud.touch}
                  onClick={() => onAction('claimPlanetBase')}
                />
                {hud.onFoot.nearPlanetBase && (
                  <Action
                    keyName="E"
                    label="Enter base · Machine gun"
                    touch={hud.touch}
                    onClick={() => onAction('enterPlanetBase')}
                  />
                )}
                {hud.onFoot.nearOwnPlanetBase && hud.onFoot.planetBaseNextCost != null && (
                  <Action
                    keyName="U"
                    label={`Upgrade turret (${hud.onFoot.planetBaseNextCost} alloy)`}
                    touch={compact}
                    disabled={hud.alloy < hud.onFoot.planetBaseNextCost}
                    onClick={() => onAction('upgradePlanetBase')}
                  />
                )}
                {hud.onFoot.nearOwnPlanetBase &&
                  (hud.onFoot.planetBaseGarrison ?? 0) < (hud.onFoot.planetBaseGarrisonMax ?? 6) && (
                    <Action
                      keyName="J"
                      label={`Deploy guard (${hud.planetGarrisonCost} alloy)`}
                      touch={compact}
                      disabled={hud.alloy < hud.planetGarrisonCost}
                      onClick={() => onAction('recruitPlanetGarrison')}
                    />
                  )}
                {hud.onFoot.nearOwnPlanetBase && hud.planetShieldNextCost != null && (
                  <Action
                    keyName="H"
                    label={`Upgrade shields (${hud.planetShieldNextCost} alloy)`}
                    touch={compact}
                    disabled={hud.alloy < hud.planetShieldNextCost}
                    onClick={() => onAction('upgradePlanetShield')}
                  />
                )}
                {hud.upgradeProximity?.allowed && hud.shipRepair?.needed && (
                  <Action
                    keyName="R"
                    label={`Repair ship (${hud.shipRepair.cost} alloy)`}
                    touch={compact}
                    disabled={hud.alloy < hud.shipRepair.cost}
                    onClick={() => onAction('repairShip')}
                  />
                )}
              </div>
              {!hud.touch && (
                <div className={`flex items-center gap-3 whitespace-nowrap px-3.5 py-1.5 text-xs text-slate-300 ${PANEL}`}>
                  <span><Key>WASD</Key> Walk</span>
                  <span><Key>Shift</Key> Run</span>
                  <span><Key>Space</Key> Jump</span>
                  <span><Key>F</Key> / Click Shoot</span>
                  <span><Key>O</Key> Base</span>
                  {hud.onFoot.nearPlanetBase && <span><Key>E</Key> Base gun</span>}
                  {hud.onFoot.nearOwnPlanetBase && <span><Key>J</Key> Guard</span>}
                  <span><Key>U</Key> Upgrade</span>
                  <span><Key>X</Key> Ping position</span>
                  <span><Key>B</Key> Board (near ship)</span>
                </div>
              )}
            </div>
          )}
          {flying && (
            <div className="flex flex-wrap items-center justify-center gap-2">
              {hud.dockedAtBase && (
                <>
                  <Action
                    keyName="B"
                    label="Enter base"
                    touch={hud.touch}
                    onClick={() => onAction('board')}
                  />
                  {!hud.touch && (
                    <div className="rounded-lg border border-cyan-300/40 bg-slate-950/75 px-3 py-1.5 text-xs text-cyan-100 backdrop-blur-md">
                      Docked at {hud.dockedAtBase.name} · Press <Key>W</Key> or <Key>Shift</Key> to launch, or <Key>B</Key> to re-enter
                    </div>
                  )}
                </>
              )}
              {!hud.dockedAtBase && near && (
                <Action
                  keyName="B"
                  label={near.own ? 'Enter your base' : `Visit ${near.name.slice(0, 18)}'s base`}
                  touch={hud.touch}
                  onClick={() => onAction('board')}
                />
              )}
              {!near && hud.nearPlanet?.landed && (
                <>
                  <Action
                    keyName="B"
                    label="Exit ship"
                    touch={hud.touch}
                    onClick={() => onAction('boardPlanet')}
                  />
                  {!hud.touch && (
                    <div className="rounded-lg border border-teal-300/35 bg-slate-950/75 px-3 py-1.5 text-xs text-teal-100 backdrop-blur-md">
                      Landed on {hud.nearPlanet.name} · Press <Key>R</Key> or <Key>W</Key> to take off
                    </div>
                  )}
                </>
              )}
              {!near && !hud.nearPlanet?.landed && hud.nearPlanet?.inAtmosphere && !hud.touch && (
                <div className="rounded-lg border border-teal-300/35 bg-slate-950/75 px-3 py-1.5 text-xs text-teal-100 backdrop-blur-md">
                  Approaching {hud.nearPlanet.name} · Alt {hud.nearPlanet.altitude} u
                  {hud.nearPlanet.gearDeployed ? ' · Landing gear deployed — touch down gently' : ''}
                </div>
              )}
              {near && !near.own && (
                <Action keyName="V" label="Inspect" touch={hud.touch} onClick={() => onAction('inspect')} />
              )}
              {!near && !hud.hasBase && (
                <Action
                  keyName="O"
                  label={hud.occupying ? 'Claiming…' : `Claim this sector (${hud.spaceBaseCost} alloy)`}
                  touch={hud.touch}
                  disabled={hud.occupying}
                  onClick={() => onAction('claim')}
                />
              )}
            </div>
          )}
          {!hud.touch && !hud.pointerLocked && (
            <button
              onClick={onLockPointer}
              className={`pointer-events-auto cursor-pointer rounded-lg border border-cyan-400/60 bg-cyan-950/80 font-semibold text-cyan-100 transition hover:bg-cyan-900/80 ${
                compact ? 'px-3 py-1 text-xs' : 'px-4 py-2 text-sm'
              }`}
            >
              {compact ? 'Click to aim' : 'Click to aim with the mouse'}
            </button>
          )}
          {flying && !hud.touch && (
            <div className={`hidden items-center gap-3 whitespace-nowrap px-3.5 py-1.5 text-xs text-slate-300 xl:flex ${PANEL}`}>
              <span><Key>W</Key> Thrust</span>
              <span><Key>S</Key> Brake</span>
              <span><Key>A</Key> <Key>D</Key> Strafe</span>
              <span><Key>R</Key> Up</span>
              <span><Key>Q</Key> <Key>E</Key> Roll</span>
              <span><Key>Shift</Key> Boost</span>
              <span><Key>Space</Key> Fire</span>
              <span><Key>X</Key> Ping position</span>
              {hud.hasBase && <span><Key>O</Key> Move base ({hud.spaceBaseCost} alloy)</span>}
              <span><Key>I</Key> Help</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
