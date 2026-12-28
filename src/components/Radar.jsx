import React from 'react';
import { GAME_CONSTANTS } from '../game/constants';

const RANGE = GAME_CONSTANTS.RADAR_RANGE;

const CONTACT_STYLE = {
  'enemy-locked': { fill: '#fb4d6d', r: 14 },
  enemy: { fill: '#fbbf24', r: 11 },
  pilot: { fill: '#67e8f9', r: 12 },
  base: { fill: '#a78bfa', r: 8 },
  home: { fill: '#86efac', r: 12 },
  rock: { fill: '#94806f', r: 4 },
};

/** Scope in the ship's own plane: the pilot in the middle, the nose pointing up. */
export const Radar = ({ contacts, rim, label, className }) => (
  <svg
    viewBox={`${-RANGE} ${-RANGE} ${RANGE * 2} ${RANGE * 2}`}
    className={className}
    role="img"
    aria-label={label}
  >
    <defs>
      <clipPath id="radar-scope">
        <circle r={RANGE - 3} />
      </clipPath>
    </defs>
    <circle r={RANGE - 3} fill="#050b1a" fillOpacity="0.72" stroke="#67e8f9" strokeOpacity="0.4" strokeWidth="3" />
    <g clipPath="url(#radar-scope)">
      <path d={`M0 0 L${-RANGE * 0.55} ${-RANGE} L${RANGE * 0.55} ${-RANGE} Z`} fill="#67e8f9" fillOpacity="0.07" />
      <circle
        r={GAME_CONSTANTS.ENEMY_DETECT_RANGE}
        fill="none"
        stroke="#67e8f9"
        strokeOpacity="0.28"
        strokeWidth="2"
        strokeDasharray="8 10"
      />
      {rim && (
        <circle cx={rim.x} cy={-rim.y} r={rim.r} fill="none" stroke="#c084fc" strokeOpacity="0.85" strokeWidth="6" />
      )}
      {contacts.map((c) => {
        if (c.type === 'blackhole') {
          const gravR = c.range || GAME_CONSTANTS.BLACKHOLE_GRAVITY_RANGE;
          const stroke = c.isCore ? '#f59e0b' : '#a855f7';
          const fill = c.isCore ? '#f59e0b' : '#7c3aed';
          const coreR = c.isCore ? 15 : 11;
          return (
            <g key={c.id} transform={`translate(${c.x} ${-c.y})`}>
              <circle r={gravR} fill={fill} fillOpacity={c.isCore ? '0.16' : '0.14'} />
              <circle r={coreR} fill="#000" stroke={stroke} strokeWidth="4" />
            </g>
          );
        }
        if (c.type === 'star') {
          const col = c.color || '#fde68a';
          return (
            <g key={c.id} transform={`translate(${c.x} ${-c.y})`}>
              <circle r="13" fill={col} fillOpacity="0.28" />
              <circle r="7" fill={col} />
            </g>
          );
        }
        if (c.type === 'planet') {
          const k = Math.min(1, (RANGE - 20) / (Math.hypot(c.x, c.y) || 1));
          const x = c.x * k;
          const y = -c.y * k;
          if (c.isEnemyHomeBase) {
            return (
              <g key={c.id} transform={`translate(${x} ${y})`}>
                <circle r="22" fill="#fb4d6d" fillOpacity="0.22" stroke="#fb4d6d" strokeWidth="3.5" strokeDasharray="7 5" />
                <circle r="10" fill="#fb4d6d" stroke="#ffffff" strokeWidth="2" />
              </g>
            );
          }
          return (
            <g key={c.id} transform={`translate(${x} ${y})`}>
              <circle r="18" fill={c.color || '#5eead4'} fillOpacity="0.18" stroke={c.color || '#5eead4'} strokeWidth="2.5" />
              <circle r="9" fill={c.color || '#5eead4'} />
            </g>
          );
        }
        if (c.type === 'pilot') {
          const k = Math.min(1, (RANGE - 22) / (Math.hypot(c.x, c.y) || 1));
          const x = c.x * k;
          const y = -c.y * k;
          return (
            <g key={c.id}>
              {c.beacon && (
                <>
                  <circle
                    cx={x}
                    cy={y}
                    r="22"
                    fill="none"
                    stroke="#22d3ee"
                    strokeWidth="4"
                    strokeOpacity="0.95"
                  >
                    <animate attributeName="r" from="18" to="76" dur="1.3s" repeatCount="indefinite" />
                    <animate attributeName="stroke-opacity" from="0.95" to="0" dur="1.3s" repeatCount="indefinite" />
                  </circle>
                  <circle
                    cx={x}
                    cy={y}
                    r="22"
                    fill="none"
                    stroke="#fbbf24"
                    strokeWidth="3.5"
                    strokeOpacity="0.9"
                  >
                    <animate attributeName="r" from="18" to="76" dur="1.3s" begin="0.65s" repeatCount="indefinite" />
                    <animate attributeName="stroke-opacity" from="0.9" to="0" dur="1.3s" begin="0.65s" repeatCount="indefinite" />
                  </circle>
                </>
              )}
              {Math.abs(c.dy) > 15 && (
                <path
                  d={c.dy > 0 ? 'M-7 0 L0 -9 L7 0 Z' : 'M-7 0 L0 9 L7 0 Z'}
                  transform={`translate(${x} ${y + (c.dy > 0 ? -22 : 22)})`}
                  fill="#67e8f9"
                  fillOpacity="0.9"
                />
              )}
              <circle
                cx={x}
                cy={y}
                r="19"
                fill={c.beacon ? '#fbbf24' : '#22d3ee'}
                fillOpacity={c.beacon ? '0.32' : '0.22'}
                stroke={c.beacon ? '#fde68a' : '#67e8f9'}
                strokeWidth={c.beacon ? '3.5' : '2.5'}
              />
              <circle cx={x} cy={y} r="10" fill="#22d3ee" stroke="#ffffff" strokeWidth="2" />
            </g>
          );
        }
        const style = CONTACT_STYLE[c.type];
        if (!style) return null;
        // Friends beyond the scope stay pinned to its edge
        const k = Math.min(1, (RANGE - 16) / (Math.hypot(c.x, c.y) || 1));
        const x = c.x * k;
        const y = -c.y * k;
        return (
          <g key={c.id}>
            {Math.abs(c.dy) > 15 && c.type !== 'rock' && (
              <path
                d={c.dy > 0 ? 'M-7 0 L0 -9 L7 0 Z' : 'M-7 0 L0 9 L7 0 Z'}
                transform={`translate(${x} ${y + (c.dy > 0 ? -17 : 17)})`}
                fill={style.fill}
                fillOpacity="0.75"
              />
            )}
            {c.type === 'base' || c.type === 'home' ? (
              <rect x={x - style.r} y={y - style.r} width={style.r * 2} height={style.r * 2} fill={style.fill} />
            ) : (
              <circle cx={x} cy={y} r={style.r} fill={style.fill} />
            )}
          </g>
        );
      })}
    </g>
    <path d="M0 -17 L12 13 L0 7 L-12 13 Z" fill="#fff" />
  </svg>
);
