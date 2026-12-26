import React, { useEffect, useRef, useState } from 'react';

const STICK_RADIUS = 38;

const HoldButton = ({
  label,
  sizeClass = 'h-12 w-12 text-xs',
  colorClass = 'border-white/25 bg-slate-900/75 text-white',
  activeClass = 'scale-95 border-cyan-300 bg-cyan-500/45 text-white',
  onPressChange,
}) => {
  const [pressed, setPressed] = useState(false);
  const pointerIdRef = useRef(null);
  const onPressChangeRef = useRef(onPressChange);
  onPressChangeRef.current = onPressChange;

  useEffect(() => {
    const releaseIfActive = (pointerId = null) => {
      if (pointerIdRef.current === null) return;
      if (pointerId !== null && pointerId !== pointerIdRef.current) return;
      pointerIdRef.current = null;
      setPressed(false);
      onPressChangeRef.current?.(false);
    };

    const onWindowPointerEnd = (e) => releaseIfActive(e.pointerId);
    const onWindowBlur = () => releaseIfActive(null);
    const onVisibility = () => {
      if (document.hidden) releaseIfActive(null);
    };

    window.addEventListener('pointerup', onWindowPointerEnd);
    window.addEventListener('pointercancel', onWindowPointerEnd);
    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pointerup', onWindowPointerEnd);
      window.removeEventListener('pointercancel', onWindowPointerEnd);
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      releaseIfActive(null);
    };
  }, []);

  return (
    <button
      type="button"
      onPointerDown={(e) => {
        e.preventDefault();
        e.stopPropagation();
        pointerIdRef.current = e.pointerId;
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore if capture unsupported
        }
        setPressed(true);
        onPressChangeRef.current?.(true);
      }}
      onPointerUp={(e) => {
        if (e.pointerId === pointerIdRef.current) {
          e.preventDefault();
          e.stopPropagation();
          pointerIdRef.current = null;
          setPressed(false);
          onPressChangeRef.current?.(false);
        }
      }}
      onPointerCancel={(e) => {
        if (e.pointerId === pointerIdRef.current) {
          pointerIdRef.current = null;
          setPressed(false);
          onPressChangeRef.current?.(false);
        }
      }}
      onLostPointerCapture={(e) => {
        if (e.pointerId === pointerIdRef.current) {
          pointerIdRef.current = null;
          setPressed(false);
          onPressChangeRef.current?.(false);
        }
      }}
      onContextMenu={(e) => e.preventDefault()}
      style={{ touchAction: 'none' }}
      className={`pointer-events-auto flex select-none items-center justify-center rounded-full border font-bold tracking-wide shadow-lg transition-transform ${sizeClass} ${
        pressed ? activeClass : colorClass
      }`}
    >
      {label}
    </button>
  );
};

export const TouchControls = React.memo(function TouchControls({
  mode = 'space', // 'space' | 'planet' | 'base' | 'turret'
  onStickChange,
  onLookDelta,
  onControlChange,
}) {
  const [knob, setKnob] = useState({ x: 0, y: 0, active: false });
  const stickPointerRef = useRef(null);
  const stickOriginRef = useRef({ x: 0, y: 0 });
  const lookPointerRef = useRef(null);
  const lookLastRef = useRef({ x: 0, y: 0 });

  const onStickRef = useRef(onStickChange);
  const onLookRef = useRef(onLookDelta);
  const onControlRef = useRef(onControlChange);
  onStickRef.current = onStickChange;
  onLookRef.current = onLookDelta;
  onControlRef.current = onControlChange;

  useEffect(() => {
    const resetAll = () => {
      stickPointerRef.current = null;
      lookPointerRef.current = null;
      setKnob({ x: 0, y: 0, active: false });
      onStickRef.current?.(0, 0);
      onControlRef.current?.('fire', false);
      onControlRef.current?.('fly', false);
      onControlRef.current?.('boost', false);
      onControlRef.current?.('brake', false);
      onControlRef.current?.('up', false);
      onControlRef.current?.('jump', false);
      onControlRef.current?.('roll', 0);
    };

    const onWindowBlur = () => resetAll();
    const onVisibility = () => {
      if (document.hidden) resetAll();
    };

    window.addEventListener('blur', onWindowBlur);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('blur', onWindowBlur);
      document.removeEventListener('visibilitychange', onVisibility);
      resetAll();
    };
  }, [mode]);

  const updateStick = (clientX, clientY) => {
    const dx = clientX - stickOriginRef.current.x;
    const dy = clientY - stickOriginRef.current.y;
    const dist = Math.hypot(dx, dy);
    const clamped = Math.min(dist, STICK_RADIUS);
    const angle = Math.atan2(dy, dx);
    const kx = dist > 0.001 ? Math.cos(angle) * clamped : 0;
    const ky = dist > 0.001 ? Math.sin(angle) * clamped : 0;
    setKnob({ x: kx, y: ky, active: true });
    // Normalized: x in [-1, 1] (right positive), y in [-1, 1] (up positive)
    onStickRef.current?.(kx / STICK_RADIUS, -ky / STICK_RADIUS);
  };

  const showStick = mode !== 'turret';

  return (
    <div className="pointer-events-none fixed inset-0 z-10 select-none overflow-hidden">
      {/* Touch-drag look zone (full screen in turret mode, right 60% otherwise) */}
      <div
        onPointerDown={(e) => {
          if (lookPointerRef.current !== null) return;
          e.preventDefault();
          lookPointerRef.current = e.pointerId;
          lookLastRef.current = { x: e.clientX, y: e.clientY };
          try {
            e.currentTarget.setPointerCapture(e.pointerId);
          } catch {
            // ignore
          }
        }}
        onPointerMove={(e) => {
          if (e.pointerId !== lookPointerRef.current) return;
          const dx = e.clientX - lookLastRef.current.x;
          const dy = e.clientY - lookLastRef.current.y;
          lookLastRef.current = { x: e.clientX, y: e.clientY };
          if (dx !== 0 || dy !== 0) {
            onLookRef.current?.(dx, dy);
          }
        }}
        onPointerUp={(e) => {
          if (e.pointerId === lookPointerRef.current) {
            lookPointerRef.current = null;
          }
        }}
        onPointerCancel={(e) => {
          if (e.pointerId === lookPointerRef.current) {
            lookPointerRef.current = null;
          }
        }}
        onLostPointerCapture={(e) => {
          if (e.pointerId === lookPointerRef.current) {
            lookPointerRef.current = null;
          }
        }}
        style={{ touchAction: 'none' }}
        className={`pointer-events-auto fixed bottom-0 top-14 ${
          mode === 'turret' ? 'left-0 right-0' : 'left-[40%] right-0'
        }`}
      />

      {/* Left virtual thumbstick + space roll buttons */}
      {showStick && (
        <div className="fixed bottom-4 left-3 z-20 flex flex-col items-center gap-2">
          {mode === 'space' && (
            <div className="flex items-center gap-2">
              <HoldButton
                label="⟲"
                sizeClass="h-10 w-10 text-base"
                colorClass="border-white/20 bg-slate-950/75 text-slate-200"
                activeClass="scale-95 border-cyan-300 bg-cyan-500/45 text-white"
                onPressChange={(on) => onControlRef.current?.('roll', on ? -1 : 0)}
              />
              <HoldButton
                label="⟳"
                sizeClass="h-10 w-10 text-base"
                colorClass="border-white/20 bg-slate-950/75 text-slate-200"
                activeClass="scale-95 border-cyan-300 bg-cyan-500/45 text-white"
                onPressChange={(on) => onControlRef.current?.('roll', on ? 1 : 0)}
              />
            </div>
          )}

          <div
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              const rect = e.currentTarget.getBoundingClientRect();
              stickOriginRef.current = {
                x: rect.left + rect.width / 2,
                y: rect.top + rect.height / 2,
              };
              stickPointerRef.current = e.pointerId;
              try {
                e.currentTarget.setPointerCapture(e.pointerId);
              } catch {
                // ignore
              }
              updateStick(e.clientX, e.clientY);
            }}
            onPointerMove={(e) => {
              if (e.pointerId !== stickPointerRef.current) return;
              e.preventDefault();
              updateStick(e.clientX, e.clientY);
            }}
            onPointerUp={(e) => {
              if (e.pointerId !== stickPointerRef.current) return;
              stickPointerRef.current = null;
              setKnob({ x: 0, y: 0, active: false });
              onStickRef.current?.(0, 0);
            }}
            onPointerCancel={(e) => {
              if (e.pointerId !== stickPointerRef.current) return;
              stickPointerRef.current = null;
              setKnob({ x: 0, y: 0, active: false });
              onStickRef.current?.(0, 0);
            }}
            onLostPointerCapture={(e) => {
              if (e.pointerId !== stickPointerRef.current) return;
              stickPointerRef.current = null;
              setKnob({ x: 0, y: 0, active: false });
              onStickRef.current?.(0, 0);
            }}
            style={{ touchAction: 'none' }}
            className="pointer-events-auto relative flex h-24 w-24 items-center justify-center rounded-full border-2 border-white/25 bg-slate-950/55 shadow-inner"
          >
            <div
              className={`h-11 w-11 rounded-full border transition-colors ${
                knob.active
                  ? 'border-cyan-200 bg-cyan-400/75 shadow-[0_0_16px_rgba(34,211,238,0.6)]'
                  : 'border-white/35 bg-white/30'
              }`}
              style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
            />
          </div>
        </div>
      )}

      {/* Right thumb-arc action buttons (mode-aware) */}
      <div className="fixed bottom-4 right-3 z-20 flex flex-col items-end gap-2">
        {mode === 'space' && (
          <>
            <div className="flex items-center gap-2">
              <HoldButton
                label="UP"
                sizeClass="h-11 w-11 text-[11px]"
                colorClass="border-teal-300/35 bg-slate-950/75 text-teal-200"
                activeClass="scale-95 border-teal-300 bg-teal-500/50 text-white"
                onPressChange={(on) => onControlRef.current?.('up', on)}
              />
              <HoldButton
                label="BOOST"
                sizeClass="h-12 w-12 text-[10px]"
                colorClass="border-sky-300/40 bg-sky-950/75 text-sky-200"
                activeClass="scale-95 border-sky-200 bg-sky-500/55 text-white"
                onPressChange={(on) => onControlRef.current?.('boost', on)}
              />
              <HoldButton
                label="FIRE"
                sizeClass="h-16 w-16 text-xs"
                colorClass="border-rose-400/60 bg-rose-950/80 text-rose-100"
                activeClass="scale-95 border-rose-300 bg-rose-500/70 text-white"
                onPressChange={(on) => onControlRef.current?.('fire', on)}
              />
            </div>
            <div className="flex items-center gap-2">
              <HoldButton
                label="BRAKE"
                sizeClass="h-11 w-11 text-[10px]"
                colorClass="border-white/25 bg-slate-950/75 text-slate-200"
                activeClass="scale-95 border-amber-300 bg-amber-500/50 text-white"
                onPressChange={(on) => onControlRef.current?.('brake', on)}
              />
              <HoldButton
                label="FLY"
                sizeClass="h-14 w-14 text-xs"
                colorClass="border-cyan-400/55 bg-cyan-950/80 text-cyan-100"
                activeClass="scale-95 border-cyan-200 bg-cyan-500/60 text-white"
                onPressChange={(on) => onControlRef.current?.('fly', on)}
              />
            </div>
          </>
        )}

        {mode === 'planet' && (
          <>
            <div className="flex items-center gap-2">
              <HoldButton
                label="RUN"
                sizeClass="h-12 w-12 text-[11px]"
                colorClass="border-sky-300/40 bg-sky-950/75 text-sky-200"
                activeClass="scale-95 border-sky-200 bg-sky-500/55 text-white"
                onPressChange={(on) => onControlRef.current?.('boost', on)}
              />
              <HoldButton
                label="FIRE"
                sizeClass="h-16 w-16 text-xs"
                colorClass="border-rose-400/60 bg-rose-950/80 text-rose-100"
                activeClass="scale-95 border-rose-300 bg-rose-500/70 text-white"
                onPressChange={(on) => onControlRef.current?.('fire', on)}
              />
            </div>
            <HoldButton
              label="JUMP"
              sizeClass="h-14 w-14 text-xs"
              colorClass="border-cyan-400/55 bg-cyan-950/80 text-cyan-100"
              activeClass="scale-95 border-cyan-200 bg-cyan-500/60 text-white"
              onPressChange={(on) => onControlRef.current?.('jump', on)}
            />
          </>
        )}

        {mode === 'base' && (
          <HoldButton
            label="RUN"
            sizeClass="h-12 w-12 text-[11px]"
            colorClass="border-sky-300/40 bg-sky-950/75 text-sky-200"
            activeClass="scale-95 border-sky-200 bg-sky-500/55 text-white"
            onPressChange={(on) => onControlRef.current?.('boost', on)}
          />
        )}

        {mode === 'turret' && (
          <HoldButton
            label="FIRE"
            sizeClass="h-18 w-18 text-sm"
            colorClass="border-rose-400/65 bg-rose-950/85 text-rose-100"
            activeClass="scale-95 border-rose-300 bg-rose-500/75 text-white"
            onPressChange={(on) => onControlRef.current?.('fire', on)}
          />
        )}
      </div>
    </div>
  );
});
