import React, { useState } from 'react';

export const BaseInfoModal = ({ base, onClose }) => {
  const [copied, setCopied] = useState(false);

  if (!base) return null;

  const irisUrl = `https://iris.to/${base.npub}`;
  const isEngaging = base.nearbyHostiles > 0;

  const handleCopyNpub = async () => {
    try {
      await navigator.clipboard.writeText(base.npub);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard API may be blocked in some contexts
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-lg overflow-hidden rounded-2xl border border-violet-400/40 bg-slate-950/94 p-6 text-white shadow-[0_0_55px_rgba(167,139,250,0.22)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Top Scanner Header */}
        <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-violet-400 shadow-[0_0_10px_#a78bfa]" />
            <span className="font-mono text-xs font-semibold uppercase tracking-[0.18em] text-violet-300">
              Orbital Station Telemetry
            </span>
          </div>
          <button
            onClick={onClose}
            aria-label="Close station telemetry"
            className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg border border-white/10 text-lg text-slate-300 transition hover:border-violet-400/50 hover:text-white"
          >
            &times;
          </button>
        </div>

        {/* Station Identity */}
        <div className="mb-5 flex items-center gap-4">
          {base.picture ? (
            <img
              src={base.picture}
              alt={`${base.name} station emblem`}
              className="h-16 w-16 shrink-0 rounded-xl border border-violet-400/40 object-cover shadow-[0_0_20px_rgba(139,92,246,0.25)]"
            />
          ) : (
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-violet-400/40 bg-violet-950/60 font-mono text-xl font-bold text-violet-200">
              {(base.name || 'B').slice(0, 1).toUpperCase()}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-xl font-extrabold tracking-tight text-white">
              {base.name}&apos;s Base
            </h3>
            <div className="mt-1 flex items-center gap-2">
              <span className="truncate font-mono text-xs text-slate-400">
                {base.npub}
              </span>
              <button
                onClick={handleCopyNpub}
                className="shrink-0 cursor-pointer rounded border border-white/15 bg-white/5 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-violet-200 transition hover:bg-violet-500/25"
              >
                {copied ? 'COPIED' : 'COPY'}
              </button>
            </div>
          </div>
        </div>

        {/* Mission Log / Bio */}
        {base.about && (
          <div className="mb-4 rounded-xl border border-white/10 bg-white/5 p-3">
            <div className="mb-1 font-mono text-[10px] uppercase tracking-wider text-slate-400">
              Station Transmission Log
            </div>
            <p className="max-h-24 overflow-y-auto text-xs leading-relaxed text-slate-200">
              {base.about}
            </p>
          </div>
        )}

        {/* Technical Readout Grid */}
        <div className="mb-5 grid grid-cols-2 gap-2.5">
          <div className="rounded-xl border border-white/10 bg-slate-900/70 p-3">
            <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
              Defense Grid Status
            </div>
            <div
              className={`mt-1 font-mono text-sm font-bold ${
                isEngaging ? 'text-fuchsia-300' : 'text-emerald-300'
              }`}
            >
              {isEngaging ? 'ENGAGING HOSTILES' : 'ONLINE · STANDBY'}
            </div>
          </div>
          <div className="rounded-xl border border-white/10 bg-slate-900/70 p-3">
            <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
              Hostiles in Range
            </div>
            <div
              className={`mt-1 font-mono text-sm font-bold ${
                isEngaging ? 'text-rose-400' : 'text-slate-200'
              }`}
            >
              {base.nearbyHostiles} / {base.defenseRange}m perimeter
            </div>
          </div>
          <div className="rounded-xl border border-white/10 bg-slate-900/70 p-3">
            <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
              Sector Coordinates
            </div>
            <div className="mt-1 font-mono text-xs font-semibold text-cyan-200">
              {base.position.x}, {base.position.y}, {base.position.z}
            </div>
          </div>
          <div className="rounded-xl border border-white/10 bg-slate-900/70 p-3">
            <div className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
              Range from Ship
            </div>
            <div className="mt-1 font-mono text-xs font-semibold text-cyan-200">
              {base.distance}m · Turret {base.fireCooldownSec}s cycle
            </div>
          </div>
        </div>

        {/* Optional Website Link */}
        {base.website && (
          <div className="mb-4 text-xs text-slate-400">
            Beacon URL:{' '}
            <a
              href={base.website.startsWith('http') ? base.website : `https://${base.website}`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-cyan-300 underline hover:text-cyan-200"
            >
              {base.website}
            </a>
          </div>
        )}

        {/* Action Buttons */}
        <div className="flex flex-col-reverse gap-2.5 sm:flex-row sm:justify-end">
          <button
            onClick={onClose}
            className="cursor-pointer rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-semibold text-slate-200 transition hover:bg-white/10"
          >
            Close &amp; Resume
          </button>
          <a
            href={irisUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-violet-500 to-fuchsia-500 px-5 py-2.5 text-sm font-bold text-white shadow-[0_0_24px_rgba(167,139,250,0.35)] transition hover:from-violet-400 hover:to-fuchsia-400"
          >
            Open Profile on iris.to ↗
          </a>
        </div>
      </div>
    </div>
  );
};
