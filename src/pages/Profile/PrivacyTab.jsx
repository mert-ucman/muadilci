import { useEffect, useRef, useState } from 'react';
import { doc, getDoc } from 'firebase/firestore';
import { db } from '@/lib/firebase';
import { useData } from '@/contexts/DataContext';
import { C, F } from '@/constants/theme';
import { PRIVACY_ITEMS, privacyOf } from '@/lib/publicProfile';
import { Eye, EyeOff, ShieldCheck, Check, ExternalLink } from 'lucide-react';

// Erişilebilir aç/kapa anahtarı
function Switch({ on, onChange, disabled, label }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled}
      onClick={() => onChange(!on)}
      className="relative shrink-0 rounded-full border-0 p-0 transition-colors duration-200"
      style={{ width: 46, height: 26, cursor: disabled ? 'wait' : 'pointer', background: on ? `linear-gradient(135deg,${C.gold},${C.goldLight})` : '#d9d5ce', boxShadow: on ? '0 2px 8px rgba(184,150,90,.35)' : 'inset 0 1px 2px rgba(0,0,0,.08)' }}>
      <span className="absolute top-[3px] rounded-full bg-white transition-all duration-200"
        style={{ left: on ? 23 : 3, width: 20, height: 20, boxShadow: '0 1px 3px rgba(0,0,0,.25)' }} />
    </button>
  );
}

// Profil › Gizlilik — herkese açık profilde neyin görüneceğini kullanıcı seçer
export function PrivacyTab({ user, sm, navigate }) {
  const { updateUser } = useData();
  const [privacy, setPrivacy] = useState(null);
  const [busyKey, setBusyKey] = useState(null);
  const [status, setStatus] = useState({ kind: '', text: '' });
  const timer = useRef(null);

  useEffect(() => {
    let alive = true;
    getDoc(doc(db, 'users', user.uid))
      .then((s) => alive && setPrivacy(privacyOf(s.data())))
      .catch(() => alive && setPrivacy(privacyOf(user)));
    return () => { alive = false; clearTimeout(timer.current); };
  }, [user.uid]);

  const flash = (kind, text) => {
    setStatus({ kind, text });
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setStatus({ kind: '', text: '' }), 2500);
  };

  const toggle = async (k, v) => {
    const prev = privacy;
    const next = { ...privacy, [k]: v };
    setPrivacy(next); setBusyKey(k);
    try {
      await updateUser(user.uid, { privacy: next });
      flash('ok', 'Kaydedildi');
    } catch {
      setPrivacy(prev);
      flash('err', 'Kaydedilemedi, tekrar dene.');
    } finally {
      setBusyKey(null);
    }
  };

  const shown = privacy ? PRIVACY_ITEMS.filter((i) => privacy[i.k]).length : 0;
  const card = { background: C.card, border: `1px solid ${C.border}`, borderRadius: 16, fontFamily: F };

  return (
    <div className="flex flex-col gap-4" style={{ fontFamily: F }}>
      {/* Üst bilgi */}
      <div className="flex items-start gap-3 flex-wrap" style={{ ...card, padding: sm ? '16px' : '20px 22px', background: `linear-gradient(135deg,#fffdf9,${C.goldBg})`, borderColor: C.goldBorder }}>
        <span className="w-[42px] h-[42px] rounded-[12px] flex items-center justify-center shrink-0" style={{ background: '#fff', border: `1px solid ${C.goldBorder}` }}>
          <ShieldCheck size={21} color={C.gold} strokeWidth={2.1} />
        </span>
        <div className="flex-1 min-w-[200px]">
          <div className="text-[16px] font-extrabold text-(--color-navy)">Gizlilik</div>
          <p className="m-0 mt-1 text-[13px] leading-[1.55]" style={{ color: C.textMid }}>
            Herkese açık profilinde nelerin görüneceğini buradan seç. Adın, kullanıcı adın ve profil fotoğrafın her zaman görünür.
          </p>
        </div>
        {user.username && (
          <button onClick={() => navigate(`/@${user.username}`)} className="inline-flex items-center gap-[6px] rounded-[10px] cursor-pointer text-[13px] font-semibold"
            style={{ height: 36, padding: '0 14px', background: '#fff', border: `1px solid ${C.goldBorder}`, color: C.goldDeep, fontFamily: F }}>
            <ExternalLink size={14} strokeWidth={2.2} />Profilimi görüntüle
          </button>
        )}
      </div>

      {/* Anahtarlar */}
      <div style={card}>
        <div className="flex items-center justify-between gap-3 px-5 py-4" style={{ borderBottom: `1px solid ${C.borderLight}` }}>
          <div className="text-[14px] font-bold text-(--color-navy)">Herkese açık bilgiler</div>
          <div className="flex items-center gap-3">
            {status.text && (
              <span className="inline-flex items-center gap-1 text-[12px] font-semibold" style={{ color: status.kind === 'ok' ? C.green : C.red }}>
                {status.kind === 'ok' && <Check size={13} strokeWidth={3} />}{status.text}
              </span>
            )}
            {privacy && <span className="text-[12px] font-semibold" style={{ color: C.textLight }}>{shown}/{PRIVACY_ITEMS.length} açık</span>}
          </div>
        </div>
        {!privacy ? (
          <div className="px-5 py-8 text-center text-[13px]" style={{ color: C.textLight }}>Yükleniyor…</div>
        ) : PRIVACY_ITEMS.map((it, i) => {
          const on = privacy[it.k];
          return (
            <div key={it.k} className="flex items-center gap-3 px-5 py-4" style={{ borderTop: i ? `1px solid ${C.borderLight}` : 'none' }}>
              <span className="w-[32px] h-[32px] rounded-[10px] flex items-center justify-center shrink-0" style={{ background: on ? C.goldBg : C.surface }}>
                {on ? <Eye size={16} color={C.gold} strokeWidth={2.2} /> : <EyeOff size={16} color={C.textLight} strokeWidth={2.2} />}
              </span>
              <div className="flex-1 min-w-0">
                <div className="text-[14px] font-bold" style={{ color: C.text }}>{it.title}</div>
                <div className="text-[12px] mt-[2px] leading-[1.45]" style={{ color: C.textMid }}>{it.desc}</div>
                {it.note && <div className="text-[11px] mt-[3px] leading-[1.45]" style={{ color: C.textLight }}>{it.note}</div>}
              </div>
              <span className="text-[12px] font-semibold w-[52px] text-right hidden sm:inline" style={{ color: on ? C.goldDeep : C.textLight }}>{on ? 'Açık' : 'Gizli'}</span>
              <Switch on={on} disabled={busyKey === it.k} label={it.title} onChange={(v) => toggle(it.k, v)} />
            </div>
          );
        })}
      </div>
    </div>
  );
}
