import React, { useEffect, useState } from 'react';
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

function getInitialCallsign(playerName, initialCallsign) {
  try {
    const saved = localStorage.getItem('nostr-callsign');
    if (saved) return saved;
  } catch {
    // Ignore storage access errors
  }
  return initialCallsign || playerName || '';
}

function formatUpdatedAgo(updatedAt) {
  if (!updatedAt) return null;
  const ts = typeof updatedAt === 'number' && updatedAt < 1e12 ? updatedAt * 1000 : Number(updatedAt);
  if (!Number.isFinite(ts)) return null;
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'live';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  return `${Math.floor(diffMin / 60)}h ago`;
}

export const LobbyModal = ({
  inGame = false,
  onClose,
  onCreateLobby,
  onJoinLobby,
  onRefreshLobbies,
  lobbies = [],
  loadingLobbies = false,
  connecting = false,
  nostrConnected = false,
  hasNostrExtension,
  playerName = '',
  initialCallsign = '',
  telegramProfile = null,
  currentLobby = null,
  onCopyInvite,
  onOpenZap,
  adsGramReady = false,
  watchingAd = false,
  onWatchRewardedAd,
  alloy = null,
  initialJoinCode = '',
  ready = false,
}) => {
  const extensionAvailable =
    hasNostrExtension !== undefined
      ? Boolean(hasNostrExtension)
      : typeof window !== 'undefined' && Boolean(window.nostr);

  const [activeTab, setActiveTab] = useState('play');
  const [useExtension, setUseExtension] = useState(() => extensionAvailable);
  const [userToggledExtension, setUserToggledExtension] = useState(false);
  const [callsign, setCallsign] = useState(() => getInitialCallsign(playerName, initialCallsign));
  const [userEditedCallsign, setUserEditedCallsign] = useState(false);
  const [lobbyName, setLobbyName] = useState('My Nostr Galaxy');
  const [isPublicLobby, setIsPublicLobby] = useState(true);
  const [joinCode, setJoinCode] = useState(initialJoinCode || '');
  const [copiedInvite, setCopiedInvite] = useState(false);

  useEffect(() => {
    if (!userToggledExtension) {
      setUseExtension(extensionAvailable);
    }
  }, [extensionAvailable, userToggledExtension]);

  useEffect(() => {
    if (userEditedCallsign) return;
    if (initialCallsign && (!callsign || callsign === 'Guest Pilot')) {
      setCallsign(initialCallsign);
    } else if (!callsign && playerName) {
      setCallsign(playerName);
    }
  }, [playerName, initialCallsign, callsign, userEditedCallsign]);

  useEffect(() => {
    if (initialJoinCode) {
      setJoinCode(initialJoinCode);
    }
  }, [initialJoinCode]);

  const effectiveUseExtension = extensionAvailable && useExtension;
  const trimmedCallsign = callsign.trim();
  const trimmedLobbyName = lobbyName.trim() || 'My Nostr Galaxy';
  const trimmedJoinCode = joinCode.trim();

  const handleToggleExtension = (nextVal) => {
    setUserToggledExtension(true);
    setUseExtension(nextVal);
  };

  const handleCallsignChange = (e) => {
    setUserEditedCallsign(true);
    setCallsign(e.target.value);
  };

  const handleCreate = (e) => {
    e?.preventDefault?.();
    if (connecting || !ready) return;
    onCreateLobby?.(trimmedLobbyName, trimmedCallsign, effectiveUseExtension, isPublicLobby);
  };

  const handleJoinCode = (e) => {
    e?.preventDefault?.();
    if (connecting || !ready || !trimmedJoinCode) return;
    onJoinLobby?.(trimmedJoinCode, trimmedCallsign, effectiveUseExtension);
  };

  const handleJoinPublic = (hostPeerId) => {
    if (connecting || !ready || !hostPeerId) return;
    onJoinLobby?.(hostPeerId, trimmedCallsign, effectiveUseExtension);
  };

  const handleCopy = () => {
    onCopyInvite?.();
    setCopiedInvite(true);
    setTimeout(() => setCopiedInvite(false), 1800);
  };

  const stopInputHotkeys = (e) => {
    e.stopPropagation();
  };

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${
        inGame
          ? 'bg-black/65 backdrop-blur-sm'
          : 'bg-gradient-to-b from-slate-950/35 via-transparent to-slate-950/55'
      }`}
    >
      <div
        className={`relative max-h-full w-full max-w-2xl overflow-y-auto rounded-2xl border border-cyan-400/35 p-5 text-white shadow-[0_0_60px_rgba(34,211,238,0.18)] sm:p-6 ${
          inGame ? 'bg-slate-950/92' : 'bg-slate-950/70 backdrop-blur-md'
        }`}
      >
        {/* Close button only when reopened from inside an active game */}
        {inGame && onClose && (
          <button
            onClick={onClose}
            aria-label="Close modal"
            className="absolute right-4 top-4 flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 text-xl text-slate-300 transition hover:border-cyan-400/40 hover:text-white"
          >
            &times;
          </button>
        )}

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
          <p className="mx-auto mt-1.5 max-w-lg text-sm text-slate-300">
            Fly a live Nostr galaxy with up to <span className="font-semibold text-cyan-300">20 pilots</span> per
            lobby. Every <span className="font-semibold text-rose-300">Nostr note</span> spawns a hostile fighter.
          </p>
        </div>

        {/* Tabs */}
        <div className="mb-4 flex flex-wrap gap-2 border-b border-white/10 pb-2.5">
          <button
            onClick={() => setActiveTab('play')}
            className={`cursor-pointer rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
              activeTab === 'play'
                ? 'bg-cyan-500/20 text-cyan-200 ring-1 ring-cyan-400/50'
                : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            Play / Lobbies
          </button>
          <button
            onClick={() => setActiveTab('controls')}
            className={`cursor-pointer rounded-lg px-4 py-1.5 text-sm font-semibold transition ${
              activeTab === 'controls'
                ? 'bg-sky-500/20 text-sky-200 ring-1 ring-sky-400/50'
                : 'text-slate-400 hover:bg-white/5 hover:text-slate-200'
            }`}
          >
            Controls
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

        {/* Tab Content */}
        {activeTab === 'play' && (
          <div className="space-y-4">
            {/* Pilot Identity Bar: Telegram Profile (private) on Telegram, Nostr Identity on Web */}
            {telegramProfile ? (
              <div className="rounded-xl border border-sky-400/35 bg-sky-950/25 p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    {telegramProfile.photoUrl ? (
                      <img
                        src={telegramProfile.photoUrl}
                        alt={telegramProfile.name}
                        className="h-9 w-9 shrink-0 rounded-full border border-sky-300/50 object-cover"
                      />
                    ) : (
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-sky-300/40 bg-sky-500/25 text-sm font-bold text-sky-100">
                        {(telegramProfile.name || 'T').slice(0, 1).toUpperCase()}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="truncate text-sm font-bold text-sky-100">
                        {telegramProfile.name}
                      </div>
                      <div className="truncate text-[11px] text-sky-300/80">
                        {telegramProfile.username ? `@${telegramProfile.username}` : 'Telegram Pilot'}
                      </div>
                    </div>
                  </div>
                  <span className="rounded-full border border-emerald-400/35 bg-emerald-500/15 px-2.5 py-0.5 text-[10px] font-semibold text-emerald-200">
                    Private · Never sent to Nostr
                  </span>
                </div>

                <div className="mt-3 flex items-center gap-2">
                  <label htmlFor="nostr-callsign" className="shrink-0 text-xs font-medium text-slate-300">
                    Pilot Name
                  </label>
                  <input
                    id="nostr-callsign"
                    type="text"
                    value={callsign}
                    onChange={handleCallsignChange}
                    onKeyDown={stopInputHotkeys}
                    maxLength={28}
                    placeholder={telegramProfile.name || 'Pilot callsign'}
                    className="w-full rounded-lg border border-sky-400/30 bg-slate-900/90 px-3 py-1.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-sky-400 focus:ring-1 focus:ring-sky-400/40"
                  />
                </div>
              </div>
            ) : (
            <div className="rounded-xl border border-violet-400/30 bg-violet-950/25 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span
                    className={`h-2.5 w-2.5 rounded-full ${
                      nostrConnected
                        ? 'bg-emerald-400 shadow-[0_0_8px_#34d399]'
                        : connecting
                          ? 'animate-pulse bg-amber-400'
                          : 'bg-cyan-400'
                    }`}
                  />
                  <span className="text-xs font-semibold uppercase tracking-wider text-violet-200">
                    Nostr Pilot Identity
                  </span>
                </div>
                {(nostrConnected || connecting) && (
                  <span className="rounded-full border border-white/10 bg-white/5 px-2.5 py-0.5 text-[11px] font-medium text-slate-300">
                    {nostrConnected
                      ? `Connected${playerName ? ` · ${playerName}` : ''}`
                      : 'Connecting to relays…'}
                  </span>
                )}
              </div>

              <p className="mt-1.5 text-xs leading-relaxed text-slate-300">
                Every pilot enters with a cryptographic Nostr identity—using your{' '}
                <span className="font-mono text-cyan-200">window.nostr</span> browser extension if available, or an
                automatic persistent Nostr keypair generated locally.
              </p>

              <div className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                {extensionAvailable ? (
                  <label className="inline-flex cursor-pointer items-center gap-2.5 rounded-lg border border-white/10 bg-slate-900/70 px-3 py-2 text-xs font-medium text-slate-200 transition hover:border-cyan-400/40">
                    <input
                      type="checkbox"
                      checked={effectiveUseExtension}
                      onChange={(e) => handleToggleExtension(e.target.checked)}
                      className="h-4 w-4 cursor-pointer accent-cyan-400"
                    />
                    <span>
                      {effectiveUseExtension ? 'Use Browser Nostr Extension' : 'Auto Nostr Key'}
                    </span>
                  </label>
                ) : (
                  <div className="inline-flex items-center gap-2 rounded-lg border border-white/10 bg-slate-900/60 px-3 py-2 text-xs text-slate-300">
                    <span className="h-1.5 w-1.5 rounded-full bg-cyan-400" />
                    <span>Auto Nostr Key (persistent local keypair)</span>
                  </div>
                )}

                {!effectiveUseExtension && (
                  <div className="flex flex-1 items-center gap-2 sm:max-w-xs">
                    <label htmlFor="nostr-callsign" className="shrink-0 text-xs font-medium text-slate-300">
                      Callsign
                    </label>
                    <input
                      id="nostr-callsign"
                      type="text"
                      value={callsign}
                      onChange={handleCallsignChange}
                      onKeyDown={stopInputHotkeys}
                      maxLength={28}
                      placeholder="Pilot callsign"
                      className="w-full rounded-lg border border-cyan-400/30 bg-slate-900/90 px-3 py-1.5 text-sm text-white placeholder-slate-500 outline-none transition focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400/40"
                    />
                  </div>
                )}
              </div>
            </div>
            )}

            {/* Active Lobby Banner when already in a lobby */}
            {inGame && currentLobby && (
              <div className="rounded-xl border border-emerald-400/40 bg-emerald-950/25 p-3.5">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-base font-bold text-emerald-100">
                        {currentLobby.name}
                      </span>
                      <span className="rounded-md border border-emerald-400/40 bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-200">
                        {currentLobby.isHost ? 'Host' : 'Connected'}
                      </span>
                      {currentLobby.isHost && (
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[11px] font-semibold ${
                            currentLobby.isPublic === false
                              ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                              : 'border-cyan-400/40 bg-cyan-500/15 text-cyan-200'
                          }`}
                        >
                          {currentLobby.isPublic === false ? 'Private' : 'Public'}
                        </span>
                      )}
                      <span className="font-mono text-xs text-cyan-200">
                        {currentLobby.playerCount} / {currentLobby.maxPlayers} pilots
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-300">
                      Resume flying in this lobby, copy an invite link, or switch to another lobby below.
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={handleCopy}
                      className="cursor-pointer rounded-lg border border-cyan-400/45 bg-cyan-500/15 px-3 py-2 text-xs font-semibold text-cyan-100 transition hover:bg-cyan-500/30"
                    >
                      {copiedInvite ? 'Invite Copied!' : 'Copy Invite Link'}
                    </button>
                    {onClose && (
                      <button
                        type="button"
                        onClick={onClose}
                        className="cursor-pointer rounded-lg bg-gradient-to-r from-emerald-400 to-cyan-400 px-4 py-2 text-xs font-bold text-slate-950 shadow-[0_0_18px_rgba(52,211,153,0.35)] transition hover:from-emerald-300 hover:to-cyan-300"
                      >
                        Resume Game
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Create & Join Grid */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* Create Your Own Lobby */}
              <form
                onSubmit={handleCreate}
                className="flex flex-col justify-between rounded-xl border border-cyan-400/30 bg-slate-900/70 p-3.5"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-cyan-200">Create Your Own Lobby</h3>
                    <span className="rounded-full border border-cyan-400/35 bg-cyan-500/15 px-2 py-0.5 font-mono text-[10px] font-semibold text-cyan-200">
                      Max 20 players
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-slate-400">
                    Host a new sector and invite friends with your link.
                  </p>
                  <input
                    type="text"
                    value={lobbyName}
                    onChange={(e) => setLobbyName(e.target.value)}
                    onKeyDown={stopInputHotkeys}
                    maxLength={40}
                    placeholder="Nova Sector"
                    aria-label="Lobby Name"
                    className="mt-2.5 w-full rounded-lg border border-white/15 bg-slate-950/90 px-3 py-2 text-sm text-white placeholder-slate-500 outline-none transition focus:border-cyan-400 focus:ring-1 focus:ring-cyan-400/40"
                  />
                  <div className="mt-2.5 flex items-center gap-1.5 rounded-lg border border-white/10 bg-slate-950/75 p-1">
                    <button
                      type="button"
                      onClick={() => setIsPublicLobby(true)}
                      className={`flex-1 cursor-pointer rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                        isPublicLobby
                          ? 'bg-cyan-500/25 text-cyan-100 ring-1 ring-cyan-400/50'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Public
                    </button>
                    <button
                      type="button"
                      onClick={() => setIsPublicLobby(false)}
                      className={`flex-1 cursor-pointer rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                        !isPublicLobby
                          ? 'bg-amber-500/25 text-amber-100 ring-1 ring-amber-400/50'
                          : 'text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      Private
                    </button>
                  </div>
                  <p className="mt-1 text-[11px] text-slate-400">
                    {isPublicLobby
                      ? 'Listed publicly so other pilots can discover and join.'
                      : 'Hidden from public list — joinable only with your invite link.'}
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={connecting || !ready}
                  className="mt-3 w-full cursor-pointer rounded-xl bg-gradient-to-r from-cyan-400 to-sky-500 px-4 py-2.5 text-sm font-bold text-slate-950 shadow-[0_0_24px_rgba(34,211,238,0.35)] transition hover:from-cyan-300 hover:to-sky-400 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {!ready
                    ? 'Initializing Engine…'
                    : connecting
                      ? 'Entering Galaxy…'
                      : 'Create Lobby & Enter Game'}
                </button>
              </form>

              {/* Join a Friend's Lobby */}
              <form
                onSubmit={handleJoinCode}
                className="flex flex-col justify-between rounded-xl border border-violet-400/30 bg-slate-900/70 p-3.5"
              >
                <div>
                  <h3 className="text-sm font-bold text-violet-200">Join a Friend&apos;s Lobby</h3>
                  <p className="mt-1 text-xs text-slate-400">
                    Paste a lobby code or host peer ID from an invite link.
                  </p>
                  <input
                    type="text"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value)}
                    onKeyDown={stopInputHotkeys}
                    placeholder="Enter lobby code / host ID"
                    aria-label="Lobby Code or Host ID"
                    className="mt-2.5 w-full rounded-lg border border-white/15 bg-slate-950/90 px-3 py-2 font-mono text-xs text-white placeholder-slate-500 outline-none transition focus:border-violet-400 focus:ring-1 focus:ring-violet-400/40"
                  />
                </div>
                <button
                  type="submit"
                  disabled={connecting || !ready || !trimmedJoinCode}
                  className="mt-3 w-full cursor-pointer rounded-xl border border-violet-400/50 bg-violet-600/30 px-4 py-2.5 text-sm font-bold text-violet-100 transition hover:bg-violet-600/45 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {connecting ? 'Joining…' : 'Join Lobby'}
                </button>
              </form>
            </div>

            {/* Public Lobbies */}
            <div className="rounded-xl border border-white/10 bg-slate-900/60 p-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-white">Public Lobbies</h3>
                  <p className="text-[11px] text-slate-400">
                    Live sectors announced across Nostr relays
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onRefreshLobbies}
                  disabled={loadingLobbies}
                  className="cursor-pointer rounded-lg border border-white/15 bg-white/5 px-3 py-1.5 text-xs font-semibold text-cyan-200 transition hover:border-cyan-400/50 hover:bg-cyan-500/15 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {loadingLobbies ? 'Refreshing…' : 'Refresh'}
                </button>
              </div>

              {lobbies.length === 0 ? (
                <div className="rounded-lg border border-dashed border-white/10 bg-slate-950/60 px-4 py-5 text-center text-xs text-slate-400">
                  {loadingLobbies
                    ? 'Scanning Nostr relays for active lobbies…'
                    : 'No public lobbies found yet — create one and share your code!'}
                </div>
              ) : (
                <div className="max-h-48 space-y-2 overflow-y-auto pr-1">
                  {lobbies.map((lobby) => {
                    const maxPlayers = lobby.maxPlayers || 20;
                    const players = lobby.players ?? 0;
                    const isFull = players >= maxPlayers;
                    const updated = formatUpdatedAgo(lobby.updatedAt);
                    return (
                      <div
                        key={lobby.hostPeerId}
                        className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-slate-950/75 px-3 py-2"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            <span className="truncate text-sm font-semibold text-white">
                              {lobby.name || 'Unnamed Sector'}
                            </span>
                            {updated && (
                              <span className="shrink-0 text-[10px] text-slate-400">{updated}</span>
                            )}
                          </div>
                          <div className="truncate text-xs text-slate-400">
                            Host: <span className="text-slate-200">{lobby.hostName || 'Pilot'}</span>
                          </div>
                        </div>
                        <div className="flex shrink-0 items-center gap-2.5">
                          <span
                            className={`font-mono text-xs font-semibold ${
                              isFull ? 'text-rose-300' : 'text-cyan-300'
                            }`}
                          >
                            {players} / {maxPlayers}
                          </span>
                          <button
                            type="button"
                            onClick={() => handleJoinPublic(lobby.hostPeerId)}
                            disabled={isFull || connecting || !ready}
                            className="cursor-pointer rounded-lg border border-cyan-400/50 bg-cyan-500/20 px-3 py-1.5 text-xs font-bold text-cyan-100 transition hover:bg-cyan-500/35 disabled:cursor-not-allowed disabled:border-white/10 disabled:bg-white/5 disabled:text-slate-400"
                          >
                            {isFull ? 'Full' : 'Join'}
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        )}

        {activeTab === 'controls' && (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <KeyRow keys={['W', 'S']} label="Forward Thrust / Brake" />
            <KeyRow keys={['A', 'D']} label="RCS Left / Right" />
            <KeyRow keys={['R']} label="RCS Up Thruster / Planetary Liftoff" />
            <KeyRow keys={['Mouse']} label="Aim Camera (or Drag)" />
            <KeyRow keys={['Shift']} label="Afterburner Boost" />
            <KeyRow keys={['Space', 'F']} label="Fire Lasers (or Click)" />
            <KeyRow keys={['X']} label="Broadcast Position Beacon to Pilots" />
            <KeyRow keys={['Q', 'E']} label="Roll Left / Right" />
            <KeyRow keys={['O']} label="Claim Space / Build or Move Planet Base" />
            <KeyRow keys={['U']} label="Upgrade Planet Base Turret (On Foot)" />
            <KeyRow keys={['E']} label="Enter/Exit Planet Base Machine Gun (On Foot)" />
            <KeyRow keys={['B']} label="Exit / Board Ship / Enter Base" />
            <KeyRow keys={['V']} label="Inspect Nearby Base" />
            <KeyRow keys={['I']} label="Open Lobby & Help Menu" />
            <ul className="mt-1 space-y-1.5 text-xs leading-relaxed text-slate-300 sm:col-span-2">
              <li>
                <span className="font-semibold text-amber-300">Amber ring:</span> patrolling enemy.{' '}
                <span className="font-semibold text-rose-300">Red ring:</span> locked on you.{' '}
                <span className="font-semibold text-fuchsia-300">Pink ring:</span> chasing another pilot.
              </li>
              <li>
                Shoot asteroids, hostile ships, and planetary wildlife for alloy. Descend into a planet&apos;s
                atmosphere (landing gear deploys automatically), touch down gently on the surface, and press{' '}
                <span className="font-mono text-cyan-200">B</span> to exit your ship (or{' '}
                <span className="font-mono text-cyan-200">R</span> /{' '}
                <span className="font-mono text-cyan-200">W</span> to lift off again). Press{' '}
                <span className="font-mono text-cyan-200">O</span> on foot to build a base, and{' '}
                <span className="font-mono text-cyan-200">E</span> at a planetary outpost to man its machine gun.
              </li>
              <li>
                Player ships, enemy interceptors, and orbital bases feature custom procedural 3D aerospace models with
                retractable landing gear.
              </li>
            </ul>
          </div>
        )}

        {activeTab === 'nostr' && (
          <div className="space-y-3 text-sm text-slate-300">
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <div className="rounded-xl border border-rose-500/25 bg-rose-950/25 p-3">
                <div className="font-semibold text-rose-300">Kind 1 — Hostile Fighters</div>
                <p className="mt-1 text-xs text-slate-300">
                  Live Nostr notes spawn patrolling enemy interceptors (custom procedural 3D aerospace models) that lock
                  onto pilots in space and trigger predators when you land on planets.
                </p>
              </div>
              <div className="rounded-xl border border-violet-500/25 bg-violet-950/25 p-3">
                <div className="font-semibold text-violet-300">Kind 0 &amp; 30078 — Bases &amp; Lobbies</div>
                <p className="mt-1 text-xs text-slate-300">
                  Claim custom 3D orbital stations and planetary outposts with upgradeable turrets, and share 20-player
                  lobbies across Nostr relays.
                </p>
              </div>
              <div className="rounded-xl border border-emerald-500/25 bg-emerald-950/25 p-3">
                <div className="font-semibold text-emerald-300">Kind 30023, 1984 &amp; 9735 — Wildlife</div>
                <p className="mt-1 text-xs text-slate-300">
                  Articles spawn passive fauna, reports spawn hostile predators, and zaps spawn golden creatures—all
                  harvestable for alloy.
                </p>
              </div>
              <div className="rounded-xl border border-teal-500/25 bg-teal-950/25 p-3">
                <div className="font-semibold text-teal-300">56 Planets &amp; Spiral Galaxy</div>
                <p className="mt-1 text-xs text-slate-300">
                  Explore 7 planetary biomes across 14 star systems, asteroid belts, and black holes anchored by
                  Cypher Core.
                </p>
              </div>
            </div>
            <div className="rounded-lg border border-white/10 bg-white/5 px-3 py-2 text-xs text-slate-400">
              <span className="font-semibold text-slate-200">Active Relays:</span>{' '}
              {NOSTR_CONSTANTS.RELAYS.join(' · ')}
            </div>
          </div>
        )}

        {/* Footer utility actions */}
        {(onOpenZap || (adsGramReady && onWatchRewardedAd)) && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-3">
            <span className="text-[11px] text-slate-400">
              Open-source Nostr spaceflight · Support or earn bonus alloy
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {alloy !== null && adsGramReady && (
                <span className="rounded-lg border border-amber-400/35 bg-amber-500/10 px-2.5 py-1 font-mono text-xs font-semibold text-amber-200">
                  {alloy} alloy
                </span>
              )}
              {adsGramReady && onWatchRewardedAd && (
                <button
                  type="button"
                  onClick={onWatchRewardedAd}
                  disabled={watchingAd}
                  className="cursor-pointer rounded-lg border border-emerald-400/50 bg-emerald-500/15 px-3 py-1.5 text-xs font-semibold text-emerald-200 transition hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  {watchingAd ? 'Loading ad…' : '+150 Alloy (Ad)'}
                </button>
              )}
              {onOpenZap && (
                <button
                  type="button"
                  onClick={onOpenZap}
                  className="cursor-pointer rounded-lg border border-amber-400/50 bg-amber-500/15 px-3 py-1.5 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
                >
                  ⚡ Zap
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
