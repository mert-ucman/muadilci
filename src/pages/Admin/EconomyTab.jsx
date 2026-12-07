import { useState, useEffect } from 'react';
import QRCode from 'qrcode';
import { Switch } from '@/components/shared/Switch';
import { Btn, Card } from '@/components/ui';
import { C, F } from '@/constants/theme';
import {
  economyAdminStateFn, economyTotpBeginSetupFn, economyTotpConfirmSetupFn, updateEconomyConfigFn, invalidateEconomy,
  getEconomy, ECON_DEFAULTS, ECON_LIMITS,
} from '@/lib/gamification';

// Ekonomi değerleri — gruplar halinde. Alan adları sunucudaki ECON_DEFAULTS ile aynı.
// Satırlar: ad · XP · MP (alan yoksa o hücre boş kalır)
const ROWS = [
  { title: 'Günlük giriş', hint: 'Günde bir kez verilir.', xp: 'loginXp', mp: 'loginMp' },
  { title: 'Puan + yorum', hint: 'Üç puan da verilmiş ve yorum yazılmış değerlendirme.', xp: 'fullXp', mp: 'fullMp' },
  { title: 'Sadece puan', hint: 'Üç puan verilmiş, yorum yazılmamış.', xp: 'scoreOnlyXp', mp: 'scoreOnlyMp' },
  { title: 'Sadece yorum', hint: 'Yorum yazılmış, puan verilmemiş.', xp: 'textOnlyXp', mp: 'textOnlyMp' },
  { title: 'Günlük MP limiti', hint: "Yalnızca değerlendirmelerden gelen MP (giriş MP'si hariç).", xp: null, mp: 'reviewDailyMpCap' },
  { title: 'İndirim kodu', hint: 'Bu kadar MP = 1 İndirim Kodu Hakkı. Haklar birikir.', xp: null, mp: 'codeCostMp' },
  { title: 'Haftalık sıralama alt sınırı', hint: 'Haftalık sıralamaya girmek ve ödül almak için o hafta toplanması gereken en az XP.', xp: 'weeklyMinXp', mp: null },
  { title: 'Haftanın 1.si', hint: 'Pazartesi 00:00 sıfırlamasında verilir (yalnızca toplam XP).', xp: 'weeklyTop1Xp', mp: null },
  { title: 'Haftanın 2.si', hint: 'Pazartesi 00:00 sıfırlamasında verilir.', xp: 'weeklyTop2Xp', mp: null },
  { title: 'Haftanın 3.sü', hint: 'Pazartesi 00:00 sıfırlamasında verilir.', xp: 'weeklyTop3Xp', mp: null },
];
const COLS = 'minmax(0,1fr) 88px 88px';

const errMsg = (e, fallback) => e?.message && !String(e.message).startsWith('internal') ? e.message : fallback;

export function EconomyTab() {
  const [state, setState] = useState(null);       // economyAdminState sonucu
  const [loadErr, setLoadErr] = useState('');
  const [values, setValues] = useState({});
  const [code, setCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState(null);             // { ok, text }

  // Authenticator kurulumu
  const [setup, setSetup] = useState(null);         // { secret, qr }
  const [setupCode, setSetupCode] = useState('');
  const [setupBusy, setSetupBusy] = useState(false);
  const [setupErr, setSetupErr] = useState('');

  const load = async () => {
    setLoadErr('');
    try {
      const r = await economyAdminStateFn();
      setState(r.data);
      setValues(Object.fromEntries(Object.entries(r.data.values).map(([k, v]) => [k, String(v)])));
    } catch {
      // Sunucu fonksiyonu yoksa (henüz deploy edilmedi) değerleri doğrudan Firestore'dan
      // (economyConfig/current, herkese açık) göster; kaydetme sunucu gelince çalışır.
      try {
        const v = await getEconomy();
        setState({ offline: true, totpEnabled: true, values: v, defaults: ECON_DEFAULTS, limits: ECON_LIMITS, updatedAt: null });
        setValues(Object.fromEntries(Object.entries(v).map(([k, x]) => [k, String(x)])));
      } catch (e2) {
        setLoadErr(errMsg(e2, 'Ekonomi ayarları yüklenemedi.'));
      }
    }
  };
  useEffect(() => { load(); }, []);

  const beginSetup = async () => {
    setSetupBusy(true); setSetupErr('');
    try {
      const r = await economyTotpBeginSetupFn();
      const qr = await QRCode.toDataURL(r.data.otpauth, { width: 200, margin: 1 });
      setSetup({ secret: r.data.secret, qr });
    } catch (e) {
      setSetupErr(errMsg(e, 'Kurulum başlatılamadı.'));
    } finally {
      setSetupBusy(false);
    }
  };

  const confirmSetup = async () => {
    setSetupBusy(true); setSetupErr('');
    try {
      await economyTotpConfirmSetupFn({ code: setupCode.trim() });
      setSetup(null); setSetupCode('');
      await load();
    } catch (e) {
      setSetupErr(errMsg(e, 'Kod doğrulanamadı.'));
    } finally {
      setSetupBusy(false);
    }
  };

  const dirty = state && Object.keys(state.values).some((k) => String(state.values[k]) !== String(values[k]));

  const save = async () => {
    setSaving(true); setMsg(null);
    try {
      // mpEnabled aç/kapa, diğerleri tam sayı
      const payload = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, k === 'mpEnabled' ? v === 'true' : Number(v)]));
      await updateEconomyConfigFn({ values: payload, code: code.trim() });
      invalidateEconomy();
      setCode('');
      setMsg({ ok: true, text: 'Ekonomi ayarları kaydedildi. Yeni değerler bundan sonraki ödüllerde geçerli.' });
      await load();
    } catch (e) {
      setMsg({ ok: false, text: errMsg(e, 'Kaydedilemedi.') });
    } finally {
      setSaving(false);
    }
  };

  if (loadErr) return <Card style={{ padding: 24 }}><div style={{ color: C.red, fontFamily: F }}>{loadErr}</div></Card>;
  if (!state) return <Card style={{ padding: 24 }}><div style={{ color: C.textLight, fontFamily: F }}>Yükleniyor…</div></Card>;

  // ── 1) Authenticator kurulmamış → önce kurulum ──
  if (!state.totpEnabled) {
    return (
      <Card style={{ padding: 24, maxWidth: 560 }}>
        <div style={{ fontFamily: F }}>
          <h3 className="text-[18px] font-bold mt-0 mb-2 text-(--color-navy)">Ekonomi için Authenticator kurulumu</h3>
          <p className="text-[13px] mt-0 mb-4" style={{ color: C.textMid }}>
            Ekonomi değerlerindeki her değişiklik Google Authenticator'daki 6 haneli kodla onaylanır.
            Bu kayıt, girişte kullandığın doğrulamadan ayrıdır ve uygulamada "Muadilci Ekonomi" adıyla görünür.
          </p>
          {!setup ? (
            <Btn onClick={beginSetup} disabled={setupBusy}>{setupBusy ? 'Hazırlanıyor…' : 'Kurulumu başlat'}</Btn>
          ) : (
            <>
              <ol className="text-[13px] pl-5 mt-0 mb-3" style={{ color: C.textMid }}>
                <li>Google Authenticator'da "+" → "QR kodu tara" ile aşağıdaki kodu okut.</li>
                <li>Uygulamada görünen 6 haneli kodu gir.</li>
              </ol>
              <img src={setup.qr} alt="Authenticator QR kodu" width={200} height={200} className="block mb-2 rounded-lg" style={{ border: `1px solid ${C.border}` }} />
              <div className="text-[12px] mb-4 break-all" style={{ color: C.textLight }}>
                Tarayamıyorsan anahtarı elle gir: <b style={{ color: C.text, letterSpacing: '.05em' }}>{setup.secret}</b>
              </div>
              <div className="flex gap-2 items-center flex-wrap">
                <div style={{ width: 160 }}>
                  <CodeInput value={setupCode} onChange={setSetupCode} placeholder="123456" />
                </div>
                <Btn onClick={confirmSetup} disabled={setupBusy || setupCode.length !== 6}>{setupBusy ? 'Doğrulanıyor…' : 'Doğrula ve etkinleştir'}</Btn>
              </div>
            </>
          )}
          {setupErr && <div className="text-[13px] mt-3" style={{ color: C.red }}>{setupErr}</div>}
        </div>
      </Card>
    );
  }

  // ── 2) Değer düzenleme ──
  return (
    <div style={{ fontFamily: F, maxWidth: 760 }}>
      <Card style={{ padding: 24 }}>
        <h3 className="text-[18px] font-bold mt-0 mb-1 text-(--color-navy)">Ekonomi</h3>
        <p className="text-[13px] mt-0 mb-5" style={{ color: C.textMid }}>
          Değişiklikler yalnızca bundan sonra verilecek ödülleri etkiler; verilmiş ödüller değişmez.
          {state.updatedAt && <> Son değişiklik: {new Date(state.updatedAt).toLocaleString('tr-TR')}{state.updatedByName ? ` · ${state.updatedByName}` : ''}</>}
        </p>
        {state.offline && (
          <div className="text-[12px] font-semibold rounded-lg px-3 py-2 mb-4" style={{ color: C.orange, background: C.orangeBg, border: '1px solid #f0c878' }}>
            Ekonomi sunucu fonksiyonları henüz yayında değil. Değerler Firebase'den okunuyor; kaydetme ve Authenticator, fonksiyonlar deploy edilince çalışır.
          </div>
        )}

        {/* MP sistemi anahtarı: kapalıyken MP verilmez, kupon alınamaz, kullanıcılar "Yakında" notu görür */}
        {(() => {
          const on = values.mpEnabled === 'true';
          const changed = String(state.values.mpEnabled) !== values.mpEnabled;
          return (
            <div className="flex items-center justify-between gap-4 rounded-[12px] border px-4 py-3 mb-4" style={{ borderColor: changed ? C.gold : C.border, background: on ? C.goldBg : C.card }}>
              <div className="min-w-0">
                <div className="text-[13px] font-bold text-(--color-navy)">MP sistemi {on ? 'açık' : 'kapalı'}</div>
                <div className="text-[11px]" style={{ color: C.textLight }}>
                  {on
                    ? 'Kullanıcılar aşağıdaki oranlarla MP kazanır ve kupon alabilir.'
                    : 'Hiçbir kaynaktan MP verilmez, kupon alınamaz. Kullanıcılar MP alanlarında "Yakında" notunu görür. Aşağıdaki MP oranları saklanır, açınca geçerli olur.'}
                </div>
              </div>
              <Switch on={on} label="MP sistemi" onChange={(v) => { setValues((x) => ({ ...x, mpEnabled: String(v) })); setMsg(null); }} />
            </div>
          );
        })()}

        <div className="rounded-[12px] border overflow-hidden" style={{ borderColor: C.border }}>
          <div className="grid gap-3 px-4 py-2 text-[11px] font-bold uppercase tracking-[.05em]" style={{ gridTemplateColumns: COLS, background: C.surface, color: C.textMid }}>
            <span>Ad</span><span>XP</span><span>MP</span>
          </div>
          {ROWS.map((r, i) => (
            <div key={r.title} className="grid gap-3 px-4 py-3 items-center" style={{ gridTemplateColumns: COLS, background: C.card, borderTop: i ? `1px solid ${C.borderLight}` : 'none' }}>
              <div className="min-w-0">
                <div className="text-[13px] font-bold text-(--color-navy)">{r.title}</div>
                <div className="text-[11px]" style={{ color: C.textLight }}>{r.hint}</div>
              </div>
              {[r.xp, r.mp].map((k, j) => {
                if (!k) return <span key={j} className="text-[13px] text-center" style={{ color: C.textMuted }}>—</span>;
                const [min, max] = state.limits[k];
                const changed = String(state.values[k]) !== String(values[k]);
                return (
                  <input key={k} type="number" min={min} max={max} step={1} value={values[k] ?? ''} aria-label={`${r.title} ${j ? 'MP' : 'XP'}`}
                    onChange={(e) => { setValues((v) => ({ ...v, [k]: e.target.value })); setMsg(null); }}
                    className="w-full rounded-lg px-3 py-2 text-[14px] outline-none box-border"
                    style={{ border: `1px solid ${changed ? C.gold : C.border}`, background: C.card, color: C.text, fontFamily: F }} />
                );
              })}
            </div>
          ))}
        </div>

        <div className="mt-5 pt-4 flex items-end gap-3 flex-wrap" style={{ borderTop: `1px solid ${C.borderLight}` }}>
          <label style={{ width: 180 }}>
            <span className="block text-[12px] font-semibold mb-1" style={{ color: C.textMid }}>Authenticator kodu</span>
            <CodeInput value={code} onChange={setCode} placeholder="6 haneli kod" />
          </label>
          <Btn onClick={save} disabled={state.offline || !dirty || saving || code.length !== 6}>{saving ? 'Kaydediliyor…' : 'Kaydet'}</Btn>
          {dirty && (
            <Btn variant="secondary" onClick={() => { setValues(Object.fromEntries(Object.entries(state.values).map(([k, v]) => [k, String(v)]))); setMsg(null); }} disabled={saving}>
              Vazgeç
            </Btn>
          )}
        </div>
        {!dirty && <div className="text-[12px] mt-2" style={{ color: C.textLight }}>Kaydetmek için önce bir değeri değiştir.</div>}
        {msg && <div className="text-[13px] mt-3 font-semibold" style={{ color: msg.ok ? C.green : C.red }}>{msg.text}</div>}
      </Card>
    </div>
  );
}

// 6 haneli Authenticator kodu girişi (yalnızca rakam)
function CodeInput({ value, onChange, placeholder }) {
  return (
    <input value={value} onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))}
      placeholder={placeholder} inputMode="numeric" autoComplete="one-time-code"
      className="w-full rounded-[10px] px-[14px] py-[10px] text-[15px] outline-none box-border"
      style={{ border: `1px solid ${C.border}`, color: C.text, background: C.card, fontFamily: F, letterSpacing: '.15em' }} />
  );
}
