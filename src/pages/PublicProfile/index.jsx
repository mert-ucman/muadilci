import { useState, useEffect, useId } from 'react';
import { doc, getDoc, collection, getDocs, query, orderBy } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useRouter } from '@/contexts/RouterContext';
import { useAuth } from '@/contexts/AuthContext';
import { useData } from '@/contexts/DataContext';
import { useW } from '@/hooks/useW';
import { Btn } from '@/components/ui';
import { C, F } from '@/constants/theme';
import { useSeo } from '@/lib/seo';
import { levelFor, BADGES, BADGE_ORDER, BADGE_GROUPS } from '@/lib/gamification';
import { BadgeMedal, BadgeGroupHeader } from '@/components/shared/Badges';
import { privacyOf } from '@/lib/publicProfile';
import {
  LayoutGrid, Trophy, ListChecks, MessageSquare, Calendar, Share2, Check, Lock, ChevronDown,
  ChevronRight, Sparkles, Crown, UserRound, BarChart3, Gem, Heart, ShieldCheck,
} from 'lucide-react';

const ROLE_LABEL = { admin: 'Admin', moderator: 'Moderatör', user: 'Üye' };
const GOLD_SOFT = '#eed9ab';
const BADGE_PREVIEW = 5;   // Genel Bakış'ta gösterilen en fazla rozet sayısı

const TABS = [
  { k: 'overview', l: 'Genel Bakış', Icon: LayoutGrid },
  { k: 'achievements', l: 'Başarımlar', Icon: Trophy },
  { k: 'lists', l: 'Listeler', Icon: ListChecks },
  { k: 'favorites', l: 'Favoriler', Icon: Heart },
  { k: 'reviews', l: 'Değerlendirmeler', s: 'Yorumlar', Icon: MessageSquare },
];

// ── Yardımcılar ─────────────────────────────────────────────────────────────
const toDate = (v) => {
  if (!v) return null;
  try {
    if (typeof v.toDate === 'function') return v.toDate();
    if (typeof v.seconds === 'number') return new Date(v.seconds * 1000);
    if (typeof v._seconds === 'number') return new Date(v._seconds * 1000);
    const d = new Date(v);
    return Number.isNaN(d.getTime()) ? null : d;
  } catch { return null; }
};
const memberSince = (v) => {
  const d = toDate(v);
  return d ? new Intl.DateTimeFormat('tr-TR', { month: 'long', year: 'numeric' }).format(d) : null;
};
const reviewTime = (c) => toDate(c.createdAt)?.getTime() ?? 0;
const relTime = (c) => {
  const t = reviewTime(c);
  if (!t) return c.date || '';
  const s = Math.max(0, (Date.now() - t) / 1000);
  if (s < 3600) return 'Az önce';
  if (s < 86400) return `${Math.floor(s / 3600)} saat önce`;
  if (s < 86400 * 2) return 'Dün';
  if (s < 86400 * 30) return `${Math.floor(s / 86400)} gün önce`;
  return new Intl.DateTimeFormat('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(t));
};
const isScore = (v) => typeof v === 'number' && v > 0;
const fmtNum = (n) => new Intl.NumberFormat('tr-TR').format(n);

// Kutu içinde kalp: lucide kalbi kendi 24'lük kutusunda ortalı değil (çizim 0,47 birim
// aşağıda). viewBox'ı kalbin gerçek mürekkep sınırına (çizgi kalınlığı dahil) kırpıyoruz →
// flex ile ortalanınca şekil kutunun tam merkezine oturur.
const HEART_D = 'M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5';
const HEART_BOX = { x: 1, y: 3, w: 21.95, h: 18.95 };
function CenteredHeart({ size = 18, color = 'currentColor', strokeWidth = 2 }) {
  return (
    <svg width={size} height={size * HEART_BOX.h / HEART_BOX.w} viewBox={`${HEART_BOX.x} ${HEART_BOX.y} ${HEART_BOX.w} ${HEART_BOX.h}`}
      fill="none" stroke={color} strokeWidth={strokeWidth} strokeLinecap="round" strokeLinejoin="round" style={{ display: 'block', overflow: 'visible' }} aria-hidden>
      <path d={HEART_D} />
    </svg>
  );
}

// ── Ortak kart ──────────────────────────────────────────────────────────────
function Panel({ title, Icon, count, action, children, pad = 20 }) {
  return (
    <section className="rounded-[18px]" style={{ background: C.card, border: `1px solid ${C.border}`, boxShadow: '0 1px 2px rgba(15,15,15,.04), 0 8px 24px rgba(15,15,15,.04)', padding: pad }}>
      {(title || action) && (
        <div className="flex items-center justify-between gap-3 mb-4">
          <h2 className="m-0 flex items-center gap-[9px] text-[16px] font-extrabold text-(--color-navy) whitespace-nowrap min-w-0" style={{ fontFamily: F }}>
            {Icon && <Icon size={18} strokeWidth={2.2} color={C.gold} />}
            {title}
            {count != null && <span className="text-[13px] font-semibold" style={{ color: C.textLight }}>({count})</span>}
          </h2>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}
function LinkBtn({ children, onClick }) {
  return (
    <button onClick={onClick} className="inline-flex items-center gap-[2px] bg-transparent border-0 p-0 cursor-pointer text-[13px] font-semibold whitespace-nowrap"
      style={{ color: C.gold, fontFamily: F }}>
      {children}<ChevronRight size={15} strokeWidth={2.4} />
    </button>
  );
}
function Empty({ children }) {
  return <div className="text-[13px] rounded-[12px] px-4 py-6 text-center" style={{ color: C.textLight, background: C.surface }}>{children}</div>;
}

// ── Başlık (hero) ───────────────────────────────────────────────────────────
function HeroStat({ Icon, value, label, sm }) {
  return (
    <div className="flex flex-col items-center text-center" style={{ minWidth: sm ? 0 : 92, flex: sm ? 1 : 'none' }}>
      <Icon size={sm ? 18 : 22} strokeWidth={1.8} color={GOLD_SOFT} />
      <div className="font-black text-white mt-[6px]" style={{ fontSize: sm ? 18 : 24, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{value}</div>
      <div className="text-[11px] mt-[3px] font-semibold" style={{ color: 'rgba(255,255,255,.55)' }}>{label}</div>
    </div>
  );
}
function Chip({ children, tone = 'glass' }) {
  const s = tone === 'light'
    ? { background: C.goldBg, color: C.goldDeep, border: `1px solid ${C.goldBorder}` }
    : tone === 'gold'
      ? { background: 'rgba(201,164,107,.18)', color: GOLD_SOFT, border: '1px solid rgba(201,164,107,.45)' }
      : { background: 'rgba(255,255,255,.08)', color: '#fff', border: '1px solid rgba(255,255,255,.16)' };
  return (
    <span className="inline-flex items-center gap-[6px] rounded-full text-[12px] font-bold whitespace-nowrap" style={{ height: 28, padding: '0 12px', fontFamily: F, ...s }}>
      {children}
    </span>
  );
}
function ShareProfile({ username, sm }) {
  const [done, setDone] = useState(false);
  const share = async () => {
    const url = `${window.location.origin}/@${username}`;  // Profil sayfasındaki ShareButton ile aynı biçim
    try {
      if (navigator.share && sm) await navigator.share({ title: `@${username} — Muadilci`, url });
      else { await navigator.clipboard.writeText(url); setDone(true); setTimeout(() => setDone(false), 2000); }
    } catch { /* iptal / izin yok */ }
  };
  return (
    <button onClick={share} className="inline-flex items-center gap-[7px] rounded-full cursor-pointer text-[13px] font-bold"
      style={{ height: 36, padding: '0 16px', background: 'rgba(255,255,255,.1)', border: '1px solid rgba(255,255,255,.2)', color: '#fff', fontFamily: F, backdropFilter: 'blur(6px)' }}>
      {done ? <Check size={15} strokeWidth={2.6} /> : <Share2 size={15} strokeWidth={2.2} />}
      {done ? 'Bağlantı kopyalandı' : 'Profili Paylaş'}
    </button>
  );
}

// Seviye rozeti (avatar köşesi). Rakamın yeri, yazı tipinin iç boşluklarına değil
// rakamın GERÇEK mürekkep sınırlarına göre hesaplanır (canvas measureText) ve SVG ile
// alt-piksel hassasiyetinde çizilir → her ekran ölçeğinde tam ortada.
const DOT_WEIGHT = 900;
function inkCenter(text) {
  try {
    const ctx = document.createElement('canvas').getContext('2d');
    ctx.font = `${DOT_WEIGHT} 100px ${F}`;
    const m = ctx.measureText(text);
    // Sola hizalı, alfabetik taban çizgisi: mürekkep x ∈ [-left, right], y ∈ [-ascent, descent]
    return { x: (m.actualBoundingBoxRight - m.actualBoundingBoxLeft) / 200, y: (m.actualBoundingBoxDescent - m.actualBoundingBoxAscent) / 200 };
  } catch {
    return { x: 0.27, y: -0.35 };
  }
}
function LevelDot({ value, size = 32 }) {
  const text = String(value);
  const gid = `lvl-${useId().replace(/:/g, '')}`;
  const [ink, setInk] = useState(() => inkCenter(text));
  useEffect(() => {
    setInk(inkCenter(text));
    // Yazı tipi sonradan yüklenirse ölçümü tazele
    let alive = true;
    document.fonts?.ready?.then(() => { if (alive) setInk(inkCenter(text)); });
    return () => { alive = false; };
  }, [text]);
  const c = size / 2;
  const fs = size * (text.length > 1 ? 0.34 : 0.375);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} style={{ display: 'block' }} aria-label={`Seviye ${text}`}>
      <defs>
        <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor={C.gold} /><stop offset="1" stopColor={C.goldLight} />
        </linearGradient>
      </defs>
      <circle cx={c} cy={c} r={c - 1.5} fill={`url(#${gid})`} stroke={C.navy} strokeWidth={3} />
      <text x={c - ink.x * fs} y={c - ink.y * fs} fontSize={fs} fontWeight={DOT_WEIGHT} fill="#fff"
        style={{ fontFamily: F, fontVariantNumeric: 'tabular-nums' }} textRendering="geometricPrecision">{text}</text>
    </svg>
  );
}

function Hero({ profile, username, stats, lvl, joined, sm, show }) {
  // Seviye gizliyse halka ilerleme göstermez (dolu, sade altın)
  const ring = show.level ? Math.round(lvl.progress * 100) : 100;
  const avatar = sm ? 96 : 132;
  return (
    <div className="relative overflow-hidden" style={{ background: `linear-gradient(135deg,${C.navy} 0%,#1b1712 55%,#2a2116 100%)` }}>
      {/* Dekor: altın ışık hüzmeleri + ince doku */}
      <div aria-hidden className="absolute inset-0 pointer-events-none" style={{
        background: 'radial-gradient(520px 260px at 88% 20%, rgba(201,164,107,.28), transparent 70%), radial-gradient(420px 220px at 70% 110%, rgba(201,164,107,.16), transparent 70%), radial-gradient(300px 200px at 0% 0%, rgba(255,255,255,.05), transparent 70%)',
      }} />
      <div aria-hidden className="absolute inset-0 pointer-events-none" style={{ opacity: 0.07, backgroundImage: 'radial-gradient(rgba(255,255,255,.9) 1px, transparent 1px)', backgroundSize: '22px 22px' }} />

      <div className="relative" style={{ maxWidth: 1200, margin: '0 auto', padding: sm ? '28px 16px 22px' : '44px 32px 30px' }}>
        {!sm && <div className="absolute" style={{ top: 22, right: 32 }}><ShareProfile username={username} sm={sm} /></div>}
        <div className={`flex ${sm ? 'flex-col items-center text-center' : 'items-center'} gap-${sm ? '4' : '7'}`} style={{ gap: sm ? 14 : 28 }}>
          {/* Avatar: dış halka seviye ilerlemesini gösterir */}
          <div className="relative shrink-0" style={{ width: avatar + 12, height: avatar + 12 }}>
            <div className="absolute inset-0 rounded-full" style={{ background: `conic-gradient(${C.goldLight} ${ring}%, rgba(255,255,255,.12) ${ring}% 100%)` }} />
            <div className="absolute rounded-full overflow-hidden flex items-center justify-center" style={{ inset: 5, background: `linear-gradient(135deg,${C.gold},${C.goldLight})`, border: `3px solid ${C.navy}` }}>
              {profile.photoURL
                ? <img src={profile.photoURL} alt={profile.name} className="w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                : <span className="font-black text-white" style={{ fontSize: avatar * 0.4 }}>{profile.name?.[0]?.toLocaleUpperCase('tr-TR')}</span>}
            </div>
            {show.level && (
              <span className="absolute" title={`Seviye ${lvl.lvl}`} style={{ right: sm ? 2 : 6, bottom: sm ? 2 : 6, width: 32, height: 32 }}>
                <LevelDot value={lvl.lvl} size={32} />
              </span>
            )}
          </div>

          <div className="flex-1 min-w-0">
            <div className={`flex items-center gap-3 flex-wrap ${sm ? 'justify-center' : ''}`}>
              <h1 className="m-0 font-black text-white" style={{ fontSize: sm ? 26 : 36, letterSpacing: '-.02em', lineHeight: 1.1, fontFamily: F }}>{profile.name}</h1>
            </div>
            <div className="text-[14px] font-semibold mt-[6px]" style={{ color: GOLD_SOFT }}>@{username}</div>
            {profile.bio && (
              <p className={`m-0 mt-[10px] text-[14px] leading-[1.55] ${sm ? 'mx-auto' : ''}`} style={{ color: 'rgba(255,255,255,.78)', maxWidth: '56ch' }}>{profile.bio}</p>
            )}
            <div className={`flex gap-2 flex-wrap mt-[14px] ${sm ? 'justify-center' : ''}`}>
              <Chip tone="light"><UserRound size={13} strokeWidth={2.4} />{ROLE_LABEL[profile.role] || 'Üye'}</Chip>
              {show.level && <Chip tone="gold"><BarChart3 size={13} strokeWidth={2.4} />Seviye {lvl.lvl}</Chip>}
              {show.level && <Chip><Sparkles size={13} strokeWidth={2.2} color={GOLD_SOFT} />{lvl.title}</Chip>}
              {show.badges && profile.weeklyChampionCount > 0 && <Chip tone="gold"><Crown size={13} strokeWidth={2.4} />{profile.weeklyChampionCount}× Haftanın Şampiyonu</Chip>}
            </div>
            {joined && (
              <div className={`flex items-center gap-[6px] text-[12px] mt-[12px] ${sm ? 'justify-center' : ''}`} style={{ color: 'rgba(255,255,255,.5)' }}>
                <Calendar size={13} strokeWidth={2} />{joined} tarihinden beri Muadilci üyesi
              </div>
            )}
          </div>

          {/* İstatistikler */}
          {stats.length > 0 && <div className="flex items-center shrink-0" style={{
            gap: sm ? 4 : 6, width: sm ? '100%' : 'auto',
            paddingLeft: sm ? 0 : 28, borderLeft: sm ? 'none' : '1px solid rgba(255,255,255,.12)',
            marginTop: sm ? 6 : 0, paddingTop: sm ? 14 : 0, borderTop: sm ? '1px solid rgba(255,255,255,.12)' : 'none',
          }}>
            {stats.map((s) => <HeroStat key={s.label} {...s} sm={sm} />)}
          </div>}
        </div>

        {/* Seviye ilerlemesi */}
        {show.level && <div className="mt-6 rounded-[14px] flex items-center gap-4 flex-wrap" style={{ background: 'rgba(255,255,255,.05)', border: '1px solid rgba(255,255,255,.1)', padding: sm ? '12px 14px' : '12px 18px' }}>
          <span className="text-[13px] font-extrabold text-white whitespace-nowrap" style={{ fontFamily: F }}>
            Seviye {lvl.lvl} <span style={{ color: 'rgba(255,255,255,.35)' }}>·</span> <span style={{ color: GOLD_SOFT }}>{lvl.title}</span>
          </span>
          <div className="flex-1 rounded-full overflow-hidden" style={{ minWidth: 140, height: 8, background: 'rgba(255,255,255,.1)' }}>
            <div style={{ width: `${ring}%`, height: '100%', background: `linear-gradient(90deg,${C.gold},${C.goldLight})`, borderRadius: 99 }} />
          </div>
          {/* "X olmaya N XP kaldı" — unvana ek getirmeden doğal Türkçe (Meraklı'ya / Burun'a derdi yok) */}
          <span className="inline-flex items-center gap-2 text-[12px] whitespace-nowrap" style={{ color: 'rgba(255,255,255,.7)', fontVariantNumeric: 'tabular-nums' }}>
            {lvl.next ? (
              <>
                <span><b style={{ color: '#fff' }}>{lvl.next.title}</b> olmaya <b style={{ color: GOLD_SOFT }}>{fmtNum(lvl.next.min - (profile.xpTotal || 0))} XP</b> kaldı</span>
                <span className="rounded-full px-[8px] py-[2px] text-[11px] font-bold" style={{ background: 'rgba(255,255,255,.08)', color: 'rgba(255,255,255,.6)' }}>
                  {fmtNum(profile.xpTotal || 0)} / {fmtNum(lvl.next.min)}
                </span>
              </>
            ) : (
              <span><b style={{ color: GOLD_SOFT }}>En üst seviyede</b> · {fmtNum(profile.xpTotal || 0)} XP</span>
            )}
          </span>
        </div>}
        {sm && <div className="flex justify-center mt-4"><ShareProfile username={username} sm={sm} /></div>}
      </div>
    </div>
  );
}

// ── Sekme çubuğu ────────────────────────────────────────────────────────────
function TabBar({ tabs, tab, setTab, counts, sm }) {
  return (
    <div className={sm ? 'grid grid-cols-2 gap-1 rounded-[16px] p-[5px]' : 'flex gap-1 rounded-[16px] p-[5px]'} style={{ background: C.card, border: `1px solid ${C.border}`, boxShadow: '0 8px 24px rgba(15,15,15,.05)' }}>
      {tabs.map(({ k, l, s, Icon }) => {
        const on = tab === k;
        const label = sm && s ? s : l;
        return (
          <button key={k} onClick={() => setTab(k)} className="flex-1 inline-flex items-center justify-center gap-[8px] rounded-[12px] cursor-pointer border-0 whitespace-nowrap transition-colors duration-150"
            style={{ height: sm ? 40 : 46, padding: sm ? '0 12px' : '0 16px', fontFamily: F, fontSize: sm ? 13 : 14, fontWeight: on ? 800 : 600, background: on ? `linear-gradient(135deg,${C.goldBg},#f3e6cf)` : 'transparent', color: on ? C.goldDeep : C.textMid, boxShadow: on ? `inset 0 0 0 1px ${C.goldBorder}` : 'none' }}>
            <Icon size={sm ? 15 : 17} strokeWidth={2.1} />
            {label}
            {counts[k] != null && <span className="text-[11px] font-bold rounded-full px-[7px] py-[1px]" style={{ background: on ? '#fff' : C.surface, color: on ? C.goldDeep : C.textLight }}>{counts[k]}</span>}
          </button>
        );
      })}
    </div>
  );
}

// ── Değerlendirme kartı ─────────────────────────────────────────────────────
function ScoreBar({ label, value }) {
  return (
    <div className="flex items-center gap-2 text-[12px]">
      <span className="w-[62px] shrink-0" style={{ color: C.textLight }}>{label}</span>
      <div className="flex-1 h-[6px] rounded-full overflow-hidden" style={{ background: C.surface }}>
        <div style={{ width: `${Math.min(100, value * 10)}%`, height: '100%', background: `linear-gradient(90deg,${C.gold},${C.goldLight})` }} />
      </div>
      <span className="w-[34px] text-right font-bold" style={{ color: C.text, fontVariantNumeric: 'tabular-nums' }}>{value}/10</span>
    </div>
  );
}
function ReviewCard({ c, muadil, onOpen }) {
  const scored = isScore(c.similarity);
  return (
    <button onClick={onOpen} className="text-left w-full rounded-[14px] cursor-pointer transition-all duration-150 p-4"
      style={{ background: C.card, border: `1px solid ${C.border}`, fontFamily: F }}
      onMouseEnter={(e) => { e.currentTarget.style.borderColor = C.goldBorder; e.currentTarget.style.boxShadow = '0 8px 22px rgba(184,150,90,.12)'; }}
      onMouseLeave={(e) => { e.currentTarget.style.borderColor = C.border; e.currentTarget.style.boxShadow = 'none'; }}>
      <div className="flex gap-3 items-start">
        <div className="w-[46px] h-[46px] rounded-[10px] overflow-hidden shrink-0 flex items-center justify-center" style={{ background: C.surface, border: `1px solid ${C.borderLight}` }}>
          {muadil.image
            ? <img src={muadil.image} alt={muadil.name} className="w-full h-full object-contain" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
            : <Gem size={18} color={C.goldLight} />}
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-bold text-[14px] leading-[1.35] text-(--color-navy)" style={{ display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{muadil.brandName} — {muadil.name}</div>
          <div className="text-[12px] mt-[3px] overflow-hidden text-ellipsis whitespace-nowrap" style={{ color: C.textLight }}>
            muadili: <span style={{ color: C.textMid, fontWeight: 600 }}>{muadil.targetBrandName} {muadil.targetPerfumeName}</span>
          </div>
          <div className="text-[11px] mt-[2px]" style={{ color: C.textLight }}>{relTime(c)}</div>
        </div>
      </div>
      {scored ? (
        <div className="flex flex-col gap-[6px] mt-3">
          <ScoreBar label="Benzerlik" value={c.similarity} />
          {isScore(c.projection) && <ScoreBar label="Yayılım" value={c.projection} />}
          {isScore(c.longevity) && <ScoreBar label="Kalıcılık" value={c.longevity} />}
        </div>
      ) : <div className="text-[12px] italic mt-3" style={{ color: C.textLight }}>Puan verilmedi</div>}
      {c.text && (
        <p className="m-0 mt-3 text-[13px] leading-[1.55]" style={{ color: C.textMid, display: '-webkit-box', WebkitLineClamp: 3, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{c.text}</p>
      )}
    </button>
  );
}

// ── Liste akordeonu (üyelere açık) ──────────────────────────────────────────
function AccordionList({ list, perfumes, muadilPerfumes, navigate, defaultOpen }) {
  const [open, setOpen] = useState(!!defaultOpen);
  const getUrl = (item) => {
    if (item.isCustom || !item.perfumeId) return null;
    if (list.category === 'muadil') {
      const m = muadilPerfumes.find((x) => String(x.id) === String(item.perfumeId));
      return m ? `/karsilastir?orijinal=${m.targetPerfumeId}&muadil=${m.id}` : null;
    }
    const p = perfumes.find((x) => String(x.id) === String(item.perfumeId));
    return p ? `/${p.brandSlug}/${p.slug}` : null;
  };
  return (
    <div className="rounded-[14px] overflow-hidden" style={{ border: `1px solid ${open ? C.goldBorder : C.border}`, background: C.card }}>
      <button onClick={() => setOpen((s) => !s)} className="w-full flex items-center gap-3 px-4 py-[14px] cursor-pointer border-0 text-left"
        style={{ background: open ? C.goldBg : C.card, fontFamily: F }}>
        <span className="w-[34px] h-[34px] rounded-[10px] flex items-center justify-center shrink-0" style={{ background: open ? '#fff' : C.surface }}>
          <ListChecks size={17} color={C.gold} strokeWidth={2.2} />
        </span>
        <div className="flex-1 min-w-0">
          <div className="font-bold text-[14px] text-(--color-navy) overflow-hidden text-ellipsis whitespace-nowrap">{list.title}</div>
          <div className="text-[12px] mt-[1px]" style={{ color: C.textLight }}>{list.items?.length || 0} parfüm{list.category === 'muadil' ? ' · muadil' : list.category === 'original' ? ' · orijinal' : ''}</div>
        </div>
        <ChevronDown size={17} color={C.textLight} style={{ transform: open ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />
      </button>
      {open && (
        <div className="px-4 py-3" style={{ borderTop: `1px solid ${C.borderLight}` }}>
          {!list.items?.length ? (
            <div className="text-[13px] italic" style={{ color: C.textLight }}>Bu listede henüz parfüm yok.</div>
          ) : (
            <ol className="m-0 pl-5 flex flex-col gap-2">
              {list.items.map((item, i) => {
                const url = getUrl(item);
                return (
                  <li key={i} className="text-[14px] leading-[1.5]" style={{ color: C.text }}>
                    {url ? (
                      <a href={`/#${url}`} onClick={(e) => { e.preventDefault(); navigate(url); }} className="font-semibold no-underline hover:underline" style={{ color: C.text }}>{item.displayName}</a>
                    ) : <span className="font-semibold">{item.displayName}</span>}
                  </li>
                );
              })}
            </ol>
          )}
        </div>
      )}
    </div>
  );
}
function MembersOnly({ username, navigate, count }) {
  return (
    <div className="rounded-[16px] text-center relative overflow-hidden" style={{ border: `1px solid ${C.border}`, background: C.card, padding: '36px 24px' }}>
      <div className="absolute inset-0 flex flex-col gap-[10px] p-4 pointer-events-none" style={{ filter: 'blur(4px)', opacity: 0.35 }}>
        {Array.from({ length: Math.min(3, count) }).map((_, i) => <div key={i} className="h-[52px] rounded-[12px]" style={{ background: C.surface, border: `1px solid ${C.border}` }} />)}
      </div>
      <div className="relative">
        <div className="w-[52px] h-[52px] rounded-full mx-auto mb-3 flex items-center justify-center" style={{ background: C.goldBg, border: `1px solid ${C.goldBorder}` }}>
          <Lock size={20} color={C.gold} />
        </div>
        <h3 className="m-0 text-[16px] font-extrabold text-(--color-navy) mb-2">Listeleri görmek için üye ol</h3>
        <p className="m-0 text-[13px] leading-[1.6] mb-5" style={{ color: C.textLight }}>@{username} adlı kullanıcının {count} parfüm listesini görmek için ücretsiz üye ol.</p>
        <div className="flex gap-[10px] justify-center flex-wrap">
          <Btn onClick={() => navigate('/kayit')}>Hemen Üye Ol</Btn>
          <Btn variant="secondary" onClick={() => navigate('/giris')}>Giriş Yap</Btn>
        </div>
      </div>
    </div>
  );
}

// ── Sayfa ───────────────────────────────────────────────────────────────────
export function PublicProfilePage({ params, queryParams }) {
  const username = params?.username;
  const { navigate } = useRouter();
  const { user } = useAuth();
  const { perfumes, muadilPerfumes, comments } = useData();
  const { sm, w } = useW();
  const [profile, setProfile] = useState(null);
  const [lists, setLists] = useState([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [tab, setTab] = useState(queryParams?.list ? 'lists' : 'overview');

  useSeo({ title: profile ? `${profile.name} (@${username}) — Muadilci` : 'Profil', noindex: false });

  useEffect(() => {
    if (!username) { setNotFound(true); setLoading(false); return; }
    const load = async () => {
      try {
        const unSnap = await getDoc(doc(db, 'usernames', username.toLowerCase()));
        if (!unSnap.exists()) { setNotFound(true); return; }
        const uid = unSnap.data().uid;
        const profSnap = await getDoc(doc(db, 'publicProfiles', uid));
        if (!profSnap.exists()) { setNotFound(true); return; }
        setProfile({ ...profSnap.data(), uid });
        // Listeler gizliyse hiç sorgulanmaz; kural da sahibi dışındakileri reddeder
        if (privacyOf(profSnap.data()).lists || user?.uid === uid) {
          try {
            const listsSnap = await getDocs(query(collection(db, 'users', uid, 'perfumeLists'), orderBy('createdAt', 'desc')));
            setLists(listsSnap.docs.map((d) => ({ id: d.id, ...d.data() })));
          } catch { setLists([]); }
        }
      } catch {
        setNotFound(true);
      } finally {
        setLoading(false);
      }
    };
    load();
  }, [username]);

  if (loading) return (
    <div className="min-h-[60vh] flex items-center justify-center">
      <div className="w-8 h-8 rounded-full border-[3px] border-[#e5e7eb] animate-spin" style={{ borderTopColor: C.gold }} />
    </div>
  );
  if (notFound) return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center gap-3">
      <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke={C.textLight} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="8"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>
      <h2 className="text-[22px] font-black text-(--color-navy)">Kullanıcı bulunamadı</h2>
      <p className="text-(--color-text-light)">@{username} adında bir kullanıcı yok.</p>
    </div>
  );

  // ── Gizlilik: kullanıcının kapattığı bölümler hiç gösterilmez ──
  const show = privacyOf(profile);
  const isMe = user?.uid === profile.uid;

  // ── Türetilmiş veriler ──
  const allReviews = comments
    .filter((c) => c.userId === profile.uid && (c.status === 'approved' || c.status === 'pending_update'))
    .map((c) => ({ c, muadil: muadilPerfumes.find((m) => m.id === c.muadilPerfumeId || m.id === c.muadilId) }))
    .filter((x) => x.muadil)
    .sort((a, b) => reviewTime(b.c) - reviewTime(a.c));
  const reviews = show.reviews ? allReviews : [];
  // Sayı ile liste ayrı ayarlardır: sayı, liste gizli olsa da gösterilebilir (ve tersi)
  const reviewCount = Math.max(profile.approvedReviewCount || 0, allReviews.length);
  const earned = show.badges ? BADGE_ORDER.filter((id) => profile.badges?.includes(id)) : [];
  const lvl = levelFor(profile.xpTotal || 0);
  const joined = show.joinedAt ? memberSince(profile.joinedAt) : null;
  const bio = show.bio ? profile.bio : null;
  const visLists = show.lists ? lists : [];
  const favs = !show.favorites ? [] : [
    ...(profile.favMuadils || []).map((id) => muadilPerfumes.find((m) => String(m.id) === String(id))).filter(Boolean).map((m) => ({ kind: 'muadil', item: m })),
    ...(profile.favPerfumes || []).map((id) => perfumes.find((p) => String(p.id) === String(id))).filter(Boolean).map((p) => ({ kind: 'orig', item: p })),
  ];
  const wide = !sm && w >= 1000;
  const openReview = ({ muadil }) => navigate(`/karsilastir?orijinal=${muadil.targetPerfumeId}&muadil=${muadil.id}`);
  const openFav = ({ kind, item }) => navigate(kind === 'muadil' ? `/karsilastir?orijinal=${item.targetPerfumeId}&muadil=${item.id}` : `/${item.brandSlug}/${item.slug}`);
  const itemCount = visLists.reduce((n, l) => n + (l.items?.length || 0), 0);

  const heroStats = [
    show.reviewCount && { Icon: MessageSquare, value: reviewCount, label: 'Değerlendirme' },
    show.lists && { Icon: ListChecks, value: visLists.length, label: 'Liste' },
    show.badges && { Icon: Trophy, value: earned.length, label: 'Başarım' },
    show.favorites && { Icon: Heart, value: favs.length, label: 'Favori' },
    show.level && { Icon: Sparkles, value: profile.xpTotal || 0, label: 'Toplam XP' },
  ].filter(Boolean).slice(0, 4);

  const tabs = TABS.filter((t) => t.k === 'overview'
    || (t.k === 'achievements' && show.badges)
    || (t.k === 'lists' && show.lists)
    || (t.k === 'reviews' && show.reviews)
    || (t.k === 'favorites' && show.favorites));
  const activeTab = tabs.some((t) => t.k === tab) ? tab : 'overview';

  // ── Sekme içerikleri ──
  const aboutPanel = (show.bio || joined) && (
    <Panel title="Hakkında" Icon={UserRound}>
      {bio
        ? <p className="m-0 text-[14px] leading-[1.6]" style={{ color: C.text }}>{bio}</p>
        : show.bio && <p className="m-0 text-[13px] italic" style={{ color: C.textLight }}>@{username} henüz kendinden bahsetmemiş.</p>}
      {joined && (
        <div className={`flex items-center gap-2 text-[13px] ${show.bio ? 'mt-4 pt-4' : ''}`} style={{ borderTop: show.bio ? `1px solid ${C.borderLight}` : 'none', color: C.textMid }}>
          <Calendar size={15} color={C.gold} />{joined} tarihinden beri üye
        </div>
      )}
    </Panel>
  );
  const statRows = [
    show.reviewCount && { Icon: MessageSquare, v: reviewCount, l: 'Değerlendirme', tint: '#2f80ed' },
    show.lists && { Icon: ListChecks, v: visLists.length, l: `Liste · ${itemCount} parfüm`, tint: '#27ae60' },
    show.favorites && { Icon: CenteredHeart, v: favs.filter((f) => f.kind === 'muadil').length, l: 'Favori Muadil Parfüm', tint: '#e0567a' },
    show.favorites && { Icon: CenteredHeart, v: favs.filter((f) => f.kind === 'orig').length, l: 'Favori Orijinal Parfüm', tint: '#e0567a' },
    show.badges && { Icon: Trophy, v: `${earned.length}/${BADGE_ORDER.length}`, l: 'Başarım', tint: C.gold },
    show.level && { Icon: BarChart3, v: lvl.lvl, l: `Seviye · ${lvl.title}`, tint: '#8e5cd9' },
    show.badges && profile.weeklyChampionCount > 0 && { Icon: Crown, v: profile.weeklyChampionCount, l: 'Haftanın Şampiyonu', tint: '#d4a017' },
  ].filter(Boolean);
  const statsPanel = statRows.length > 0 && (
    <Panel title="Profil İstatistikleri" Icon={BarChart3}>
      <div className="flex flex-col gap-2">
        {statRows.map(({ Icon, v, l, tint }) => (
          <div key={l} className="flex items-center gap-3 rounded-[12px] px-3 py-[10px]" style={{ background: C.surface }}>
            <span className="w-[34px] h-[34px] rounded-[10px] flex items-center justify-center shrink-0" style={{ background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,.06)' }}>
              <Icon size={18} color={tint} strokeWidth={2.1} />
            </span>
            <span className="text-[18px] font-black text-(--color-navy)" style={{ fontVariantNumeric: 'tabular-nums', minWidth: 58 }}>{v}</span>
            <span className="text-[13px] font-semibold" style={{ color: C.textMid }}>{l}</span>
          </div>
        ))}
      </div>
    </Panel>
  );
  const badgeStrip = show.badges && (
    <Panel title={sm ? 'Başarımlar' : 'Kazanılan Başarımlar'} Icon={Trophy} count={earned.length}
      action={earned.length <= BADGE_PREVIEW ? <LinkBtn onClick={() => setTab('achievements')}>{sm ? 'Tümü' : 'Tüm başarımlar'}</LinkBtn> : null}>
      {earned.length ? (
        // En yeni 5 rozet; fazlası varsa 6. kutu "+N başarımı gör" → Başarımlar sekmesi
        <div className="grid gap-x-2 gap-y-4" style={{ gridTemplateColumns: `repeat(${sm ? 3 : BADGE_PREVIEW + 1},minmax(0,1fr))` }}>
          {earned.slice(-BADGE_PREVIEW).reverse().map((id) => (
            <div key={id} className="flex flex-col items-center text-center">
              <BadgeMedal badge={BADGES[id]} size={sm ? 54 : 62} unlocked />
              <div className="mt-2 text-[12px] font-bold leading-[1.3]" style={{ color: C.goldDeep }}>{BADGES[id].label}</div>
            </div>
          ))}
          {earned.length > BADGE_PREVIEW && (
            <button onClick={() => setTab('achievements')} className="group flex flex-col items-center text-center bg-transparent border-0 p-0 cursor-pointer" style={{ fontFamily: F }}>
              <span className="flex items-center justify-center rounded-full font-black transition-transform duration-150 group-hover:scale-105"
                style={{ width: sm ? 54 : 62, height: sm ? 54 : 62, fontSize: sm ? 17 : 19, color: C.goldDeep, background: `linear-gradient(135deg,#fffdf9,${C.goldBg})`, border: `2px dashed ${C.goldBorder}` }}>
                +{earned.length - BADGE_PREVIEW}
              </span>
              <span className="mt-2 text-[12px] font-bold leading-[1.3]" style={{ color: C.gold }}>
                +{earned.length - BADGE_PREVIEW} başarımı gör
              </span>
            </button>
          )}
        </div>
      ) : <Empty>Henüz başarım kazanılmamış.</Empty>}
    </Panel>
  );
  const recentReviews = show.reviews && (
    <Panel title={sm ? 'Değerlendirmeler' : 'Son Değerlendirmeler'} Icon={MessageSquare} count={show.reviewCount ? (reviews.length || null) : null}
      action={reviews.length > 3 ? <LinkBtn onClick={() => setTab('reviews')}>{sm ? 'Tümü' : 'Tümünü gör'}</LinkBtn> : null}>
      {reviews.length ? (
        <div className="grid gap-3" style={{ gridTemplateColumns: wide ? 'repeat(2,minmax(0,1fr))' : 'minmax(0,1fr)' }}>
          {reviews.slice(0, wide ? 4 : 3).map((x) => <ReviewCard key={x.c.id} {...x} onOpen={() => openReview(x)} />)}
        </div>
      ) : <Empty>Henüz yayında bir değerlendirmesi yok.</Empty>}
    </Panel>
  );
  const listsPreview = visLists.length > 0 && (
    <Panel title="Listeler" Icon={ListChecks} count={visLists.length} action={<LinkBtn onClick={() => setTab('lists')}>{sm ? 'Tümü' : 'Tümünü gör'}</LinkBtn>}>
      <div className="grid gap-2" style={{ gridTemplateColumns: wide ? 'repeat(3,minmax(0,1fr))' : 'minmax(0,1fr)' }}>
        {visLists.slice(0, 3).map((l) => (
          <button key={l.id} onClick={() => setTab('lists')} className="flex items-center gap-3 rounded-[12px] px-3 py-3 cursor-pointer text-left border-0" style={{ background: C.surface, fontFamily: F }}>
            <span className="w-[34px] h-[34px] rounded-[10px] flex items-center justify-center shrink-0" style={{ background: '#fff' }}><ListChecks size={16} color={C.gold} /></span>
            <span className="min-w-0">
              <span className="block font-bold text-[13px] text-(--color-navy) overflow-hidden text-ellipsis whitespace-nowrap">{user ? l.title : 'Üyelere özel liste'}</span>
              <span className="block text-[12px]" style={{ color: C.textLight }}>{l.items?.length || 0} parfüm</span>
            </span>
          </button>
        ))}
      </div>
    </Panel>
  );

  const favGrid = (items) => (
    <div className="grid gap-2" style={{ gridTemplateColumns: sm ? 'minmax(0,1fr)' : 'repeat(2,minmax(0,1fr))' }}>
      {items.map((f) => (
        <button key={f.kind + f.item.id} onClick={() => openFav(f)} className="flex items-center gap-3 rounded-[12px] px-3 py-[10px] cursor-pointer text-left border-0" style={{ background: C.surface, fontFamily: F }}>
          <span className="w-[44px] h-[44px] rounded-[10px] overflow-hidden flex items-center justify-center shrink-0" style={{ background: '#fff' }}>
            {f.item.image
              ? <img src={f.item.image} alt={f.item.name} className="w-full h-full object-contain" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
              : <CenteredHeart size={18} color="#e0567a" />}
          </span>
          <span className="min-w-0">
            <span className="block font-bold text-[13px] text-(--color-navy) overflow-hidden text-ellipsis whitespace-nowrap">{f.item.name}</span>
            <span className="block text-[12px] overflow-hidden text-ellipsis whitespace-nowrap" style={{ color: C.textLight }}>{f.item.brandName}{f.kind === 'muadil' ? ' · muadil' : ''}</span>
          </span>
        </button>
      ))}
    </div>
  );
  const favPanel = show.favorites && (
    <Panel title={sm ? 'Favoriler' : 'Favori Parfümleri'} Icon={Heart} count={favs.length}
      action={favs.length > 6 ? <LinkBtn onClick={() => setTab('favorites')}>{sm ? 'Tümü' : 'Tümünü gör'}</LinkBtn> : null}>
      {favs.length ? favGrid(favs.slice(0, 6)) : <Empty>Henüz favori parfüm eklenmemiş.</Empty>}
    </Panel>
  );
  const nothing = !aboutPanel && !statsPanel && !badgeStrip && !recentReviews && !listsPreview && !favPanel;
  const overview = nothing ? (
    <Panel><div className="py-8 text-center">
      <Lock size={26} color={C.textLight} className="mx-auto" />
      <div className="mt-3 text-[14px] font-semibold" style={{ color: C.textMid }}>@{username} profil bilgilerini gizli tutuyor.</div>
    </div></Panel>
  ) : wide ? (
    <div className="grid gap-5" style={{ gridTemplateColumns: (aboutPanel || statsPanel) ? '340px minmax(0,1fr)' : 'minmax(0,1fr)', alignItems: 'start' }}>
      {(aboutPanel || statsPanel) && <div className="flex flex-col gap-5">{aboutPanel}{statsPanel}</div>}
      <div className="flex flex-col gap-5">{favPanel}{badgeStrip}{recentReviews}{listsPreview}</div>
    </div>
  ) : (
    <div className="flex flex-col gap-4">{aboutPanel}{favPanel}{badgeStrip}{recentReviews}{listsPreview}{statsPanel}</div>
  );
  const favoritesTab = favs.length ? favGrid(favs) : <Empty>Henüz favori parfüm eklenmemiş.</Empty>;

  const achievements = (
    <div className="flex flex-col gap-4">
      {BADGE_GROUPS.map((g) => (
        <Panel key={g.key}>
          <div className="mb-5 pb-4" style={{ borderBottom: `1px solid ${C.borderLight}` }}>
            <BadgeGroupHeader group={g} sm={sm} unlocked={g.badges.filter((b) => earned.includes(b.id)).length} />
          </div>
          <div className="grid gap-x-2 gap-y-5" style={{ gridTemplateColumns: `repeat(auto-fill,minmax(${sm ? 96 : 120}px,1fr))` }}>
            {g.badges.map((b) => {
              const on = earned.includes(b.id);
              return (
                <div key={b.id} className="flex flex-col items-center text-center" style={{ opacity: on ? 1 : 0.55 }}>
                  <BadgeMedal badge={BADGES[b.id]} size={sm ? 60 : 70} unlocked={on} />
                  <div className="mt-2 text-[13px] font-bold" style={{ color: on ? C.goldDeep : C.textMid }}>{b.label}</div>
                  <div className="text-[11px] mt-[2px] inline-flex items-center gap-1" style={{ color: C.textLight }}>
                    {on ? <><Check size={12} color={C.green} strokeWidth={3} />Kazanıldı</> : <><Lock size={11} />{b.need} değerlendirme</>}
                  </div>
                </div>
              );
            })}
          </div>
        </Panel>
      ))}
    </div>
  );

  const listsTab = !visLists.length ? <Empty>@{username} henüz liste oluşturmamış.</Empty>
    : !user ? <MembersOnly username={username} navigate={navigate} count={visLists.length} />
      : (
        <div className="flex flex-col gap-[10px]">
          {visLists.map((l) => <AccordionList key={l.id} list={l} perfumes={perfumes} muadilPerfumes={muadilPerfumes} navigate={navigate} defaultOpen={queryParams?.list === l.id} />)}
        </div>
      );

  const reviewsTab = reviews.length ? (
    <div className="grid gap-3" style={{ gridTemplateColumns: sm ? 'minmax(0,1fr)' : 'repeat(auto-fill,minmax(min(340px,100%),1fr))' }}>
      {reviews.map((x) => <ReviewCard key={x.c.id} {...x} onOpen={() => openReview(x)} />)}
    </div>
  ) : <Empty>Henüz yayında bir değerlendirmesi yok.</Empty>;

  return (
    <div className="min-h-screen bg-(--color-bg)" style={{ fontFamily: F }}>
      <Hero profile={{ ...profile, bio }} username={username} stats={heroStats} lvl={lvl} joined={joined} sm={sm} show={show} />
      <div style={{ maxWidth: 1200, margin: '0 auto', padding: sm ? '16px 16px 40px' : '0 32px 56px' }}>
        <div className="relative" style={{ marginTop: sm ? 0 : -24, marginBottom: sm ? 16 : 24 }}>
          <TabBar tabs={tabs} tab={activeTab} setTab={setTab} sm={sm} counts={{ achievements: earned.length, lists: visLists.length, reviews: show.reviewCount ? reviews.length : null, favorites: favs.length }} />
        </div>
        {isMe && (
          <div className="flex items-center justify-between gap-3 flex-wrap rounded-[14px] px-4 py-3 mb-5 text-[13px]" style={{ background: C.goldBg, border: `1px solid ${C.goldBorder}`, color: C.textMid }}>
            <span className="inline-flex items-center gap-2"><ShieldCheck size={16} color={C.gold} />Başkaları profilini böyle görüyor.</span>
            <LinkBtn onClick={() => navigate('/profil?tab=privacy')}>Gizlilik ayarları</LinkBtn>
          </div>
        )}
        {activeTab === 'overview' && overview}
        {activeTab === 'achievements' && achievements}
        {activeTab === 'lists' && listsTab}
        {activeTab === 'reviews' && reviewsTab}
        {activeTab === 'favorites' && favoritesTab}
      </div>
    </div>
  );
}
