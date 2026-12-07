import { useEffect, useRef, useState } from 'react';
import { Sparkles, Trophy, X } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { C, F } from '@/constants/theme';
import { levelFor } from '@/lib/gamification';

const SHOW_MS = 5000;
const REWARD_MAX_AGE_MS = 8 * 24 * 60 * 60 * 1000;   // bir haftadan eski ödül bildirimi gösterilmez
const seenKey = (uid) => `muadilci_weekly_reward_seen_${uid}`;

// XP bildirimleri — sağ üstte, 5 sn durur, çarpıyla kapatılabilir.
//
// 1) XP kazanımı: kullanıcının users belgesindeki xpTotal'ı izler (AuthContext canlı
//    senkronlar). Günlük giriş, onaylanan değerlendirme ve admin eklemesi aynı yoldan
//    gelir. İlk okunan değer taban alınır → sayfa açılışında eski XP için bildirim yok.
// 2) Haftalık sıralama ödülü: pazartesi 00:00 sıfırlaması users.lastWeeklyReward yazar.
//    Kullanıcı o an sitede olmayabilir → bir sonraki açılışta BİR KEZ gösterilir
//    (görüldü bilgisi tarayıcıda tutulur). Aynı anda gelen XP artışı ödülle birleşir.
export function XpToaster() {
  const { user } = useAuth();
  const [toasts, setToasts] = useState([]);
  const base = useRef({ uid: null, xp: null, reviews: null });
  const timers = useRef(new Map());

  const dismiss = (id) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setToasts((t) => t.filter((x) => x.id !== id));
  };
  const push = (toast) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    setToasts((t) => [...t.slice(-2), { ...toast, id }]);   // en fazla 3 tane üst üste
    timers.current.set(id, setTimeout(() => dismiss(id), SHOW_MS));
  };

  useEffect(() => {
    const uid = user?.uid || null;
    const xp = user?.xpTotal;
    const reviews = user?.approvedReviewCount;
    const reward = user?.lastWeeklyReward;
    // Kullanıcı değişti (çıkış / başka hesap) → tabanı sıfırla
    if (uid !== base.current.uid) base.current = { uid, xp: null, reviews: null };
    if (!uid || typeof xp !== 'number') return;

    // ── Haftalık sıralama ödülü (görülmemişse bir kez) ──
    let rewardXpShown = 0;
    if (reward?.weekId && reward.rank) {
      let seen = null;
      try { seen = localStorage.getItem(seenKey(uid)); } catch { /* noop */ }
      const fresh = Date.now() - Date.parse(reward.weekId) < REWARD_MAX_AGE_MS;
      if (seen !== reward.weekId && fresh) {
        try { localStorage.setItem(seenKey(uid), reward.weekId); } catch { /* noop */ }
        push({
          kind: 'weekly',
          title: <>Haftalık sıralamada <span style={{ color: '#ecd29c' }}>{reward.rank}.</span> oldun!</>,
          note: [
            reward.xp > 0 ? `+${reward.xp} XP ödül kazandın.` : null,
            reward.rank === 1 ? 'Haftanın Şampiyonu rozeti de senin.' : null,
          ].filter(Boolean).join(' '),
        });
        rewardXpShown = reward.xp || 0;
      }
    }

    // ── Genel XP artışı ──
    const prev = base.current;
    if (prev.xp !== null && xp > prev.xp) {
      const gained = xp - prev.xp - rewardXpShown;   // ödül zaten ayrı bildirildi
      if (gained > 0) {
        const lvlBefore = levelFor(prev.xp);
        const lvlAfter = levelFor(xp);
        const reviewApproved = typeof reviews === 'number' && typeof prev.reviews === 'number' && reviews > prev.reviews;
        const note = lvlAfter.lvl > lvlBefore.lvl
          ? `Yeni seviye: ${lvlAfter.title}`
          : reviewApproved ? 'Değerlendirmen onaylandı.' : null;
        push({ kind: 'xp', title: <><span style={{ color: '#ecd29c' }}>+{gained} XP</span> kazandın</>, note });
      }
    }
    base.current = { uid, xp, reviews: typeof reviews === 'number' ? reviews : prev.reviews };
  }, [user?.uid, user?.xpTotal, user?.approvedReviewCount, user?.lastWeeklyReward?.weekId]);

  // Sayfadan çıkarken zamanlayıcıları temizle
  useEffect(() => () => { for (const t of timers.current.values()) clearTimeout(t); }, []);

  if (!toasts.length) return null;
  return (
    <div aria-live="polite" className="fixed flex flex-col items-end gap-2 pointer-events-none"
      style={{ top: 76, right: 16, left: 16, zIndex: 400, fontFamily: F }}>
      {toasts.map((t) => {
        const Icon = t.kind === 'weekly' ? Trophy : Sparkles;
        return (
          <div key={t.id} role="status"
            className="pointer-events-auto flex items-start gap-3 rounded-[14px]"
            style={{
              width: 'min(340px, 100%)', padding: '12px 12px 12px 14px',
              background: 'linear-gradient(160deg, rgba(38,30,20,.98), rgba(22,19,15,.98))',
              border: `1px solid ${t.kind === 'weekly' ? 'rgba(236,210,156,.75)' : 'rgba(201,164,107,.45)'}`,
              boxShadow: t.kind === 'weekly' ? '0 10px 30px rgba(184,134,43,.3)' : '0 10px 30px rgba(0,0,0,.22)',
              animation: 'xpToastIn .28s cubic-bezier(.2,.8,.2,1)',
            }}>
            <span className="flex items-center justify-center rounded-full shrink-0"
              style={{
                width: 34, height: 34,
                background: t.kind === 'weekly' ? 'linear-gradient(160deg,#ffe08a,#b8862b)' : 'rgba(201,164,107,.16)',
                boxShadow: 'inset 0 0 0 1px rgba(201,164,107,.4)',
              }}>
              <Icon size={16} color={t.kind === 'weekly' ? '#4a3205' : '#e3c891'} strokeWidth={2.2} />
            </span>
            <div className="flex-1 min-w-0" style={{ paddingTop: 1 }}>
              <div className="text-[14px] font-extrabold text-white leading-tight">{t.title}</div>
              {t.note && <div className="text-[12px] mt-[3px]" style={{ color: 'rgba(255,255,255,.65)' }}>{t.note}</div>}
              {/* 5 sn geri sayım çubuğu */}
              <div className="mt-2 h-[3px] rounded-full overflow-hidden" style={{ background: 'rgba(255,255,255,.1)' }}>
                <div style={{ height: '100%', background: C.gold, transformOrigin: 'left', animation: `xpToastBar ${SHOW_MS}ms linear forwards` }} />
              </div>
            </div>
            <button type="button" onClick={() => dismiss(t.id)} aria-label="Bildirimi kapat"
              className="shrink-0 flex items-center justify-center rounded-full border-0 cursor-pointer"
              style={{ width: 26, height: 26, background: 'rgba(255,255,255,.08)', color: 'rgba(255,255,255,.75)' }}>
              <X size={14} strokeWidth={2.4} />
            </button>
          </div>
        );
      })}
      <style>{`
        @keyframes xpToastIn { from { opacity: 0; transform: translateY(-8px) scale(.98); } to { opacity: 1; transform: none; } }
        @keyframes xpToastBar { from { transform: scaleX(1); } to { transform: scaleX(0); } }
      `}</style>
    </div>
  );
}
