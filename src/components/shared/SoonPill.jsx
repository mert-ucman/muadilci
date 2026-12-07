import { C, F } from '@/constants/theme';

// "Yakında" etiketi — henüz açılmamış özellikler için (ör. MP sistemi kapalıyken)
export function SoonPill({ style }) {
  return (
    <span className="inline-flex items-center rounded-full text-[10px] font-extrabold uppercase tracking-[.08em]"
      style={{ padding: '3px 8px', color: '#fff', background: C.gold, fontFamily: F, lineHeight: 1, ...style }}>
      Yakında
    </span>
  );
}
