import React from 'react';

export const Alloy = ({ amount, tone = 'text-white' }) => (
  <span className={`inline-flex items-center gap-1.5 font-mono tabular-nums ${tone}`}>
    <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
      <path d="M2 3h8l2 6H0z" fill="#d6b48c" />
    </svg>
    <span className="font-semibold">{amount}</span>
    <span className="font-sans text-xs text-slate-300">alloy</span>
  </span>
);

/** One thing the pilot can do right now: shows its key, and works as a button. */
export const Action = ({ keyName, label, onClick, touch, disabled, children }) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled}
    style={{ touchAction: 'manipulation' }}
    className={`pointer-events-auto flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-white/25 bg-slate-950/85 font-semibold text-white transition active:scale-95 hover:border-cyan-400/60 disabled:cursor-not-allowed disabled:opacity-60 ${
      touch ? 'min-h-[38px] px-3 py-1.5 text-xs' : 'px-3 py-1.5 text-sm'
    }`}
  >
    {!touch && (
      <kbd className="rounded bg-white/15 px-1.5 py-0.5 font-mono text-[11px] font-normal">{keyName}</kbd>
    )}
    {label}
    {children}
  </button>
);

/** Prompts shown while walking inside a base. */
export const BaseHUD = ({
  foot,
  alloy,
  touch,
  onAction,
  shipRepair = null,
  baseCombat = null,
  shieldNextCost = null,
}) => {
  const atBay = foot.bay !== null;
  const shieldVal = baseCombat ? Math.max(0, Math.ceil(baseCombat.shield ?? 0)) : 0;
  const maxShieldVal = baseCombat ? Math.max(0, Math.ceil(baseCombat.maxShield ?? 0)) : 0;
  const hullVal = baseCombat ? Math.max(0, Math.ceil(baseCombat.hp ?? baseCombat.hull ?? 0)) : 0;
  const maxHullVal = baseCombat ? Math.max(0, Math.ceil(baseCombat.maxHp ?? baseCombat.maxHull ?? 0)) : 0;
  const shieldLevel = baseCombat?.shieldLevel;
  const hullRatio = maxHullVal > 0 ? hullVal / maxHullVal : 1;
  const hullTone = hullRatio <= 0.35 ? 'text-rose-300' : hullRatio <= 0.65 ? 'text-amber-300' : 'text-emerald-300';

  return (
    <div className="flex flex-col items-center gap-2">
      {baseCombat && (
        <div className="flex flex-wrap items-center justify-center gap-2 rounded-xl border border-cyan-400/25 bg-slate-950/80 px-3.5 py-1.5 font-mono text-xs tabular-nums text-slate-200">
          <span className="inline-flex items-center gap-1.5">
            <span className="font-sans text-[10px] font-semibold uppercase tracking-wider text-cyan-300/80">
              Shield{shieldLevel != null ? ` L${shieldLevel}` : ''}
            </span>
            <span className={shieldVal > 0 ? 'font-bold text-cyan-200' : 'font-bold text-slate-400'}>
              {shieldVal}/{maxShieldVal}
            </span>
          </span>
          <span className="text-slate-600" aria-hidden="true">·</span>
          <span className="inline-flex items-center gap-1.5">
            <span className="font-sans text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              Hull
            </span>
            <span className={`font-bold ${hullTone}`}>
              {hullVal}/{maxHullVal}
            </span>
          </span>
        </div>
      )}
      {atBay && (
        <div className="rounded-xl border border-white/10 bg-slate-950/75 px-4 py-2 text-center text-sm">
          <span className="font-semibold text-white">Turret bay {foot.bay + 1}</span>
          <span className="ml-2 text-slate-300">
            {foot.level === 0 ? 'Empty' : `Level ${foot.level} of ${foot.maxLevel}`}
          </span>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {foot.cost !== null && (
          <Action
            keyName="F"
            label={foot.level === 0 ? 'Build turret' : 'Upgrade turret'}
            touch={touch}
            disabled={alloy < foot.cost}
            onClick={() => onAction('upgrade')}
          >
            <Alloy amount={foot.cost} tone={alloy < foot.cost ? 'text-rose-300' : 'text-white'} />
          </Action>
        )}
        {foot.own && shieldNextCost != null && (
          <Action
            keyName="H"
            label="Upgrade shields"
            touch={touch}
            disabled={alloy < shieldNextCost}
            onClick={() => onAction('upgradeSpaceShield')}
          >
            <Alloy amount={shieldNextCost} tone={alloy < shieldNextCost ? 'text-rose-300' : 'text-white'} />
          </Action>
        )}
        {shipRepair?.needed && (
          <Action
            keyName="R"
            label="Repair ship"
            touch={touch}
            disabled={alloy < shipRepair.cost}
            onClick={() => onAction('repairShip')}
          >
            <Alloy amount={shipRepair.cost} tone={alloy < shipRepair.cost ? 'text-rose-300' : 'text-white'} />
          </Action>
        )}
        <Action keyName="E" label="Machine gun" touch={touch} onClick={() => onAction('turret')} />
        <Action keyName="B" label="Back to ship" touch={touch} onClick={() => onAction('leave')} />
      </div>
    </div>
  );
};
