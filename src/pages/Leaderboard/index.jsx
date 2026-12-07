import { useMemo, useState, useEffect } from 'react';
import { useData } from '@/contexts/DataContext';
import { useRouter } from '@/contexts/RouterContext';
import { useW } from '@/hooks/useW';
import { C, F } from '@/constants/theme';
import { useSeo } from '@/lib/seo';
import { calcAllMuadilScores, calcAllBrandScores, LEADERBOARD_MIN_REVIEWS } from '@/utils/scoring';
import { LEADERBOARD_URL, BADGE_ORDER, BADGES, getEconomy, ECON_DEFAULTS } from '@/lib/gamification';
import { useAuth } from '@/contexts/AuthContext';
import { BadgeMedal } from '@/components/shared/Badges';
import { faTrophy, faMedal, faTriangleExclamation, faUsers } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Crown, Target } from 'lucide-react';

function ScoreBadge({ score, count }) {
  const formatted = typeof score === 'number' ? score.toFixed(4) : score;
  const color = score >= 8 ? C.green : score >= 6 ? C.gold : C.orange;
  const bg    = score >= 8 ? C.greenBg : score >= 6 ? C.goldBg : C.orangeBg;
  return (
    <div className="flex flex-col items-end shrink-0 gap-[2px]">
      <div className="px-[10px] py-[6px] rounded-[10px] flex items-baseline gap-[1px]" style={{ background: bg }}>
        <span className="text-[15px] font-extrabold leading-none" style={{ color }}>{formatted}</span>
        <span className="text-[11px] font-semibold" style={{ color }}>/10</span>
      </div>
      {count !== undefined && (
        <span className="text-[10px] text-(--color-text-light)">{count} yorum</span>
      )}
    </div>
  );
}

function RankNum({ n }) {
  const medals = {
    1: { bg: '#FFD700', color: '#7a5a00' },
    2: { bg: '#C0C0C0', color: '#555' },
    3: { bg: '#CD7F32', color: '#5c3300' },
  };
  const m = medals[n];
  return (
    <div
      className="w-7 h-7 rounded-full grid place-items-center text-[11px] font-extrabold shrink-0 select-none"
      style={{
        background: m ? m.bg : 'var(--color-border)',
        color: m ? m.color : 'var(--color-text-light)',
      }}
    >
      <span className="block leading-none" style={{ marginTop: '0.5px' }}>{n}</span>
    </div>
  );
}

function PerfumeTable({ rows, navigate }) {
  return (
    <div>
      {rows.map((row, i) => (
        <div
          key={row.muadil.id}
          onClick={() => navigate(`/karsilastir?orijinal=${row.muadil.targetPerfumeId}&muadil=${row.muadil.id}`)}
          className="flex items-center gap-[10px] px-[14px] py-[11px] rounded-[12px] cursor-pointer transition-shadow duration-150"
          style={{
            marginBottom: i < rows.length - 1 ? '6px' : 0,
            border: `1px solid ${i === 0 ? '#FFD700' : i === 1 ? '#C0C0C0' : i === 2 ? '#CD7F32' : 'var(--color-border)'}`,
            background: i < 3 ? (i === 0 ? '#fffdf0' : i === 1 ? '#f8f8f8' : '#fff8f4') : 'var(--color-card)',
          }}
          onMouseEnter={(e) => (e.currentTarget.style.boxShadow = C.shadow)}
          onMouseLeave={(e) => (e.currentTarget.style.boxShadow = 'none')}
        >
          <RankNum n={i + 1} />
          <div className="flex-1 min-w-0">
            <div className="text-[14px] font-bold text-(--color-text) whitespace-nowrap overflow-hidden text-ellipsis">
              {row.muadil.name}
            </div>
            <div className="text-[11px] text-(--color-text-light) mt-[2px] whitespace-nowrap overflow-hidden text-ellipsis">
              <span className="text-(--color-gold) font-semibold">{row.muadil.brandName}</span>
              <span className="mx-1">→</span>
              <span>{row.muadil.targetPerfumeName}</span>
            </div>
          </div>
          <ScoreBadge score={row.bayesianScore} count={row.reviewCount} />
        </div>
      ))}
    </div>
  );
}

function BrandTable({ rows, navigate, noImageUrl }) {
  return (
    <div>
      {rows.map((row, i) => (
        <div
          key={row.brand.id}
          onClick={() => navigate(`/marka/${row.brand.slug}`)}
          onMouseDown={(e) => { if (e.button === 1) { e.preventDefault(); window.open(`/marka/${row.brand.slug}`, '_blank'); } }}
          className="flex items-center gap-[10px] px-[14px] py-[11px] rounded-[12px] cursor-pointer transition-shadow duration-150"
          style={{
            marginBottom: i < rows.length - 1 ? '6px' : 0,
            border: `1px solid ${i === 0 ? '#FFD700' : i === 1 ? '#C0C0C0' : i === 2 ? '#CD7F32' : 'var(--color-border)'}`,
            background: i < 3 ? (i === 0 ? '#fffdf0' : i === 1 ? '#f8f8f8' : '#fff8f4') : 'var(--color-card)',
          }}
          onMouseEnter={(e) => (e.currentTarget.style.boxShadow = C.shadow)}
          onMouseLeave={(e) => (e.currentTarget.style.boxShadow = 'none')}
        >
          <RankNum n={i + 1} />
          <div className="w-[38px] h-[38px] rounded-[10px] overflow-hidden shrink-0 bg-(--color-bg-soft)">
            <img
              src={row.brand.logoImage || noImageUrl || undefined}
              alt={row.brand.name}
              className="w-full h-full object-cover"
              loading="lazy"
              decoding="async"
              onError={(e) => { e.currentTarget.onerror = null; noImageUrl ? (e.currentTarget.src = noImageUrl) : (e.currentTarget.style.display = 'none'); }}
            />
          </div>
          <div className="flex-1 min-w-0">
            <div className="text-[14px] font-bold text-(--color-text) whitespace-nowrap overflow-hidden text-ellipsis">
              {row.brand.name}
            </div>
            <div className="text-[11px] text-(--color-text-light) mt-[2px]">
              {row.ratedProductCount} puanlı ürün · {row.brand.origin}
            </div>
          </div>
          <ScoreBadge score={row.brandBayesianScore} />
        </div>
      ))}
    </div>
  );
}

// ── Topluluk (kullanıcı) sıralaması ─────────────────────────────────────────
function UserRow({ row, rank, metric, navigate }) {
  const value = metric === 'weekly' ? (row.xpWeekly || 0) : (row.xpTotal || 0);
  const go = () => { if (row.username) navigate(`/@${row.username}`); };
  const initial = (row.name || '?').slice(0, 1).toLocaleUpperCase('tr-TR');
  const miniBadges = BADGE_ORDER.filter((id) => (row.badges || []).includes(id)).slice(0, 3);
  return (
    <div
      onClick={go}
      className="flex items-center gap-[10px] px-[14px] py-[11px] rounded-[12px] transition-shadow duration-150"
      style={{
        cursor: row.username ? 'pointer' : 'default',
        marginBottom: '6px',
        border: `1px solid ${rank === 1 ? '#FFD700' : rank === 2 ? '#C0C0C0' : rank === 3 ? '#CD7F32' : 'var(--color-border)'}`,
        background: rank <= 3 ? (rank === 1 ? '#fffdf0' : rank === 2 ? '#f8f8f8' : '#fff8f4') : 'var(--color-card)',
      }}
      onMouseEnter={(e) => (e.currentTarget.style.boxShadow = C.shadow)}
      onMouseLeave={(e) => (e.currentTarget.style.boxShadow = 'none')}
    >
      <RankNum n={rank} />
      <div className="w-[38px] h-[38px] rounded-full overflow-hidden shrink-0 grid place-items-center" style={{ background: C.goldBg, border: `1px solid ${C.goldBorder}` }}>
        {row.photoURL
          ? <img src={row.photoURL} alt={row.name} className="w-full h-full object-cover" loading="lazy" decoding="async" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
          : <span className="text-[14px] font-extrabold" style={{ color: C.gold }}>{initial}</span>}
      </div>
      <div className="flex-1 min-w-0">
        <div className="text-[14px] font-bold text-(--color-text) truncate">{row.name}</div>
        <div className="text-[11px] text-(--color-text-light) truncate flex items-center gap-[6px]">
          <span>{row.username ? `@${row.username}` : 'anonim'}</span>
          {row.weeklyChampionCount > 0 && (
            <span style={{ color: C.gold, fontWeight: 700 }}>· {row.weeklyChampionCount}× şampiyon</span>
          )}
        </div>
      </div>
      {miniBadges.length > 0 && (
        <div className="hidden sm:flex items-center gap-[3px] shrink-0">
          {miniBadges.map((id) => <BadgeMedal key={id} badge={BADGES[id]} size={22} unlocked />)}
        </div>
      )}
      <div className="flex flex-col items-end shrink-0 w-[46px]">
        <span className="text-[15px] font-extrabold leading-none" style={{ color: C.gold, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
        <span className="text-[10px] text-(--color-text-light) mt-[2px]">XP</span>
      </div>
    </div>
  );
}

// ── Topluluk kürsüsü: ilk 3 (2. solda, 1. ortada en yüksekte, 3. sağda) ──────
// Metal renkleri rozet sistemindeki Bronz/Gümüş/Altın Burun ile aynı aileden.
const PODIUM = {
  1: { c1: '#ffe08a', c2: '#b8862b', ink: '#6b4a07', ring: '#e9c25a', step: [118, 92], avatar: [84, 62], label: 'Birinci' },
  2: { c1: '#f1f4f7', c2: '#9aa3ad', ink: '#4a525b', ring: '#c3cad2', step: [86, 66],  avatar: [68, 52], label: 'İkinci' },
  3: { c1: '#f0bd8a', c2: '#9a5a26', ink: '#5c3300', ring: '#d89a62', step: [64, 50],  avatar: [68, 52], label: 'Üçüncü' },
};

function PodiumSpot({ row, rank, metric, navigate, sm }) {
  const p = PODIUM[rank];
  const avatar = p.avatar[sm ? 1 : 0];
  const step = p.step[sm ? 1 : 0];
  // Bu sırada henüz kimse yoksa: soluk yer tutucu (kürsü şekli bozulmasın)
  if (!row) {
    return (
      <div className="flex-1 min-w-0 flex flex-col items-center" style={{ maxWidth: 200 }} aria-hidden="true">
        <div style={{ height: rank === 1 ? (sm ? 24 : 30) : 0 }} />
        <div className="rounded-full grid place-items-center" style={{ width: avatar, height: avatar, border: `2px dashed ${p.ring}`, color: p.ring, fontSize: Math.round(avatar * 0.34), fontWeight: 800 }}>?</div>
        <div className="w-full text-center px-1 text-(--color-text-light)" style={{ marginTop: sm ? 14 : 16, fontSize: sm ? 11 : 12 }}>Bu sıra boş</div>
        <div className="w-full mt-2 rounded-t-[12px]" style={{ height: step, background: `linear-gradient(180deg, ${p.c1} 0%, ${p.c2} 100%)`, opacity: .28 }} />
      </div>
    );
  }
  const value = metric === 'weekly' ? (row.xpWeekly || 0) : (row.xpTotal || 0);
  const initial = (row.name || '?').slice(0, 1).toLocaleUpperCase('tr-TR');
  const go = () => { if (row.username) navigate(`/@${row.username}`); };
  return (
    <div className="flex-1 min-w-0 flex flex-col items-center" style={{ maxWidth: 200 }}>
      <button type="button" onClick={go} disabled={!row.username} aria-label={`${p.label}: ${row.name}, ${value} XP`}
        className="group flex flex-col items-center w-full border-0 bg-transparent p-0"
        style={{ cursor: row.username ? 'pointer' : 'default', fontFamily: F }}>
        {/* Birinciye taç */}
        <div style={{ height: rank === 1 ? (sm ? 22 : 28) : 0, marginBottom: rank === 1 ? 2 : 0 }}>
          {rank === 1 && <Crown size={sm ? 20 : 26} color={p.c2} fill={p.c1} strokeWidth={1.8} />}
        </div>
        {/* Avatar + metal halka + sıra rozeti */}
        <div className="relative transition-transform duration-200 group-hover:-translate-y-[3px]" style={{ width: avatar, height: avatar }}>
          <div className="w-full h-full rounded-full p-[3px]" style={{ background: `linear-gradient(160deg, ${p.c1}, ${p.c2})`, boxShadow: rank === 1 ? '0 8px 22px rgba(184,134,43,.35)' : '0 6px 16px rgba(0,0,0,.12)' }}>
            <div className="w-full h-full rounded-full overflow-hidden grid place-items-center" style={{ background: C.goldBg, border: '2px solid #fff' }}>
              {row.photoURL
                ? <img src={row.photoURL} alt="" className="w-full h-full object-cover" loading="lazy" decoding="async" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                : <span className="font-extrabold" style={{ color: C.gold, fontSize: Math.round(avatar * 0.36) }}>{initial}</span>}
            </div>
          </div>
          <span className="absolute left-1/2 -translate-x-1/2 grid place-items-center rounded-full font-extrabold"
            style={{ bottom: -9, width: sm ? 20 : 24, height: sm ? 20 : 24, fontSize: sm ? 10 : 12, color: p.ink, background: `linear-gradient(160deg, ${p.c1}, ${p.c2})`, border: '2px solid #fff' }}>
            <span className="block leading-none">{rank}</span>
          </span>
        </div>
        {/* İsim + kullanıcı adı */}
        <div className="w-full text-center px-1" style={{ marginTop: sm ? 14 : 16 }}>
          <div className="font-bold text-(--color-text) truncate" style={{ fontSize: sm ? 12.5 : 14 }}>{row.name}</div>
          <div className="text-(--color-text-light) truncate" style={{ fontSize: sm ? 10.5 : 11.5 }}>{row.username ? `@${row.username}` : 'anonim'}</div>
        </div>
        {/* Kürsü basamağı */}
        <div className="w-full mt-2 rounded-t-[12px] flex flex-col items-center justify-start"
          style={{
            height: step, paddingTop: sm ? 8 : 12,
            background: `linear-gradient(180deg, ${p.c1} 0%, ${p.c2} 100%)`,
            boxShadow: 'inset 0 1px 0 rgba(255,255,255,.6), inset 0 -10px 18px rgba(0,0,0,.08)',
          }}>
          <span className="font-black leading-none" style={{ color: p.ink, fontSize: sm ? 17 : 22, fontVariantNumeric: 'tabular-nums' }}>{value}</span>
          <span className="font-bold uppercase tracking-[.08em] mt-[3px]" style={{ color: p.ink, opacity: .75, fontSize: sm ? 9 : 10 }}>XP</span>
        </div>
      </button>
    </div>
  );
}

function Podium({ rows, metric, navigate, sm }) {
  return (
    <div className="flex items-end justify-center mb-5" style={{ gap: sm ? 6 : 12, paddingTop: 4, borderBottom: `1px solid ${C.border}` }}>
      <PodiumSpot row={rows[1]} rank={2} metric={metric} navigate={navigate} sm={sm} />
      <PodiumSpot row={rows[0]} rank={1} metric={metric} navigate={navigate} sm={sm} />
      <PodiumSpot row={rows[2]} rank={3} metric={metric} navigate={navigate} sm={sm} />
    </div>
  );
}

// Bu Hafta: giriş yapmış kullanıcıya kendi durumu (sıralamaya ne kadar kaldı / kaçıncı)
// Bu Hafta: haftalık ödül tablosu — madalya renkli üç kart (herkese görünür)
function WeeklyRewards({ econ, minXp, sm }) {
  const rewards = [econ.weeklyTop1Xp, econ.weeklyTop2Xp, econ.weeklyTop3Xp];
  if (!rewards.some((x) => x > 0)) return null;
  return (
    <div className="mb-5">
      <div className="flex items-baseline justify-between gap-2 flex-wrap mb-2">
        <span className="text-[12px] font-extrabold uppercase tracking-[.08em]" style={{ color: C.navy }}>Haftalık ödüller</span>
        <span className="text-[11.5px]" style={{ color: C.textLight }}>Her pazartesi 00:00'da hesabına eklenir</span>
      </div>
      <div className="grid grid-cols-3" style={{ gap: sm ? 6 : 10 }}>
        {rewards.map((xp, i) => {
          const p = PODIUM[i + 1];
          return (
            <div key={i} className="flex items-center rounded-[12px] min-w-0"
              style={{ gap: sm ? 7 : 10, padding: sm ? '9px 8px' : '11px 14px', background: `linear-gradient(160deg, ${p.c1}33, ${p.c2}1f)`, border: `1px solid ${p.ring}` }}>
              <span className="grid place-items-center rounded-full font-extrabold shrink-0"
                style={{ width: sm ? 24 : 30, height: sm ? 24 : 30, fontSize: sm ? 11 : 13, color: p.ink, background: `linear-gradient(160deg, ${p.c1}, ${p.c2})`, boxShadow: 'inset 0 1px 0 rgba(255,255,255,.6)' }}>
                <span className="block leading-none">{i + 1}</span>
              </span>
              <span className="min-w-0 flex flex-col">
                <span className="font-semibold truncate" style={{ fontSize: sm ? 10 : 11, color: C.textLight }}>{i + 1}. sıra</span>
                <span className="font-black leading-tight whitespace-nowrap" style={{ fontSize: sm ? 14 : 17, color: p.ink, fontVariantNumeric: 'tabular-nums' }}>
                  +{xp} <span style={{ fontSize: sm ? 10 : 11, fontWeight: 800 }}>XP</span>
                </span>
              </span>
            </div>
          );
        })}
      </div>
      {/* Katılım şartı — belirgin çağrı */}
      {minXp > 0 && (
        <div className="flex items-center justify-center rounded-[12px] mt-3"
          style={{ gap: sm ? 7 : 10, padding: sm ? '11px 10px' : '13px 16px', background: `linear-gradient(135deg, ${C.navy}, #2a2418)`, boxShadow: '0 6px 18px rgba(0,0,0,.12)' }}>
          <Target size={sm ? 15 : 19} color="#ecd29c" strokeWidth={2.4} className="shrink-0" />
          <span className="font-extrabold text-white text-center" style={{ fontSize: sm ? 12.5 : 15, letterSpacing: '-.01em' }}>
            En az <span style={{ color: '#ecd29c' }}>{minXp} XP</span> topla, haftalık sıralamaya katıl!
          </span>
        </div>
      )}
    </div>
  );
}

function WeeklyStatus({ user, weekly, minXp, econ, sm }) {
  const mine = user.xpWeekly || 0;
  const idx = weekly.findIndex((r) => r.uid === user.uid);
  let text;
  if (mine < minXp) {
    text = <>Haftalık sıralamaya girmek için <b style={{ color: C.navy }}>{minXp - mine} XP</b> daha topla!</>;
  } else if (idx >= 0) {
    text = <>Haftalık sıralamada <b style={{ color: C.navy }}>{idx + 1}. sıradasın</b>, yükselmek için daha fazla değerlendirme yap ve XP kazan.</>;
  } else {
    // Sıralama dosyası birkaç dakikada bir yenilenir
    text = <>Haftalık sıralamaya girdin! Birkaç dakika içinde listede görünürsün.</>;
  }
  return (
    <div className="rounded-[12px] mb-5" style={{ background: C.goldBg, border: `1px solid ${C.goldBorder}`, padding: sm ? '10px 12px' : '12px 16px' }}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <span className="text-[13px]" style={{ color: C.textMid }}>{text}</span>
        <span className="text-[12px] font-bold whitespace-nowrap" style={{ color: C.gold }}>Bu hafta: {mine} XP</span>
      </div>
    </div>
  );
}

function MetricToggle({ metric, setMetric }) {
  const Btn = ({ id, label }) => (
    <button
      onClick={() => setMetric(id)}
      className="inline-flex items-center justify-center px-[18px] rounded-[20px] text-[13px] font-bold cursor-pointer transition-colors"
      style={{
        height: '34px',
        background: metric === id ? `linear-gradient(135deg,${C.gold},${C.goldLight})` : C.card,
        color: metric === id ? '#fff' : C.textMid,
        border: `1px solid ${metric === id ? 'transparent' : C.border}`,
        fontFamily: F,
      }}
    >
      <span className="cap-center">{label}</span>
    </button>
  );
  return (
    <div className="flex gap-2 justify-center mb-6">
      <Btn id="weekly" label="Bu Hafta" />
      <Btn id="allTime" label="Tüm Zamanlar" />
    </div>
  );
}

function CommunityLeaderboard({ navigate, sm }) {
  const { user } = useAuth();
  const [econ, setEcon] = useState(ECON_DEFAULTS);
  useEffect(() => { let alive = true; getEconomy().then((v) => { if (alive) setEcon(v); }); return () => { alive = false; }; }, []);
  const [data, setData] = useState(null);
  const [err, setErr] = useState(false);
  const [metric, setMetric] = useState('weekly');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch(LEADERBOARD_URL);
        if (!res.ok) throw new Error(String(res.status));
        const j = await res.json();
        if (!cancelled) setData(j);
      } catch {
        if (!cancelled) setErr(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Haftalık alt sınır: dosyada yazılı değer (yoksa ekonomi ayarı). Eski dosyalar için client'ta da süz.
  const minXp = Number.isInteger(data?.weeklyMinXp) ? data.weeklyMinXp : econ.weeklyMinXp;
  const weekly = (data?.weekly || []).filter((r) => (r.xpWeekly || 0) >= minXp);
  const rows = data ? (metric === 'weekly' ? weekly : (data.allTime || [])) : [];
  const showStatus = metric === 'weekly' && data && user && user.role !== 'admin';

  return (
    <div className="max-w-[680px] mx-auto">
      <MetricToggle metric={metric} setMetric={setMetric} />
      <div className="bg-(--color-card) rounded-[20px] border border-(--color-border)" style={{ padding: sm ? '18px 14px' : '26px', boxShadow: C.shadow }}>
        <div className="flex items-center gap-[10px] mb-[18px]">
          <div className="w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0" style={{ background: `linear-gradient(135deg,${C.gold},${C.goldLight})` }}>
            <FontAwesomeIcon icon={faUsers} style={{ fontSize: '15px', color: '#fff' }} />
          </div>
          <div>
            <h2 className="m-0 text-[16px] font-extrabold text-(--color-navy)">
              {metric === 'weekly' ? 'Bu Haftanın En Aktifleri' : 'Tüm Zamanların En Aktifleri'}
            </h2>
            <p className="m-0 text-[12px] text-(--color-text-light)">
              {metric === 'weekly' ? 'Her gün gel, yorum yap, zirve yarışına ortak ol' : 'Toplam XP’ye göre kalıcı sıralama'}
            </p>
          </div>
        </div>

        {metric === 'weekly' && <WeeklyRewards econ={econ} minXp={minXp} sm={sm} />}
        {showStatus && <WeeklyStatus user={user} weekly={weekly} minXp={minXp} econ={econ} sm={sm} />}

        {err ? (
          <div className="text-center py-10 text-(--color-text-light) text-[14px]">Sıralama şu anda yüklenemedi.</div>
        ) : !data ? (
          <div className="text-center py-10 text-(--color-text-light) text-[14px]">Yükleniyor…</div>
        ) : rows.length === 0 ? (
          <div className="text-center py-10 text-(--color-text-light) text-[14px]">
            {metric === 'weekly' ? 'Bu hafta henüz sıralamaya giren olmadı — ilk sen ol!' : 'Henüz sıralama oluşmadı. Yorum yaparak XP kazan!'}
          </div>
        ) : (
          <div>
            <Podium rows={rows} metric={metric} navigate={navigate} sm={sm} />
            {rows.slice(3).map((row, i) => <UserRow key={row.uid} row={row} rank={i + 4} metric={metric} navigate={navigate} />)}
          </div>
        )}
      </div>
    </div>
  );
}

export function LeaderboardPage() {
  useSeo({
    title: 'En İyiler',
    description: 'En yüksek puan alan muadil parfümler ve markalar. Topluluğun en beğendiği orijinal-muadil eşleşmelerini keşfet.',
  });

  const { muadilPerfumes, comments, brands, noImageUrl } = useData();
  const { navigate } = useRouter();
  const { w, sm, xs } = useW();
  const [board, setBoard] = useState('products'); // 'products' | 'community'

  // Bayesian puan haritası — comments değiştiğinde yeniden hesapla
  const muadilScoreMap = useMemo(
    () => calcAllMuadilScores(muadilPerfumes.filter((m) => m.active !== false), comments),
    [muadilPerfumes, comments]
  );

  // Top 10 muadil: bayesianScore ile sıralanır, avgScore gösterilir
  // Vitrin barı: yalnızca en az LEADERBOARD_MIN_REVIEWS yoruma ulaşan ürünler listelenir
  const topMuadils = useMemo(() => {
    const rows = [];
    for (const [id, scores] of muadilScoreMap.entries()) {
      if (scores.reviewCount < LEADERBOARD_MIN_REVIEWS) continue;
      const muadil = muadilPerfumes.find((m) => m.id === id);
      if (!muadil) continue;
      rows.push({ muadil, ...scores });
    }
    // Eşitlik-bozucu: aynı skorda çok yorumlu önce, sonra ada göre alfabetik
    return rows
      .sort((a, b) =>
        b.bayesianScore - a.bayesianScore ||
        b.reviewCount - a.reviewCount ||
        a.muadil.name.localeCompare(b.muadil.name, 'tr')
      )
      .slice(0, 10);
  }, [muadilScoreMap, muadilPerfumes]);

  // Top 10 marka: brandBayesianScore ile sıralanır, brandAvgScore gösterilir
  // Vitrin barı: yalnızca toplam yorumu LEADERBOARD_MIN_REVIEWS'e ulaşan markalar listelenir
  const topBrands = useMemo(() => {
    const muadilBrands = brands.filter((b) => b.type === 'muadil' && b.active !== false);
    return calcAllBrandScores(muadilBrands, muadilPerfumes, muadilScoreMap)
      .filter((row) => row.totalReviews >= LEADERBOARD_MIN_REVIEWS)
      .slice(0, 10);
  }, [brands, muadilPerfumes, muadilScoreMap]);

  return (
    <div
      className="bg-(--color-bg) min-h-screen"
      style={{ padding: xs ? '20px 16px 40px' : sm ? '28px 16px 60px' : '40px 0 80px' }}
    >
      <div
        className="max-w-[1320px] mx-auto relative"
        style={{ padding: sm ? '0' : w >= 1280 ? '0 48px' : '0 32px' }}
      >

        {/* Geliştirme aşaması rozeti — masaüstünde sağ üst köşe, mobilde başlığın üstünde ortalı (çakışmayı önler) */}
        <div
          className={sm ? 'flex justify-center mb-3' : 'absolute top-0 right-0 z-10'}
        >
          <div
            className="inline-flex items-center gap-[6px] rounded-[20px] px-[12px]"
            style={{ background: C.orangeBg, border: '1px solid #f0c878', color: C.orange, height: '24px', fontFamily: F }}
          >
            <FontAwesomeIcon icon={faTriangleExclamation} style={{ fontSize: '11px' }} />
            <p className="m-0 p-0 w-max cap-center text-[11px] font-semibold tracking-[.02em]">Geliştirilme Aşamasındadır</p>
          </div>
        </div>

        {/* Header */}
        <div className="mb-8 text-center">
          <h1
            className="font-black text-(--color-navy) m-0"
            style={{ fontSize: sm ? '26px' : '32px', fontFamily: F }}
          >
            En İyiler
          </h1>
          <p className="text-[14px] text-(--color-text-light) mt-2" style={{ fontFamily: F }}>
            Kullanıcı puanlarına göre en başarılı muadil parfümler ve markalar
          </p>
          <div className="inline-flex items-center gap-2 mt-[10px] px-[14px] py-[6px] rounded-[20px] bg-(--color-surface) border border-(--color-border)">
            <svg width="12" height="12" fill="none" stroke="var(--color-text-light)" strokeWidth="2" viewBox="0 0 24 24">
              <circle cx="12" cy="12" r="10" /><line x1="12" y1="8" x2="12" y2="12" /><line x1="12" y1="16" x2="12.01" y2="16" />
            </svg>
            <span className="text-[12px] text-(--color-text-light)">
              muadilci.com bu listeleri hazırlarken güvenilirlik ortalaması için <strong className="text-(--color-text-mid)">Bayesian Ortalamasını</strong> kullanır.
            </span>
          </div>
        </div>

        {/* Board seçici — Parfüm/Marka sıralaması vs Topluluk (kullanıcı) sıralaması */}
        <div className="flex gap-2 justify-center mb-7">
          {[{ id: 'products', label: 'Parfümler & Markalar' }, { id: 'community', label: 'Topluluk' }].map((t) => (
            <button key={t.id} onClick={() => setBoard(t.id)}
              className="inline-flex items-center justify-center px-[20px] rounded-[22px] text-[13px] font-bold cursor-pointer transition-colors"
              style={{
                height: '40px',
                background: board === t.id ? C.text : C.card,
                color: board === t.id ? '#fff' : C.textMid,
                border: `1px solid ${board === t.id ? C.text : C.border}`,
                fontFamily: F,
              }}>
              <span className="cap-center">{t.label}</span>
            </button>
          ))}
        </div>

        {board === 'community' && <CommunityLeaderboard navigate={navigate} sm={sm} />}

        {/* Two columns — Parfüm & Marka sıralaması */}
        {board === 'products' && (
        <div
          className="grid gap-6 items-start"
          style={{ gridTemplateColumns: sm ? '1fr' : '1fr 1fr' }}
        >

          {/* Left: Top 10 Muadil */}
          <div
            className="bg-(--color-card) rounded-[20px] border border-(--color-border)"
            style={{ padding: sm ? '20px 16px' : '28px', boxShadow: C.shadow }}
          >
            <div className="flex items-center gap-[10px] mb-[18px]">
              <div
                className="w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0"
                style={{ background: `linear-gradient(135deg,${C.gold},${C.goldLight})` }}
              >
                <FontAwesomeIcon icon={faTrophy} style={{ fontSize: '16px', color: '#fff' }} />
              </div>
              <div>
                <h2 className="m-0 text-[16px] font-extrabold text-(--color-navy)">
                  En İyi 10 Muadil Parfüm
                </h2>
                <p className="m-0 text-[12px] text-(--color-text-light)">Parfüme ait benzerlik, yayılım, kalıcılık puanı ortalaması</p>
              </div>
            </div>

            {topMuadils.length > 0 ? (
              <PerfumeTable rows={topMuadils} navigate={navigate} />
            ) : (
              <div className="text-center py-10 text-(--color-text-light) text-[14px]">
                Henüz yeterli puan verisi yok.
              </div>
            )}
          </div>

          {/* Right: Top 10 Brand */}
          <div
            className="bg-(--color-card) rounded-[20px] border border-(--color-border)"
            style={{ padding: sm ? '20px 16px' : '28px', boxShadow: C.shadow }}
          >
            <div className="flex items-center gap-[10px] mb-[18px]">
              <div
                className="w-9 h-9 rounded-[10px] flex items-center justify-center shrink-0"
                style={{ background: `linear-gradient(135deg,${C.navy},${C.navyLight})` }}
              >
                <FontAwesomeIcon icon={faMedal} style={{ fontSize: '16px', color: '#fff' }} />
              </div>
              <div>
                <h2 className="m-0 text-[16px] font-extrabold text-(--color-navy)">
                  En İyi 10 Muadil Marka
                </h2>
                <p className="m-0 text-[12px] text-(--color-text-light)">Markaya ait parfümlerin ortalaması</p>
              </div>
            </div>

            {topBrands.length > 0 ? (
              <BrandTable rows={topBrands} navigate={navigate} noImageUrl={noImageUrl} />
            ) : (
              <div className="text-center py-10 text-(--color-text-light) text-[14px]">
                Henüz yeterli puan verisi yok.
              </div>
            )}
          </div>

        </div>
        )}
      </div>
    </div>
  );
}
