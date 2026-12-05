import { useEffect, useRef, useState } from 'react';
import { collection, limit, onSnapshot, orderBy, query, where } from 'firebase/firestore';
import { Btn, Card, Badge, Modal, SearchableSelect } from '@/components/ui';
import { useData } from '@/contexts/DataContext';
import { C, F } from '@/constants/theme';
import { db } from '@/lib/firebase';
import { savePartnerCodesFn, deletePartnerCodesFn, resolveCouponReportFn } from '@/lib/coupons';
import { PartnerLogo } from '@/components/shared/CouponModal';

const fieldStyle = { border: `1px solid ${C.border}`, color: C.text, background: C.card, fontFamily: F };
const inputCls = 'w-full rounded-[10px] px-3 py-2 text-[14px] outline-none box-border';
const fmt = (ts) => (ts?.toDate ? ts.toDate().toLocaleString('tr-TR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '');
const fmtDay = (ts) => (ts?.toDate ? ts.toDate().toLocaleDateString('tr-TR', { day: '2-digit', month: '2-digit', year: 'numeric' }) : '—');
// Bugün (İstanbul) YYYY-MM-DD — date picker'da geçmiş tarih seçilemesin
const todayIso = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Istanbul' }).format(new Date());
const thBase = { padding: '11px 14px', textAlign: 'left', fontSize: '12px', fontWeight: 700, color: C.textLight, letterSpacing: '.05em', textTransform: 'uppercase', borderBottom: `1px solid ${C.border}` };
const tdStyle = { padding: '11px 14px', fontSize: '13px', color: C.text };

// Kod durumu: Aktif = verilmemiş ve süresi dolmamış; diğer her şey Pasif (nedeniyle)
function codeState(c) {
  const expired = (c.expiresAt?.toMillis?.() ?? 0) < Date.now();
  if (c.status === 'available' && !expired) return { active: true, label: 'Aktif', reason: '' };
  const reason = c.status === 'assigned' ? 'Kullanıcıya verildi' : c.status === 'invalid' ? 'Geçersiz (talep onaylandı)' : expired ? 'Süresi doldu' : '';
  return { active: false, label: 'Pasif', reason };
}

// ════════════════════════════════════════════════════════════════════════════
//  Admin › Anlaşmalı Firmalar — firma seç → kod tablosu (filtre, tekli/çoklu silme)
// ════════════════════════════════════════════════════════════════════════════
export function PartnersTab() {
  const { brands } = useData();
  const [partners, setPartners] = useState(null);
  const [pick, setPick] = useState('');          // açılır listedeki seçim
  const [partnerId, setPartnerId] = useState(''); // "Seç" ile tabloya getirilen firma
  const [codes, setCodes] = useState(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('');   // '' | 'active' | 'passive'
  const [selected, setSelected] = useState(new Set());
  const [confirmDel, setConfirmDel] = useState(null);      // string[] (kod id'leri)
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState(null);
  const [addOpen, setAddOpen] = useState(false);

  useEffect(() => onSnapshot(collection(db, 'partners'), (s) => {
    setPartners(s.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'tr')));
  }, () => setPartners([])), []);   // kural henüz yayında değilse boş liste

  // Seçilen firmanın kodları (canlı)
  useEffect(() => {
    setCodes(null); setSelected(new Set()); setSearch(''); setStatusFilter(''); setMsg(null);
    if (!partnerId) return;
    return onSnapshot(collection(db, 'partners', partnerId, 'codes'),
      (s) => setCodes(s.docs.map((d) => ({ id: d.id, ...d.data() }))),
      () => setCodes([]));
  }, [partnerId]);

  const partner = (partners || []).find((p) => p.id === partnerId);
  const brand = partner && brands.find((b) => String(b.id) === String(partner.brandId || partner.id));
  const view = partner ? { ...partner, name: brand?.name || partner.name, logoUrl: brand?.logoImage || partner.logoUrl } : null;

  const q = search.trim().toLocaleLowerCase('tr-TR');
  const rows = (codes || [])
    .map((c) => ({ ...c, st: codeState(c) }))
    .filter((c) => (!q || c.code.toLocaleLowerCase('tr-TR').includes(q))
      && (!statusFilter || (statusFilter === 'active') === c.st.active))
    .sort((a, b) => (a.expiresAt?.toMillis?.() ?? 0) - (b.expiresAt?.toMillis?.() ?? 0));
  const allSelected = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggle = (id) => setSelected((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const toggleAll = () => setSelected(allSelected ? new Set() : new Set(rows.map((r) => r.id)));

  const doDelete = async () => {
    const ids = confirmDel; setConfirmDel(null); setBusy(true); setMsg(null);
    try {
      for (let i = 0; i < ids.length; i += 500) await deletePartnerCodesFn({ partnerId, codeIds: ids.slice(i, i + 500) });
      setSelected(new Set());
      setMsg({ ok: true, text: `${ids.length} kod silindi.` });
    } catch (e) {
      setMsg({ ok: false, text: e?.message || 'Kodlar silinemedi.' });
    } finally {
      setBusy(false);
    }
  };

  const activeCount = (codes || []).filter((c) => codeState(c).active).length;

  return (
    <div style={{ fontFamily: F }}>
      <div className="flex justify-between items-center mb-[14px] gap-3 flex-wrap">
        {selected.size > 0
          ? <Btn variant="danger" disabled={busy} onClick={() => setConfirmDel([...selected])}>Seçilenleri Sil ({selected.size})</Btn>
          : <div />}
        <Btn onClick={() => setAddOpen(true)}>+ Kod Ekle</Btn>
      </div>

      {/* 1) Firma seçimi */}
      <Card style={{ padding: 18, marginBottom: 14, overflow: 'visible' }}>
        <div className="flex items-end gap-3 flex-wrap">
          <div className="flex-1 min-w-[240px]">
            <SearchableSelect label="Anlaşmalı firma" placeholder={partners && !partners.length ? 'Henüz firma yok — "+ Kod Ekle" ile ekle' : 'Firma ara veya seçin…'}
              value={pick} onChange={setPick}
              options={(partners || []).map((p) => ({ value: p.id, label: p.name }))} />
          </div>
          <Btn disabled={!pick} onClick={() => setPartnerId(pick)}
            style={{ height: 36, padding: '0 22px', borderRadius: 8, justifyContent: 'center', minWidth: 88 }}>Seç</Btn>
        </div>
      </Card>

      {/* 2) Kod tablosu */}
      {view && (
        <Card style={{ overflow: 'hidden' }}>
          <div className="px-[18px] py-[14px] border-b border-(--color-border) flex items-center gap-3 flex-wrap">
            <PartnerLogo p={view} size={36} />
            <span className="font-bold text-(--color-navy)">{view.name}</span>
            {view.discountText && <Badge color="gold">{view.discountText}</Badge>}
            {view.websiteUrl && <a href={view.websiteUrl} target="_blank" rel="noopener noreferrer" className="text-[12px] font-semibold" style={{ color: C.gold }}>{view.websiteUrl.replace(/^https?:\/\//, '')}</a>}
            <span className="text-[12px] ml-auto" style={{ color: C.textMid }}>
              Aktif <b style={{ color: activeCount ? C.green : C.red }}>{activeCount}</b> · Verilen <b>{partner.assignedCount || 0}</b>
            </span>
          </div>
          <div className="flex items-center gap-[10px] px-4 py-3 border-b border-(--color-border) bg-[#fafafa] flex-wrap">
            <div className="relative flex-1 max-w-[340px] min-w-[180px]">
              <svg className="absolute left-[10px] top-1/2 -translate-y-1/2 pointer-events-none" width="15" height="15" fill="none" stroke={C.textLight} strokeWidth="2" viewBox="0 0 24 24"><circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" /></svg>
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Kod ara…"
                className="w-full box-border h-[34px] rounded-lg text-[13px] bg-white outline-none" style={{ ...fieldStyle, paddingLeft: 32 }} />
            </div>
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)}
              className="h-[34px] rounded-lg text-[13px] px-[10px] cursor-pointer outline-none" style={fieldStyle}>
              <option value="">Tüm durumlar</option>
              <option value="active">Aktif</option>
              <option value="passive">Pasif</option>
            </select>
            <span className="text-xs ml-auto whitespace-nowrap" style={{ color: C.textLight }}>{rows.length} / {(codes || []).length} kod</span>
          </div>
          {msg && <div className="px-4 py-2 text-[13px] font-semibold" style={{ color: msg.ok ? C.green : C.red }}>{msg.text}</div>}
          <div className="overflow-x-auto">
            <table className="w-full min-w-[560px] border-collapse">
              <thead><tr className="bg-[#f9f9fb]">
                <th style={{ ...thBase, width: 40 }}><input type="checkbox" checked={allSelected} onChange={toggleAll} /></th>
                <th style={thBase}>Kod</th>
                <th style={thBase}>Geçerlilik Tarihi</th>
                <th style={thBase}>Durum</th>
                <th style={{ ...thBase, width: 70 }}>İşlem</th>
              </tr></thead>
              <tbody>
                {codes === null && <tr><td colSpan={5} style={{ ...tdStyle, color: C.textLight, textAlign: 'center' }}>Yükleniyor…</td></tr>}
                {codes && !rows.length && (
                  <tr><td colSpan={5} style={{ ...tdStyle, color: C.textLight, textAlign: 'center', padding: 28 }}>
                    {codes.length ? 'Filtreye uyan kod yok.' : 'Bu firmanın henüz kodu yok.'}
                  </td></tr>
                )}
                {rows.map((c) => (
                  <tr key={c.id} style={{ borderBottom: `1px solid ${C.borderLight}`, background: selected.has(c.id) ? '#fffbeb' : 'transparent' }}>
                    <td style={{ ...tdStyle, width: 40 }}><input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} /></td>
                    <td style={{ ...tdStyle, fontFamily: 'ui-monospace, monospace', fontWeight: 700 }}>{c.code}</td>
                    <td style={tdStyle}>{fmtDay(c.expiresAt)}</td>
                    <td style={tdStyle}>
                      <div className="flex items-center gap-2 flex-wrap">
                        <Badge color={c.st.active ? 'green' : 'gray'}>{c.st.label}</Badge>
                        {c.st.reason && <span className="text-[11px]" style={{ color: C.textLight }}>{c.st.reason}</span>}
                      </div>
                    </td>
                    <td style={tdStyle}>
                      <button onClick={() => setConfirmDel([c.id])} disabled={busy} title="Kodu sil"
                        className="w-7 h-7 rounded-[7px] border-none cursor-pointer flex items-center justify-center" style={{ background: '#fff5f5', color: C.red }}>
                        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="3 6 5 6 21 6" /><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" /><path d="M10 11v6" /><path d="M14 11v6" /><path d="M9 6V4h6v2" /></svg>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Modal open={!!confirmDel} onClose={() => setConfirmDel(null)} title="Kodları sil" width="420px">
        {confirmDel && (
          <div style={{ fontFamily: F }}>
            <p className="text-[14px] mt-0 mb-2" style={{ color: C.text }}>
              <b>{confirmDel.length}</b> kod silinecek. Emin misiniz?
            </p>
            <p className="text-[12px] mt-0 mb-4" style={{ color: C.textLight }}>
              Bu işlem geri alınamaz. Kullanıcılara daha önce verilmiş kodlar onların kuponlarında kalmaya devam eder.
            </p>
            <div className="flex gap-2 justify-end">
              <Btn variant="secondary" size="sm" onClick={() => setConfirmDel(null)}>Vazgeç</Btn>
              <Btn variant="danger" size="sm" onClick={doDelete}>Evet, sil</Btn>
            </div>
          </div>
        )}
      </Modal>

      {addOpen && (
        <AddCodesModal brands={brands} partners={partners || []} onClose={() => setAddOpen(false)}
          onSaved={(id, text) => { setAddOpen(false); setPick(id); setPartnerId(id); setMsg({ ok: true, text }); }} />
      )}
    </div>
  );
}

// ── Kod ekleme: firma (muadil markası) → indirim başlığı → satır satır kod + geçerlilik tarihi → Kaydet ──
function AddCodesModal({ brands, partners, onClose, onSaved }) {
  const mkRow = (expiresOn = '') => ({ id: Date.now() + Math.random(), code: '', expiresOn });
  const [brandId, setBrandId] = useState('');
  const [discountText, setDiscountText] = useState('');
  const [rows, setRows] = useState(() => [mkRow()]);
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState([]);
  const rowsEndRef = useRef(null);
  const codeRefs = useRef({});
  const addRowRef = useRef(null);
  const savingRef = useRef(false);
  savingRef.current = saving;

  const brand = brands.find((b) => String(b.id) === brandId);
  const existing = partners.find((p) => p.id === brandId);
  const website = brand?.website && brand.website !== 'website yok'
    ? (/^https?:\/\//i.test(brand.website) ? brand.website : `https://${brand.website}`) : '';
  const brandOptions = brands.filter((b) => b.type === 'muadil' && b.active !== false)
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'tr'))
    .map((b) => ({ value: String(b.id), label: b.name }));
  const minDate = todayIso();

  const setRow = (id, patch) => setRows((prev) => prev.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const removeRow = (id) => setRows((prev) => (prev.length > 1 ? prev.filter((r) => r.id !== id) : prev));
  const addRow = () => {
    // Yeni satır önceki satırın tarihini devralır (aynı partide gelen kodlar genelde aynı tarihli)
    const r = mkRow(rows[rows.length - 1]?.expiresOn || '');
    setRows((prev) => [...prev, r]);
    setTimeout(() => { rowsEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); codeRefs.current[r.id]?.focus(); }, 60);
  };
  addRowRef.current = addRow;

  useEffect(() => {
    const h = (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && !savingRef.current) { e.preventDefault(); addRowRef.current(); }
    };
    document.addEventListener('keydown', h);
    return () => document.removeEventListener('keydown', h);
  }, []);

  const pickBrand = (val) => {
    setBrandId(val);
    const p = partners.find((x) => x.id === val);
    if (p?.discountText) setDiscountText(p.discountText);   // mevcut firmanın başlığı
  };

  const filled = rows.filter((r) => r.code.trim());
  const save = async () => {
    const errs = [];
    if (!brand) errs.push('Firma seçilmedi.');
    if (!discountText.trim()) errs.push('İndirim başlığı zorunlu.');
    if (!filled.length) errs.push('En az bir kod gir.');
    filled.forEach((r, i) => { if (!r.expiresOn) errs.push(`${rows.indexOf(r) + 1}. satır: geçerlilik tarihi seçilmedi.`); });
    const dup = filled.map((r) => r.code.trim()).filter((c, i, a) => a.indexOf(c) !== i);
    if (dup.length) errs.push(`Aynı kod birden fazla satırda: ${[...new Set(dup)].join(', ')}`);
    if (errs.length) { setErrors(errs); return; }

    setErrors([]); setSaving(true);
    try {
      const r = await savePartnerCodesFn({
        brandId, discountText: discountText.trim(),
        rows: filled.map((x) => ({ code: x.code.trim(), expiresOn: x.expiresOn })),
      });
      const { added, duplicates } = r.data;
      onSaved(r.data.partnerId, `${added} kod eklendi${duplicates.length ? `; ${duplicates.length} kod zaten vardı, atlandı (${duplicates.slice(0, 5).join(', ')}${duplicates.length > 5 ? '…' : ''})` : ''}.`);
    } catch (e) {
      setErrors([e?.message || 'Kaydedilemedi.']);
      setSaving(false);
    }
  };

  const cell = 'h-[36px] box-border w-full rounded-[8px] px-[10px] text-[13px] bg-white outline-none';
  return (
    <Modal open onClose={saving ? () => {} : onClose} title="Kod Ekle" width="680px">
      <div style={{ fontFamily: F }}>
        {/* Firma + indirim başlığı */}
        <div className="mb-5 pb-5" style={{ borderBottom: `1px solid ${C.border}` }}>
          {/* Site satırı logonun altında değil, seçim kutusunun hizasında (44px logo + 12px boşluk) */}
          <div className="flex items-end gap-3">
            <PartnerLogo p={{ name: brand?.name || '?', logoUrl: brand?.logoImage }} size={44} />
            <div className="flex-1 min-w-0">
              <SearchableSelect label="Firma (muadil markası) *" placeholder="Marka ara veya seçin…"
                value={brandId} onChange={pickBrand} options={brandOptions} autoOpen />
            </div>
          </div>
          {brand && (
            <div className="text-[12px] mt-[6px]" style={{ color: C.textMid, paddingLeft: 56 }}>
              Site: {website
                ? <a href={website} target="_blank" rel="noopener noreferrer" className="font-semibold" style={{ color: C.gold }}>{website.replace(/^https?:\/\//, '')}</a>
                : <span style={{ color: C.textLight }}>markada site adresi yok</span>}
              {existing && <span style={{ color: C.textLight }}> · Bu firma zaten anlaşmalı; kodlar mevcut listeye eklenir.</span>}
            </div>
          )}
          <label className="block mt-4">
            <span className="block text-[13px] font-semibold mb-[6px]" style={{ color: C.textMid }}>İndirim başlığı *</span>
            <input value={discountText} onChange={(e) => setDiscountText(e.target.value)} maxLength={60}
              placeholder="Örn. %15 indirim" className={inputCls} style={fieldStyle} />
          </label>
        </div>

        {/* Satır başlıkları */}
        <div className="grid gap-x-3 px-1 mb-2" style={{ gridTemplateColumns: '22px 1fr 170px 28px' }}>
          {['#', 'Kod', 'Geçerlilik tarihi', ''].map((h, i) => (
            <span key={i} className="text-[11px] font-bold uppercase tracking-[.05em]" style={{ color: C.textLight }}>{h}</span>
          ))}
        </div>

        {/* Satırlar */}
        <div className="flex flex-col gap-[6px] mb-3 max-h-[40vh] overflow-y-auto pr-1">
          {rows.map((row, idx) => (
            <div key={row.id} className="grid gap-x-3 items-center" style={{ gridTemplateColumns: '22px 1fr 170px 28px' }}>
              <span className="text-[12px] font-bold text-center" style={{ color: C.textLight }}>{idx + 1}</span>
              <input ref={(el) => { codeRefs.current[row.id] = el; }} value={row.code} disabled={!brandId}
                onChange={(e) => setRow(row.id, { code: e.target.value })} placeholder="İndirim kodu"
                className={`${cell} font-mono`} style={{ border: `1px solid ${row.code ? C.goldBorder : C.border}`, color: C.text }} />
              <input type="date" value={row.expiresOn} min={minDate} disabled={!brandId}
                onChange={(e) => setRow(row.id, { expiresOn: e.target.value })}
                className={cell} style={{ border: `1px solid ${row.expiresOn ? C.goldBorder : C.border}`, color: C.text, fontFamily: F }} />
              <button onClick={() => removeRow(row.id)} disabled={rows.length === 1}
                className="flex items-center justify-center w-7 h-7 rounded-[7px] border-none text-[17px] font-bold leading-none"
                style={{ background: rows.length === 1 ? '#f5f5f5' : '#fff5f5', color: rows.length === 1 ? C.textLight : C.red, cursor: rows.length === 1 ? 'not-allowed' : 'pointer' }}>×</button>
            </div>
          ))}
          <div ref={rowsEndRef} />
        </div>

        {/* Satır Ekle */}
        <div className="flex items-center gap-3 mb-5">
          <button onClick={addRow} disabled={!brandId}
            className="flex items-center gap-[6px] h-[34px] px-[14px] rounded-[8px] text-[13px] font-semibold"
            style={{ border: `1.5px dashed ${brandId ? C.gold : C.border}`, color: brandId ? C.gold : C.textLight, background: brandId ? C.goldBg : '#fafafa', cursor: brandId ? 'pointer' : 'not-allowed', fontFamily: F }}>
            <svg width="13" height="13" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><line x1="12" y1="5" x2="12" y2="19" /><line x1="5" y1="12" x2="19" y2="12" /></svg>
            Satır Ekle
          </button>
          <span className="text-[11px]" style={{ color: C.textLight }}>
            ya da Ctrl + ↵ · yeni satır önceki satırın tarihini alır
          </span>
        </div>

        {errors.length > 0 && (
          <div className="mb-4 px-3 py-2 bg-[#fff5f5] border border-[#fecaca] rounded-lg">
            {errors.map((e, i) => <div key={i} className="text-[13px]" style={{ color: C.red }}>{e}</div>)}
          </div>
        )}

        <div className="flex items-center justify-between pt-1">
          <span className="text-[13px]" style={{ color: C.textLight }}>{filled.length} / {rows.length} satır dolu</span>
          <div className="flex gap-2">
            <Btn variant="secondary" disabled={saving} onClick={onClose}>Vazgeç</Btn>
            <Btn disabled={saving || !brandId} onClick={save}>{saving ? 'Kaydediliyor…' : 'Kaydet'}</Btn>
          </div>
        </div>
      </div>
    </Modal>
  );
}

// ════════════════════════════════════════════════════════════════════════════
//  Admin › Kupon Talepleri — "kod çalışmadı" talepleri: kanıt görselleri + yanıt
// ════════════════════════════════════════════════════════════════════════════
const REPORT_STATUS = {
  pending: { label: 'Bekliyor', color: 'orange' },
  approved: { label: 'Onaylandı · MP iade', color: 'green' },
  rejected: { label: 'Reddedildi', color: 'red' },
};

export function CouponReportsTab() {
  const [showAll, setShowAll] = useState(false);
  const [reports, setReports] = useState(null);
  const [replies, setReplies] = useState({});
  const [busyId, setBusyId] = useState(null);
  const [err, setErr] = useState('');
  const [zoom, setZoom] = useState(null);

  useEffect(() => {
    setReports(null);
    const q = showAll
      ? query(collection(db, 'couponReports'), orderBy('createdAt', 'desc'), limit(100))
      : query(collection(db, 'couponReports'), where('status', '==', 'pending'));
    return onSnapshot(q, (s) => setReports(s.docs.map((d) => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (b.createdAt?.seconds ?? 0) - (a.createdAt?.seconds ?? 0))), () => setReports([]));
  }, [showAll]);

  const resolve = async (r, approve) => {
    setBusyId(r.id); setErr('');
    try {
      await resolveCouponReportFn({ claimId: r.id, approve, reply: replies[r.id] || '' });
    } catch (e) {
      setErr(e?.message || 'İşlem yapılamadı.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div style={{ fontFamily: F }}>
      <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
        <div>
          <h3 className="text-[18px] font-bold m-0 text-(--color-navy)">Kupon Talepleri</h3>
          <p className="text-[13px] mt-1 mb-0" style={{ color: C.textMid }}>
            "Kod çalışmadı" talepleri. Onaylarsan harcanan MP kullanıcıya iade edilir ve kod geçersiz işaretlenir. Yanıtın kullanıcının Taleplerim ekranında görünür.
          </p>
        </div>
        <Btn size="sm" variant="secondary" onClick={() => setShowAll((x) => !x)}>{showAll ? 'Yalnızca bekleyenler' : 'Tüm talepler'}</Btn>
      </div>
      {err && <div className="text-[13px] rounded-lg px-3 py-2 mb-3" style={{ color: C.red, background: '#fff5f5', border: '1px solid #fecaca' }}>{err}</div>}
      {reports === null && <div className="text-[13px]" style={{ color: C.textLight }}>Yükleniyor…</div>}
      {reports && !reports.length && (
        <Card style={{ padding: 40, textAlign: 'center' }}><div style={{ color: C.textLight }}>{showAll ? 'Henüz talep yok.' : 'Bekleyen talep yok.'}</div></Card>
      )}
      <div className="flex flex-col gap-3">
        {(reports || []).map((r) => {
          const st = REPORT_STATUS[r.status] || REPORT_STATUS.pending;
          const pending = r.status === 'pending';
          const reply = replies[r.id] || '';
          return (
            <Card key={r.id} style={{ padding: 18 }}>
              <div className="flex justify-between items-center gap-2 flex-wrap mb-1">
                <span className="text-[15px] font-bold text-(--color-navy)">{r.partnerName} · <span className="font-mono">{r.code}</span></span>
                <Badge color={st.color}>{st.label}</Badge>
              </div>
              <div className="text-[12px] mb-2" style={{ color: C.textLight }}>
                {r.userName || 'Kullanıcı'}{r.userEmail ? ` · ${r.userEmail}` : ''} · {fmt(r.createdAt)} · {r.costMp} MP
              </div>
              {r.message && <p className="text-[14px] mt-0 mb-3" style={{ color: C.text }}>{r.message}</p>}
              <div className="flex gap-2 mb-3 flex-wrap">
                {(r.images || []).map((u, i) => (
                  <button key={i} onClick={() => setZoom(u)} className="p-0 rounded-[10px] overflow-hidden cursor-zoom-in" style={{ width: 96, height: 128, border: `1px solid ${C.border}`, background: C.surface }}>
                    <img src={u} alt={`Kanıt ${i + 1}`} className="w-full h-full object-cover" />
                  </button>
                ))}
              </div>
              {pending ? (
                <>
                  <textarea value={reply} onChange={(e) => setReplies((x) => ({ ...x, [r.id]: e.target.value }))} rows={2} maxLength={1000}
                    placeholder="Kullanıcıya yanıtın (zorunlu)" className={inputCls} style={fieldStyle} />
                  <div className="flex gap-2 justify-end mt-2">
                    <Btn size="sm" variant="danger" disabled={busyId === r.id || reply.trim().length < 3} onClick={() => resolve(r, false)}>Reddet</Btn>
                    <Btn size="sm" variant="success" disabled={busyId === r.id || reply.trim().length < 3} onClick={() => resolve(r, true)}>Onayla ve {r.costMp} MP iade et</Btn>
                  </div>
                </>
              ) : r.reply && (
                <div className="rounded-[10px] px-3 py-2 text-[13px]" style={{ background: C.goldBg, border: `1px solid ${C.goldBorder}` }}>
                  <b>Yanıt{r.resolvedAt ? ` · ${fmt(r.resolvedAt)}` : ''}:</b> {r.reply}
                </div>
              )}
            </Card>
          );
        })}
      </div>

      <Modal open={!!zoom} onClose={() => setZoom(null)} title="Kanıt görseli" width="720px">
        {zoom && <img src={zoom} alt="Kanıt" className="w-full h-auto rounded-[10px]" />}
      </Modal>
    </div>
  );
}
