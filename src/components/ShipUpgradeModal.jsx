import React, { useEffect } from 'react';

const TRACK_ACCENTS = {
  hull: {
    badge: 'text-emerald-300 border-emerald-400/35 bg-emerald-500/15',
    pip: 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)]',
    icon: '🛡️',
  },
  weapons: {
    badge: 'text-rose-300 border-rose-400/35 bg-rose-500/15',
    pip: 'bg-rose-400 shadow-[0_0_8px_rgba(251,113,133,0.6)]',
    icon: '⚡',
  },
  engines: {
    badge: 'text-cyan-300 border-cyan-400/35 bg-cyan-500/15',
    pip: 'bg-cyan-400 shadow-[0_0_8px_rgba(34,211,238,0.6)]',
    icon: '🚀',
  },
  boost: {
    badge: 'text-amber-300 border-amber-400/35 bg-amber-500/15',
    pip: 'bg-amber-400 shadow-[0_0_8px_rgba(251,191,36,0.6)]',
    icon: '🔋',
  },
};

const DEFAULT_ACCENT = {
  badge: 'text-cyan-300 border-cyan-400/35 bg-cyan-500/15',
  pip: 'bg-cyan-400',
  icon: '✦',
};

export const ShipUpgradeModal = ({
  upgrades = [],
  alloy = 0,
  proximity = null,
  hp = null,
  maxHp = null,
  shipRepair = null,
  onRepairShip = null,
  onUpgrade,
  onClose,
}) => {
  const canUpgrade = Boolean(proximity?.allowed);
  const baseLabel = proximity?.baseLabel || 'Base';

  useEffect(() => {
    const onKeyDown = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onClose?.();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const stopHotkeys = (e) => {
    e.stopPropagation();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-3 sm:p-4"
      onClick={onClose}
      onKeyDown={stopHotkeys}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="ship-upgrade-modal-title"
        className="relative flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-cyan-400/35 bg-slate-950/95 text-white shadow-[0_0_55px_rgba(34,211,238,0.18)]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={stopHotkeys}
      >
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
          <div className="min-w-0">
            <h3
              id="ship-upgrade-modal-title"
              className="text-base font-extrabold tracking-tight text-cyan-200 sm:text-lg"
            >
              Ship Upgrade Bay
            </h3>
            <p className="text-[11px] text-slate-400">
              Persistent chassis, blaster, thruster &amp; capacitor tuning
            </p>
          </div>

          <div className="flex items-center gap-2.5">
            <div className="flex items-center gap-1.5 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3 py-1.5 font-mono text-xs font-bold text-amber-200">
              <span className="text-[10px] uppercase tracking-wider text-amber-300/80">Alloy</span>
              <span>{Math.floor(alloy).toLocaleString()}</span>
            </div>

            <button
              type="button"
              onClick={onClose}
              aria-label="Close ship upgrade bay"
              className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 text-xl text-slate-300 transition hover:border-cyan-400/50 hover:text-white"
            >
              &times;
            </button>
          </div>
        </div>

        {/* Scrollable body */}
        <div className="overflow-y-auto px-5 py-4">
          {/* Base Proximity Status */}
          {canUpgrade ? (
            <div className="mb-4 flex items-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-950/50 px-3.5 py-2.5 text-xs text-emerald-200">
              <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.85)]" />
              <span className="font-semibold">Upgrading at {baseLabel}</span>
              <span className="ml-auto font-mono text-[10px] uppercase tracking-wider text-emerald-300/80">
                Bay Online
              </span>
            </div>
          ) : (
            <div
              role="alert"
              className="mb-4 flex items-center gap-2.5 rounded-xl border border-amber-400/40 bg-amber-950/55 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200"
            >
              <span aria-hidden="true" className="shrink-0 text-sm">
                ⚠
              </span>
              <span>
                {proximity?.reason ||
                  'Exit your ship inside your space base, or stand near your planetary base with your ship parked nearby.'}
              </span>
            </div>
          )}

          {/* Hull Repair Bay */}
          {canUpgrade && shipRepair?.needed && onRepairShip && (
            <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-400/35 bg-slate-900/85 px-3.5 py-2.5">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold text-white">
                  <span aria-hidden="true">🔧</span>
                  <span>Hull Repair Bay</span>
                  {hp != null && maxHp != null && (
                    <span className="rounded-md border border-amber-400/35 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-200">
                      {Math.ceil(hp)} / {Math.ceil(maxHp)} HP
                    </span>
                  )}
                </div>
                {shipRepair.missingHp != null && (
                  <p className="mt-0.5 text-[11px] text-slate-400">
                    Restore +{Math.ceil(shipRepair.missingHp)} hull integrity
                  </p>
                )}
              </div>
              <button
                type="button"
                disabled={alloy < shipRepair.cost}
                onClick={() => onRepairShip()}
                className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-extrabold transition ${
                  alloy < shipRepair.cost
                    ? 'cursor-not-allowed border border-white/10 bg-slate-800/70 text-slate-400'
                    : 'cursor-pointer bg-gradient-to-r from-emerald-400 to-teal-400 text-slate-950 shadow-[0_0_20px_rgba(52,211,153,0.28)] hover:from-emerald-300 hover:to-teal-300'
                }`}
              >
                Repair Ship ({Math.ceil(shipRepair.cost).toLocaleString()} alloy)
              </button>
            </div>
          )}

          {/* Upgrade Tracks Grid */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {upgrades.map((track) => {
              const accent = TRACK_ACCENTS[track.id] || DEFAULT_ACCENT;
              const isMaxed = track.nextCost === null || track.level >= track.maxLevel;
              const canAfford = !isMaxed && alloy >= track.nextCost;
              const disabled = !canUpgrade || isMaxed || !canAfford;

              return (
                <div
                  key={track.id}
                  className="flex flex-col justify-between rounded-xl border border-white/10 bg-slate-900/75 p-4 transition hover:border-cyan-400/30"
                >
                  <div>
                    <div className="mb-1.5 flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-base leading-none" aria-hidden="true">
                          {accent.icon}
                        </span>
                        <h4 className="text-sm font-bold text-white">{track.name}</h4>
                      </div>
                      <span
                        className={`shrink-0 rounded-md border px-2 py-0.5 font-mono text-[10px] font-bold ${accent.badge}`}
                      >
                        LVL {track.level} / {track.maxLevel}
                      </span>
                    </div>

                    <p className="mb-3 text-xs leading-relaxed text-slate-400">
                      {track.description}
                    </p>

                    {/* Level Progress Pips */}
                    <div
                      className="mb-3 grid grid-cols-4 gap-1.5"
                      aria-label={`${track.name} level ${track.level} of ${track.maxLevel}`}
                    >
                      {Array.from({ length: track.maxLevel }, (_, idx) => {
                        const filled = idx < track.level;
                        return (
                          <div
                            key={idx}
                            className={`h-1.5 rounded-full transition ${
                              filled ? accent.pip : 'bg-slate-800'
                            }`}
                          />
                        );
                      })}
                    </div>

                    {/* Current -> Next Stat */}
                    <div className="mb-3.5 rounded-lg border border-white/5 bg-slate-950/70 px-3 py-2 font-mono text-[11px]">
                      <div className="flex flex-wrap items-center gap-1.5 text-slate-200">
                        <span>{track.currentLabel}</span>
                        {track.nextLabel ? (
                          <>
                            <span className="text-slate-500">→</span>
                            <span className="font-bold text-cyan-300">{track.nextLabel}</span>
                          </>
                        ) : (
                          <span className="ml-auto text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                            MAXED
                          </span>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Upgrade Action */}
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onUpgrade?.(track.id)}
                    className={`w-full rounded-xl px-3.5 py-2.5 text-xs font-extrabold transition ${
                      isMaxed
                        ? 'cursor-default border border-emerald-400/25 bg-emerald-500/10 text-emerald-300'
                        : disabled
                          ? 'cursor-not-allowed border border-white/10 bg-slate-800/70 text-slate-400'
                          : 'cursor-pointer bg-gradient-to-r from-cyan-400 to-sky-400 text-slate-950 shadow-[0_0_20px_rgba(34,211,238,0.28)] hover:from-cyan-300 hover:to-sky-300'
                    }`}
                  >
                    {isMaxed
                      ? 'Max Level Reached'
                      : `Upgrade (${track.nextCost.toLocaleString()} alloy)`}
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
};
