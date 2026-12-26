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
export const BaseHUD = ({ foot, alloy, touch, onAction }) => {
  const atBay = foot.bay !== null;
  return (
    <div className="flex flex-col items-center gap-2">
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
        <Action keyName="E" label="Machine gun" touch={touch} onClick={() => onAction('turret')} />
        <Action keyName="B" label="Back to ship" touch={touch} onClick={() => onAction('leave')} />
      </div>
    </div>
  );
};
