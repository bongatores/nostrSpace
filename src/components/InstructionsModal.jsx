import React, { useState } from 'react';
import logo from '../img/empty_space.png';
import { NOSTR_CONSTANTS } from '../game/constants';

const KeyRow = ({ keys, label }) => (
  <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/5 px-3 py-2">
    <span className="text-sm text-slate-200">{label}</span>
    <span className="flex shrink-0 items-center gap-1">
      {keys.map((k) => (
        <kbd
          key={k}
          className="rounded border border-cyan-400/40 bg-slate-900 px-2 py-0.5 font-mono text-xs font-semibold text-cyan-200 shadow-sm"
        >
          {k}
        </kbd>
      ))}
    </span>
  </div>
);

export const InstructionsModal = ({
  onClose,
  onConnectNostr,
  nostrConnected,
  connecting,
  ready,
}) => {
  const [activeTab, setActiveTab] = useState('controls');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 p-4 backdrop-blur-sm">
      <div className="relative max-h-full w-full max-w-2xl overflow-y-auto rounded-2xl border border-cyan-500/35 bg-slate-950/92 p-5 text-white shadow-[0_0_60px_rgba(34,211,238,0.18)] sm:p-6">
        {/* Close button */}
        <button
          onClick={onClose}
          aria-label="Close modal"
          className="absolute right-4 top-4 flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 text-xl text-slate-300 transition hover:border-cyan-400/40 hover:text-white"
        >
          &times;
        </button>

        {/* Header */}
        <div className="mb-4 text-center">
          <img
            className="mx-auto mb-2 h-12 w-12 rounded-full border border-cyan-400/30 object-cover shadow-[0_0_24px_rgba(34,211,238,0.3)]"
            src={logo}
            alt="NostrSpace logo"
          />
          <h2 className="bg-gradient-to-r from-cyan-300 via-sky-200 to-violet-300 bg-clip-text text-3xl font-extrabold tracking-tight text-transparent">
            NostrSpace
          </h2>
          <p className="mx-auto mt-2 max-w-lg text-sm text-slate-300">
            Every new <span className="font-semibold text-rose-300">Nostr note</span> becomes a
            hostile fighter roaming this universe. The first pilot it finds becomes its prey.
          </p>
        </div>

        {/* Tabs */}
        <div className="mb-4 flex gap-2 border-b border-white/10 pb-2">
          <button
            onClick={() => setActiveTab('controls')}
            className={`cursor-pointer rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
              activeTab === 'controls'
                ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/50'
                : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            Flight Controls
          </button>
          <button
            onClick={() => setActiveTab('nostr')}
            className={`cursor-pointer rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
              activeTab === 'nostr'
                ? 'bg-violet-500/20 text-violet-200 ring-1 ring-violet-400/50'
                : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            Nostr Universe
          </button>
        </div>

        {/* Content */}
        {activeTab === 'controls' ? (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <KeyRow keys={['W', 'S']} label="Forward Thrust / Brake" />
            <KeyRow keys={['A', 'D']} label="RCS Left / Right" />
            <KeyRow keys={['R']} label="RCS Up Thruster / Planetary Liftoff" />
            <KeyRow keys={['Mouse']} label="Aim Camera (or Drag)" />
            <KeyRow keys={['Shift']} label="Afterburner Boost" />
            <KeyRow keys={['Space', 'F']} label="Fire Lasers (or Click)" />
            <KeyRow keys={['X']} label="Broadcast Position Beacon" />
            <KeyRow keys={['Q', 'E']} label="Roll Left / Right" />
            <KeyRow keys={['O']} label="Claim Space (100 alloy) / Planet Base (300 alloy)" />
            <KeyRow keys={['U']} label="Upgrade Planet Base Turret (On Foot)" />
            <KeyRow keys={['E']} label="Enter/Exit Planet Base Machine Gun (On Foot)" />
            <KeyRow keys={['B']} label="Exit / Board Ship / Enter Base" />
            <KeyRow keys={['V']} label="Inspect Nearby Base" />
            <ul className="mt-2 space-y-1.5 text-sm text-slate-300 sm:col-span-2">
              <li>
                <span className="font-semibold text-amber-300">Amber ring:</span> on patrol, it has
                not seen you. <span className="font-semibold text-rose-300">Red ring:</span> locked
                on you. <span className="font-semibold text-fuchsia-300">Pink ring:</span> chasing
                someone else.
              </li>
              <li>
                Boost away to shake a lock, or lure enemies past a base or black hole. Space
                stretches near the rim.
              </li>
              <li>
                Press <span className="font-mono text-cyan-200">X</span> at any time to broadcast a
                position beacon to other players in your lobby—your ship pulses on their radar so
                squadmates can find you.
              </li>
              <li>
                Shoot orbiting asteroids, hostile ships, and planetary wildlife for alloy. Claiming
                or moving an orbital space base costs{' '}
                <span className="font-semibold text-amber-200">100 alloy</span>, and building or
                moving a planetary base costs{' '}
                <span className="font-semibold text-amber-200">300 alloy</span>. Descend into a
                planet&apos;s atmosphere (landing gear deploys automatically), touch down gently on
                the surface, and press <span className="font-mono text-cyan-200">B</span> to exit
                your ship (or <span className="font-mono text-cyan-200">R</span> /{' '}
                <span className="font-mono text-cyan-200">W</span> to lift off again). Walk inside
                your orbital base to build turrets at window consoles, or press O on a planet
                surface to build/move a planetary outpost and U nearby to upgrade its defense
                turrets—which automatically defend against both hostile surface wildlife and enemy
                ships in the sky. Press E near any planetary base to enter its cupola and fire the
                first-person mounted machine gun. Return near your parked ship and press B to board
                and lift off. Watch out—crashing into an asteroid or star is fatal, and asteroids
                shatter on colliding with each other, planets, stars, or black holes.
              </li>
              <li>
                Player ships, enemy interceptors, and orbital bases use custom procedural 3D aerospace models with
                retractable landing gear.
              </li>
              <li>
                Approaching too close to stars or black holes damages your hull from intense heat—pull
                away before you overheat.
              </li>
            </ul>
          </div>
        ) : (
          <div className="space-y-3 text-sm text-slate-300">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="rounded-xl border border-rose-500/25 bg-rose-950/25 p-3">
                <div className="font-semibold text-rose-300">Kind 1 — Short Notes</div>
                <p className="mt-1 text-xs text-slate-300">
                  Hostile ships that patrol the map, lock onto the first pilot they find, then flank and fire—and spawn hostile creatures when you are on a planet.
                </p>
              </div>
              <div className="rounded-xl border border-violet-500/25 bg-violet-950/25 p-3">
                <div className="font-semibold text-violet-300">Kind 0 &amp; 30078 — Space &amp; Planet Bases</div>
                <p className="mt-1 text-xs text-slate-300">
                  Own both an orbital space base (100 alloy) and an upgradable planetary outpost (300 alloy) with defense turrets that automatically defend against both hostile surface wildlife and enemy ships in the sky, plus planetary respawn. Press O in space or on foot to claim, U on a planet to upgrade turrets, and E near any planetary base to enter its cupola and fire the first-person mounted machine gun.
                </p>
              </div>
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/25 p-3">
                <div className="font-semibold text-emerald-300">Kind 30023, 1984 &amp; 9735 — Planetary Wildlife</div>
                <p className="mt-1 text-xs text-slate-300">
                  Long-form articles (Kind 30023) spawn passive wildlife, reports (Kind 1984) spawn hostile predators, and zaps (Kind 9735) spawn golden fauna—all killable for alloy!
                </p>
              </div>
              <div className="rounded-xl border border-teal-500/25 bg-teal-950/25 p-3">
                <div className="font-semibold text-teal-300">Spherical Planets &amp; Aerospace Models</div>
                <p className="mt-1 text-xs text-slate-300">
                  Explore 56 walkable planets across 7 biomes orbiting 14 spectral star systems—including Orunia, Veldor, and Lumwen in Solis Prime. Descend into a planet&apos;s atmosphere (landing gear deploys automatically), touch down gently on the surface, and press B to exit your ship (or R / W to lift off again). Player ships, enemy interceptors, and orbital bases all use custom procedural 3D aerospace models with retractable landing gear.
                </p>
              </div>
              <div className="rounded-xl border border-amber-500/25 bg-amber-950/25 p-3 sm:col-span-2">
                <div className="font-semibold text-amber-300">Spiral Galaxy &amp; Singularities</div>
                <p className="mt-1 text-xs text-slate-300">
                  Navigate a 3-arm spiral galaxy anchored by Cypher Core and rogue black holes with gravitational lensing, spectral star systems, orbiting asteroid belts, and distant galaxies on the horizon. Keep a safe distance—stellar and accretion heat damage your hull, and crashing into a star or asteroid is fatal.
                </p>
              </div>
            </div>
            <div className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-400">
              <span className="font-semibold text-slate-200">Active Relays:</span>{' '}
              {NOSTR_CONSTANTS.RELAYS.join(' · ')}
            </div>
          </div>
        )}

        {/* Action Buttons */}
        <div className="mt-4 flex flex-col-reverse items-center justify-between gap-3 sm:flex-row">
          {!nostrConnected ? (
            <button
              onClick={onConnectNostr}
              disabled={connecting || !ready}
              className="w-full cursor-pointer rounded-xl border border-violet-400/50 bg-violet-600/25 px-5 py-2.5 text-sm font-semibold text-violet-100 transition hover:bg-violet-600/40 disabled:cursor-not-allowed disabled:opacity-50 sm:w-auto"
            >
              {connecting ? 'Connecting Nostr…' : 'Connect Nostr Identity'}
            </button>
          ) : (
            <div className="text-xs font-medium text-emerald-300">
              Nostr identity connected &amp; ready
            </div>
          )}

          <button
            onClick={onClose}
            className="w-full cursor-pointer rounded-xl bg-gradient-to-r from-cyan-400 to-sky-500 px-7 py-2.5 text-sm font-bold text-slate-950 shadow-[0_0_24px_rgba(34,211,238,0.4)] transition hover:from-cyan-300 hover:to-sky-400 sm:w-auto"
          >
            Launch
          </button>
        </div>
      </div>
    </div>
  );
};
