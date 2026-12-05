import { useEffect, useId, useState } from 'react';
import { C, F } from '@/constants/theme';

// Seviye rozeti (daire + seviye numarası). Değer her render'da sayfadaki seviyeden
// gelir — seviye atlayınca kendiliğinden güncellenir. Rakamın yeri yazı tipinin iç
// boşluklarına değil, rakamın GERÇEK mürekkep sınırlarına göre hesaplanır (canvas
// measureText) ve SVG ile alt-piksel hassasiyetinde çizilir → her ekranda tam ortada.
const WEIGHT = 900;

function inkCenter(text) {
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${WEIGHT} 100px ${F}`;
    const m = ctx.measureText(text);
    // Sola hizalı, alfabetik taban çizgisi: mürekkep x ∈ [-left, right], y ∈ [-ascent, descent]
    return { x: (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 200, y: (m.actualBoundingBoxDescent - m.actualBoundingBoxAscent) / 200 };
  } catch {
    return { x: 0.27, y: -0.35 };
  }
}

export function LevelDot({ value, size = 32, ring = C.navy, ringWidth = 3 }) {
  const text = String(value);
  const gid = `lvl-${useId().replace(/:/g, '')}`;
  const [ink, setInk] = useState(() => inkCenter(text));
  useEffect(() => {
    setInk(inkCenter(text));
    let alive = true;
    document.fonts?.ready?.then(() => { if (alive) setInk(inkCenter(text)); }); // yazı tipi geç yüklenirse
    return () => { alive = false; };
  }, [text]);
  const c = size / 2;
  const fs = size * (text.length > 1 ? 0.34 : 0.375);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: 'block' }} role="img" aria-label={`Seviye ${text}`}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={C.gold} /><stop offset="1" stopColor={C.goldLight} />
        </linearGradient>
      </defs>
      <circle cx={c} cy={c} r={c - ringWidth / 2} fill={`url(#${gid})`} stroke={ring} strokeWidth={ringWidth} />
      <text x={c - ink.x * fs} y={c - ink.y * fs} fontSize={fs} fontWeight={WEIGHT} fill="#fff"
        style={{ fontFamily: F, fontVariantNumeric: 'tabular-nums' }} textRendering="geometricPrecision">{text}</text>
    </svg>
  );
}
