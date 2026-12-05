import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { Btn, SearchableSelect } from '@/components/ui';
import { useData } from '@/contexts/DataContext';
import { C, F } from '@/constants/theme';
import { db } from '@/lib/firebase';
import { levelFor, economyAdminStateFn } from '@/lib/gamification';
import { adminAdjustBalanceFn, adminGiftCouponFn } from '@/lib/coupons';
import { PartnerLogo } from '@/components/shared/CouponModal';

// Admin › Kullanıcılar › kullanıcı detayı: MP/XP görüntüleme, elle düzenleme ve hediye kupon.
// Her işlem sunucuda Google Authenticator (TOTP) kodu ister (Ekonomi sekmesindeki kurulum).

const inputCls = 'w-full h-[38px] rounded-[10px] px-3 text-[14px] outline-none box-border';
const fieldStyle = { border: `1px solid ${C.border}`, color: C.text, background: C.card, fontFamily: F };
const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
const fmtTs = (ts) => (ts?.toDate ? ts.toDate().toLocaleString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '');
const signed = (n) => (n > 0 ? `+${n}` : String(n));
const toInt = (s) => (s === '' || s === '-' ? 0 : parseInt(s, 10) || 0);

function Field({ label, hint, children }) {
  return (
    <label className="block">
      <span className="block text-[13px] font-semibold mb-[6px]" style={{ color: C.textMid }}>{label}</span>
      {children}
      {hint && <span className="block text-[11px] mt-1" style={{ color: C.textLight }}>{hint}</span>}
    </label>
  );
}

function TotpInput({ value, onChange }) {
  return (
    <input value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      placeholder="6 haneli kod" inputMode="numeric" autoComplete="one-time-code"
      className={inputCls} style={{ ...fieldStyle, letterSpacing: '.15em' }} />
  );
}

function Msg({ kind, children }) {
  const ok = kind === 'ok';
  return (
    <div className="rounded-[10px] px-3 py-2 text-[13px] mb-3"
      style={{ background: ok ? C.greenBg : C.redBg, color: ok ? C.green : C.red, border: `1px solid ${ok ? C.greenBorder : C.redBorder}` }}>
      {children}
    </div>
  );
}

export function UserEconomyPanel({ user }) {
  const [totpEnabled, setTotpEnabled] = useState(null);   // null = kontrol ediliyor
  const [mode, setMode] = useState('view');                // view | adjust | gift
  const [notice, setNotice] = useState('');
  const [history, setHistory] = useState([]);

  useEffect(() => {
    let alive = true;
    economyAdminStateFn().then((r) => alive && setTotpEnabled(!!r.data?.totpEnabled)).catch(() => alive && setTotpEnabled(false));
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    setMode('view'); setNotice('');
    return onSnapshot(query(collection(db, 'balanceAdjustments'), where('userId', '==', user.id)),
      (s) => setHistory(s.docs.map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (b.at?.seconds ?? 0) - (a.at?.seconds ?? 0)).slice(0, 5)),
      () => setHistory([]));
  }, [user.id]);

  const mp = user.mp || 0;
  const xp = user.xpTotal || 0;
  const lvl = levelFor(xp);
  const done = (text) => { setMode('view'); setNotice(text); };

  return (
    <div className="mb-[18px]" style={{ fontFamily: F }}>
      <div className="text-xs font-bold text-(--color-navy) mb-[10px] tracking-[.05em]">PUAN VE KUPONLAR</div>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-3">
        {[
          ['MP', `${mp}`],
          ['Toplam XP', `${xp}`],
          ['Seviye', `${lvl.lvl} · ${lvl.title}`],
          ['Bu Hafta XP', `${user.xpWeekly || 0}`],
        ].map(([k, v]) => (
          <div key={k} className="bg-[#f9f9fb] rounded-[10px] px-[14px] py-[10px] border border-(--color-border)">
            <div className="text-[11px] text-(--color-text-light) mb-[3px] uppercase tracking-[.05em]">{k}</div>
            <div className="text-sm font-semibold text-(--color-text)" style={{ fontVariantNumeric: 'tabular-nums' }}>{v}</div>
          </div>
        ))}
      </div>

      {notice && mode === 'view' && <Msg kind="ok">{notice}</Msg>}

      {totpEnabled === false && (
        <div className="rounded-[10px] px-3 py-2 text-[13px] mb-3" style={{ background: C.goldBg, border: `1px solid ${C.goldBorder}`, color: C.textMid }}>
          MP/XP düzenlemek ve hediye kupon göndermek için önce <b>Ekonomi</b> sekmesinden Google Authenticator kurulumunu yapmalısın.
        </div>
      )}

      {mode === 'view' && (
        <div className="flex gap-2 flex-wrap">
          <Btn size="sm" variant="secondary" disabled={!totpEnabled} onClick={() => { setNotice(''); setMode('adjust'); }}>MP / XP Düzenle</Btn>
          <Btn size="sm" disabled={!totpEnabled} onClick={() => { setNotice(''); setMode('gift'); }}>Hediye Kupon Gönder</Btn>
        </div>
      )}
      {mode === 'adjust' && <AdjustForm user={user} onCancel={() => setMode('view')} onDone={done} />}
      {mode === 'gift' && <GiftForm user={user} onCancel={() => setMode('view')} onDone={done} />}

      {history.length > 0 && (
        <div className="mt-4">
          <div className="text-[11px] font-bold uppercase tracking-[.05em] mb-2" style={{ color: C.textLight }}>Son elle düzenlemeler</div>
          <div className="flex flex-col gap-1.5">
            {history.map((h) => (
              <div key={h.id} className="flex justify-between gap-3 text-[12px] rounded-[8px] px-3 py-2" style={{ background: '#f9f9fb', border: `1px solid ${C.borderLight}` }}>
                <span style={{ color: C.text }}>
                  <b>{[h.mpDelta ? `${signed(h.mpDelta)} MP` : '', h.xpDelta ? `${signed(h.xpDelta)} XP` : ''].filter(Boolean).join(', ')}</b>
                  <span style={{ color: C.textMid }}> · {h.reason}</span>
                </span>
                <span className="whitespace-nowrap" style={{ color: C.textLight }}>{h.byName} · {fmtTs(h.at)}</span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── Elle MP / XP (artı ya da eksi) ───────────────────────────────────────────
function AdjustForm({ user, onCancel, onDone }) {
  const [mpIn, setMpIn] = useState('');
  const [xpIn, setXpIn] = useState('');
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const mpDelta = toInt(mpIn);
  const xpDelta = toInt(xpIn);
  const newMp = (user.mp || 0) + mpDelta;
  const newXp = (user.xpTotal || 0) + xpDelta;
  const negative = newMp < 0 || newXp < 0;
  const ready = (mpDelta || xpDelta) && !negative && reason.trim().length >= 3 && code.length === 6;
  const num = (set) => (e) => { const v = e.target.value.replace(/[^\d-]/g, ''); if (/^-?\d{0,6}$/.test(v)) set(v); };

  const save = async () => {
    setBusy(true); setError('');
    try {
      await adminAdjustBalanceFn({ userId: user.id, mpDelta, xpDelta, reason: reason.trim(), totpCode: code });
      onDone(`Kaydedildi: ${[mpDelta ? `${signed(mpDelta)} MP` : '', xpDelta ? `${signed(xpDelta)} XP` : ''].filter(Boolean).join(', ')}. Kullanıcıya bildirim gönderildi.`);
    } catch (e) {
      setError(e?.message || 'Kaydedilemedi.'); setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[12px] p-4 flex flex-col gap-3" style={{ border: `1px solid ${C.border}`, background: C.card }}>
      <div className="text-[14px] font-bold text-(--color-navy)">MP / XP Düzenle</div>
      <div className="grid grid-cols-2 gap-3">
        <Field label="MP değişimi" hint="Eklemek için 50, düşmek için -50">
          <input value={mpIn} onChange={num(setMpIn)} placeholder="0" inputMode="numeric" className={inputCls} style={fieldStyle} />
        </Field>
        <Field label="XP değişimi" hint="Haftalık sıralamayı etkilemez">
          <input value={xpIn} onChange={num(setXpIn)} placeholder="0" inputMode="numeric" className={inputCls} style={fieldStyle} />
        </Field>
      </div>
      <Field label="Gerekçe *" hint="Denetim kaydına yazılır, kullanıcı görmez">
        <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} placeholder="Örn. Yarışma ödülü" className={inputCls} style={fieldStyle} />
      </Field>
      {(mpDelta !== 0 || xpDelta !== 0) && (
        <div className="text-[13px] rounded-[10px] px-3 py-2" style={{ background: negative ? C.redBg : '#f9f9fb', color: negative ? C.red : C.textMid, border: `1px solid ${negative ? C.redBorder : C.borderLight}` }}>
          {negative
            ? 'Bakiye eksiye düşemez.'
            : <>Yeni bakiye: <b style={{ color: C.text }}>{newMp} MP</b> · <b style={{ color: C.text }}>{newXp} XP</b> (Seviye {levelFor(newXp).lvl})</>}
        </div>
      )}
      <Field label="Authenticator kodu *"><TotpInput value={code} onChange={setCode} /></Field>
      {error && <Msg kind="err">{error}</Msg>}
      <div className="flex justify-end gap-2">
        <Btn size="sm" variant="secondary" disabled={busy} onClick={onCancel}>Vazgeç</Btn>
        <Btn size="sm" disabled={!ready || busy} onClick={save}>{busy ? 'Kaydediliyor…' : 'Kaydet'}</Btn>
      </div>
    </div>
  );
}

// ── Hediye kupon (kimsenin MP'si düşmez) ─────────────────────────────────────
function GiftForm({ user, onCancel, onDone }) {
  const { brands } = useData();
  const [brandId, setBrandId] = useState('');
  const [description, setDescription] = useState('');
  const [couponCode, setCouponCode] = useState('');
  const [expiresOn, setExpiresOn] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const options = brands.filter((b) => b.type === 'muadil' && b.active !== false)
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'tr'))
    .map((b) => ({ value: String(b.id), label: b.name }));
  const brand = brands.find((b) => String(b.id) === brandId);
  const ready = brandId && description.trim().length >= 3 && couponCode.trim().length >= 3 && expiresOn && code.length === 6;

  const send = async () => {
    setBusy(true); setError('');
    try {
      await adminGiftCouponFn({ userId: user.id, brandId, couponCode: couponCode.trim(), description: description.trim(), expiresOn, totpCode: code });
      onDone(`Hediye kupon gönderildi: ${brand?.name || ''} — ${description.trim()}. Kullanıcıya bildirim gitti.`);
    } catch (e) {
      setError(e?.message || 'Gönderilemedi.'); setCode('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-[12px] p-4 flex flex-col gap-3" style={{ border: `1px solid ${C.goldBorder}`, background: C.card }}>
      <div>
        <div className="text-[14px] font-bold text-(--color-navy)">Hediye Kupon Gönder</div>
        <div className="text-[12px] mt-[2px]" style={{ color: C.textLight }}>Kullanıcının MP'si düşmez. Kupon, profilinde hediye olarak görünür.</div>
      </div>
      <div className="flex items-end gap-3">
        <PartnerLogo p={{ name: brand?.name || '?', logoUrl: brand?.logoImage }} size={38} />
        <div className="flex-1 min-w-0">
          <SearchableSelect label="Firma (muadil markası) *" placeholder="Marka ara veya seçin…" value={brandId} onChange={setBrandId} options={options} />
        </div>
      </div>
      <Field label="Kupon açıklaması *">
        <input value={description} onChange={(e) => setDescription(e.target.value)} maxLength={120} placeholder="Örn. %20 indirim" className={inputCls} style={fieldStyle} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Kupon kodu *">
          <input value={couponCode} onChange={(e) => setCouponCode(e.target.value)} maxLength={64} placeholder="İndirim kodu" className={inputCls} style={fieldStyle} />
        </Field>
        <Field label="Son kullanma tarihi *">
          <input type="date" value={expiresOn} min={todayIso()} onChange={(e) => setExpiresOn(e.target.value)} className={inputCls} style={fieldStyle} />
        </Field>
      </div>
      <Field label="Authenticator kodu *"><TotpInput value={code} onChange={setCode} /></Field>
      {error && <Msg kind="err">{error}</Msg>}
      <div className="flex justify-end gap-2">
        <Btn size="sm" variant="secondary" disabled={busy} onClick={onCancel}>Vazgeç</Btn>
        <Btn size="sm" disabled={!ready || busy} onClick={send}>{busy ? 'Gönderiliyor…' : 'Kuponu Gönder'}</Btn>
      </div>
    </div>
  );
}
