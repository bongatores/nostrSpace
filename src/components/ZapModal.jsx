import React, { useEffect, useState } from 'react';
import { NOSTR_CONSTANTS } from '../game/constants';

const PRESET_SATS = [100, 500, 1000, 5000];
const BECH32_CHARSET = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';

/** Decode a bech32 LNURL string into its HTTPS endpoint URL. */
function decodeLnurl(lnurl) {
  const clean = String(lnurl || '').trim().toLowerCase();
  const sepIdx = clean.lastIndexOf('1');
  if (sepIdx < 1 || sepIdx + 7 > clean.length) {
    throw new Error('Invalid LNURL format');
  }
  const dataPart = clean.slice(sepIdx + 1, clean.length - 6);
  const words = [];
  for (let i = 0; i < dataPart.length; i += 1) {
    const val = BECH32_CHARSET.indexOf(dataPart[i]);
    if (val === -1) throw new Error('Invalid bech32 character in LNURL');
    words.push(val);
  }
  const bytes = [];
  let acc = 0;
  let bits = 0;
  for (const w of words) {
    acc = (acc << 5) | w;
    bits += 5;
    while (bits >= 8) {
      bits -= 8;
      bytes.push((acc >> bits) & 0xff);
    }
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function resolveLnurlPayEndpoint(target) {
  const clean = String(target || '').trim();
  if (!clean) throw new Error('No Lightning address configured.');
  if (clean.includes('@')) {
    const [user, domain] = clean.split('@');
    if (!user || !domain) throw new Error('Invalid Lightning address.');
    return `https://${domain}/.well-known/lnurlp/${encodeURIComponent(user)}`;
  }
  if (clean.toLowerCase().startsWith('lnurl1')) {
    return decodeLnurl(clean);
  }
  if (clean.startsWith('https://') || clean.startsWith('http://')) {
    return clean;
  }
  throw new Error('Unsupported Lightning destination.');
}

export const ZapModal = ({ onClose }) => {
  const envLnAddress = (import.meta.env.VITE_LIGHTNING_ADDRESS || '').trim();
  const lnTarget = envLnAddress || NOSTR_CONSTANTS.KEYSEND_LNURL;
  const isLnAddress = lnTarget.includes('@');

  const [sats, setSats] = useState(500);
  const [customSats, setCustomSats] = useState('500');
  const [status, setStatus] = useState('idle'); // idle | paying | success | error
  const [errorMsg, setErrorMsg] = useState('');
  const [copied, setCopied] = useState(false);

  const hasWebLN = typeof window !== 'undefined' && Boolean(window.webln);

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

  const handleSelectPreset = (amount) => {
    setSats(amount);
    setCustomSats(String(amount));
    if (status === 'error') {
      setStatus('idle');
      setErrorMsg('');
    }
  };

  const handleCustomChange = (e) => {
    const raw = e.target.value.replace(/[^\d]/g, '');
    setCustomSats(raw);
    const parsed = parseInt(raw, 10);
    setSats(Number.isFinite(parsed) && parsed > 0 ? parsed : 0);
    if (status === 'error') {
      setStatus('idle');
      setErrorMsg('');
    }
  };

  const stopHotkeys = (e) => {
    e.stopPropagation();
  };

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(lnTarget);
      }
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      setErrorMsg('Clipboard access blocked. Please copy the address manually.');
    }
  };

  const handleWebLNZap = async () => {
    if (!sats || sats < 1) {
      setStatus('error');
      setErrorMsg('Enter an amount of at least 1 sat.');
      return;
    }
    if (typeof window === 'undefined' || !window.webln) {
      setStatus('error');
      setErrorMsg('No WebLN browser wallet detected. Use "Open in Lightning Wallet" or copy the address below.');
      return;
    }

    setStatus('paying');
    setErrorMsg('');

    try {
      await window.webln.enable();
      const endpoint = resolveLnurlPayEndpoint(lnTarget);
      const metaRes = await fetch(endpoint);
      if (!metaRes.ok) {
        throw new Error(`LNURL-pay lookup failed (${metaRes.status}).`);
      }
      const meta = await metaRes.json();
      if (meta?.status === 'ERROR' || !meta?.callback) {
        throw new Error(meta?.reason || 'Recipient Lightning endpoint returned an error.');
      }

      const amountMsat = sats * 1000;
      if (typeof meta.minSendable === 'number' && amountMsat < meta.minSendable) {
        throw new Error(`Minimum zap is ${Math.ceil(meta.minSendable / 1000)} sats.`);
      }
      if (typeof meta.maxSendable === 'number' && amountMsat > meta.maxSendable) {
        throw new Error(`Maximum zap is ${Math.floor(meta.maxSendable / 1000)} sats.`);
      }

      const sep = meta.callback.includes('?') ? '&' : '?';
      const invRes = await fetch(`${meta.callback}${sep}amount=${amountMsat}`);
      if (!invRes.ok) {
        throw new Error(`Invoice request failed (${invRes.status}).`);
      }
      const inv = await invRes.json();
      if (inv?.status === 'ERROR' || !inv?.pr) {
        throw new Error(inv?.reason || 'Could not obtain a Lightning invoice.');
      }

      await window.webln.sendPayment(inv.pr);
      setStatus('success');
    } catch (err) {
      setStatus('error');
      setErrorMsg(
        err?.message || 'Zap could not be completed. Try "Open in Lightning Wallet" or copy the address below.'
      );
    }
  };

  const lightningHref = `lightning:${lnTarget}`;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
      onKeyDown={stopHotkeys}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="zap-modal-title"
        className="relative w-full max-w-md overflow-hidden rounded-2xl border border-amber-400/40 bg-slate-950/94 p-6 text-white shadow-[0_0_55px_rgba(251,191,36,0.2)]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={stopHotkeys}
      >
        {/* Header */}
        <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
          <div className="flex items-center gap-2">
            <span className="text-lg leading-none" aria-hidden="true">
              ⚡
            </span>
            <div>
              <h3 id="zap-modal-title" className="text-base font-extrabold tracking-tight text-amber-200">
                Zap NostrSpace
              </h3>
              <p className="text-[11px] text-slate-400">Support open-source development with Bitcoin sats</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close zap modal"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg border border-white/10 text-xl text-slate-300 transition hover:border-amber-400/50 hover:text-white"
          >
            &times;
          </button>
        </div>

        {status === 'success' ? (
          <div className="space-y-4 py-3 text-center">
            <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full border border-amber-300/50 bg-amber-500/20 text-3xl shadow-[0_0_30px_rgba(251,191,36,0.35)]">
              ⚡
            </div>
            <div>
              <div className="text-lg font-extrabold text-amber-200">
                Thank you for zapping NostrSpace! ⚡
              </div>
              <p className="mt-1 text-xs text-slate-300">
                Your <span className="font-mono font-bold text-amber-300">{sats.toLocaleString()} sats</span> boost
                helps keep the Nostr galaxy flying.
              </p>
            </div>
            <div className="flex justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setStatus('idle')}
                className="cursor-pointer rounded-xl border border-amber-400/40 bg-amber-500/15 px-4 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-500/25"
              >
                Zap Again
              </button>
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-xl bg-gradient-to-r from-amber-400 to-orange-400 px-5 py-2 text-xs font-bold text-slate-950 transition hover:from-amber-300 hover:to-orange-300"
              >
                Back to Game
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Preset Amounts */}
            <div>
              <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                Choose Amount (BTC sats)
              </div>
              <div className="grid grid-cols-4 gap-2">
                {PRESET_SATS.map((amount) => {
                  const selected = sats === amount;
                  return (
                    <button
                      key={amount}
                      type="button"
                      onClick={() => handleSelectPreset(amount)}
                      className={`cursor-pointer rounded-xl border px-2 py-2 font-mono text-xs font-bold transition ${
                        selected
                          ? 'border-amber-300 bg-amber-400/25 text-amber-100 shadow-[0_0_16px_rgba(251,191,36,0.25)]'
                          : 'border-white/10 bg-slate-900/75 text-slate-200 hover:border-amber-400/40 hover:bg-amber-500/10'
                      }`}
                    >
                      ⚡ {amount.toLocaleString()}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Custom Sats Input */}
            <div>
              <label htmlFor="zap-custom-sats" className="mb-1.5 block text-xs font-medium text-slate-300">
                Custom sats
              </label>
              <div className="relative">
                <input
                  id="zap-custom-sats"
                  type="text"
                  inputMode="numeric"
                  value={customSats}
                  onChange={handleCustomChange}
                  onKeyDown={stopHotkeys}
                  placeholder="500"
                  className="w-full rounded-xl border border-amber-400/30 bg-slate-900/90 px-3.5 py-2.5 pr-14 font-mono text-sm font-semibold text-white placeholder-slate-500 outline-none transition focus:border-amber-400 focus:ring-1 focus:ring-amber-400/40"
                />
                <span className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 font-mono text-xs font-semibold text-amber-300/80">
                  sats
                </span>
              </div>
            </div>

            {/* Primary 1-Click WebLN Zap */}
            <button
              type="button"
              onClick={handleWebLNZap}
              disabled={status === 'paying' || sats < 1}
              className="w-full cursor-pointer rounded-xl bg-gradient-to-r from-amber-400 to-orange-500 px-4 py-3 text-sm font-extrabold text-slate-950 shadow-[0_0_24px_rgba(251,191,36,0.3)] transition hover:from-amber-300 hover:to-orange-400 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {status === 'paying'
                ? 'Requesting Lightning Invoice…'
                : hasWebLN
                  ? `⚡ Zap ${sats.toLocaleString()} sats with WebLN`
                  : `⚡ Zap ${sats.toLocaleString()} sats (WebLN)`}
            </button>

            {status === 'error' && errorMsg && (
              <div
                role="alert"
                className="rounded-xl border border-rose-400/40 bg-rose-950/60 px-3 py-2 text-xs leading-relaxed text-rose-200"
              >
                {errorMsg}
              </div>
            )}

            {/* Lightning Address / LNURL fallback */}
            <div className="rounded-xl border border-white/10 bg-slate-900/70 p-3">
              <div className="mb-1 flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                <span>{isLnAddress ? 'Lightning Address' : 'LNURL'}</span>
                <button
                  type="button"
                  onClick={handleCopy}
                  className="cursor-pointer rounded-md border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 font-mono text-[10px] font-bold text-amber-200 transition hover:bg-amber-500/30"
                >
                  {copied ? 'COPIED!' : 'COPY'}
                </button>
              </div>
              <div className="truncate font-mono text-xs text-slate-200" title={lnTarget}>
                {lnTarget}
              </div>
            </div>

            {/* Mobile / Non-WebLN Wallet Link */}
            <div className="flex flex-col gap-2 sm:flex-row">
              <a
                href={lightningHref}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl border border-amber-400/45 bg-amber-500/15 px-4 py-2.5 text-xs font-bold text-amber-100 transition hover:bg-amber-500/25"
              >
                Open in Lightning Wallet ↗
              </a>
              <button
                type="button"
                onClick={handleCopy}
                className="cursor-pointer rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-xs font-semibold text-slate-200 transition hover:bg-white/10"
              >
                {copied ? 'Copied!' : isLnAddress ? 'Copy Address' : 'Copy LNURL'}
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
