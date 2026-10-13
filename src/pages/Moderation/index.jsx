import { useEffect, useState } from 'react';
import { collection, onSnapshot, query, where } from 'firebase/firestore';
import { useAuth } from '@/contexts/AuthContext';
import { useData } from '@/contexts/DataContext';
import { Card, Badge, Btn, Modal } from '@/components/ui';
import { C, F } from '@/constants/theme';
import { useSeo } from '@/lib/seo';
import { db } from '@/lib/firebase';
import { BADGES, resolveReviewDeletionFn } from '@/lib/gamification';

// Puan verilmemiş değerlendirmede "—" göster
const sc = (v) => (typeof v === 'number' ? `${v}/10` : '—');
const KIND_LABEL = { full: 'Puan + yorum', scoreOnly: 'Sadece puan', textOnly: 'Sadece yorum' };

export function ModerationPage() {
  useSeo({ title: 'Moderasyon', noindex: true });
  const { isMod } = useAuth();
  const { comments, approveComment, rejectComment, muadilPerfumes } = useData();
  const [tab, setTab] = useState('reviews');
  const [delRequests, setDelRequests] = useState([]);
  const [busyId, setBusyId] = useState(null);
  const [delError, setDelError] = useState('');
  // Onay penceresi: { type: 'reject', c } | { type: 'approveAll' }
  const [confirm, setConfirm] = useState(null);
  const [bulk, setBulk] = useState(null);            // toplu onay ilerlemesi { done, total }
  const [modError, setModError] = useState('');

  const doReject = async (c) => {
    setConfirm(null); setModError('');
    try { await rejectComment(c.id); } catch { setModError('Yorum reddedilemedi. Lütfen tekrar deneyin.'); }
  };

  // Tümünü onayla: sırayla (her onay kendi bildirimini/güncellemesini yapar)
  const doApproveAll = async (list) => {
    setConfirm(null); setModError('');
    let failed = 0;
    setBulk({ done: 0, total: list.length });
    for (let i = 0; i < list.length; i++) {
      try { await approveComment(list[i].id); } catch { failed++; }
      setBulk({ done: i + 1, total: list.length });
    }
    setBulk(null);
    if (failed) setModError(`${failed} yorum onaylanamadı. Lütfen tekrar deneyin.`);
  };

  // Bekleyen silme talepleri (yalnızca mod/admin; küçük, canlı liste)
  useEffect(() => {
    if (!isMod) return;
    return onSnapshot(
      query(collection(db, 'reviewDeletionRequests'), where('status', '==', 'pending')),
      (snap) => setDelRequests(snap.docs.map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => (a.createdAt?.seconds ?? 0) - (b.createdAt?.seconds ?? 0))),
      () => setDelRequests([]),
    );
  }, [isMod]);

  const resolve = async (reviewId, approve) => {
    setBusyId(reviewId); setDelError('');
    try {
      await resolveReviewDeletionFn({ reviewId, approve });
    } catch (e) {
      setDelError(e?.message || 'İşlem yapılamadı.');
    } finally {
      setBusyId(null);
    }
  };

  if (!isMod) return (
    <div className="p-[60px] text-center text-[color:var(--color-text-light)]">
      Erişim yetkisi yok.
    </div>
  );

  const pending = comments.filter((c) => c.status === 'pending' || c.status === 'pending_update');

  return (
    <div className="min-h-screen bg-(--color-bg) p-8">
      <div className="max-w-[860px] mx-auto">
        <h1 className="text-[26px] font-black text-(--color-navy) mb-1">Yorum Moderasyonu</h1>
        <p className="text-(--color-text-light) text-sm mb-4">{pending.length} yorum onay bekliyor · {delRequests.length} silme talebi</p>

        <div className="flex gap-2 mb-6 flex-wrap">
          {[['reviews', `Onay Bekleyenler (${pending.length})`], ['deletions', `Silme Talepleri (${delRequests.length})`]].map(([k, l]) => (
            <button key={k} onClick={() => setTab(k)}
              className="rounded-[10px] px-4 py-2 text-[13px] font-semibold cursor-pointer transition-all duration-150"
              style={{ fontFamily: F, border: `1px solid ${tab === k ? C.gold : C.border}`, background: tab === k ? C.goldBg : C.card, color: tab === k ? C.gold : C.textMid }}>
              {l}
            </button>
          ))}
        </div>

        {tab === 'deletions' && (
          <div className="flex flex-col gap-[14px]">
            {delError && <div className="text-[13px] rounded-lg px-3 py-2" style={{ color: C.red, background: '#fff5f5', border: '1px solid #fecaca' }}>{delError}</div>}
            {!delRequests.length && (
              <Card style={{ padding: '60px', textAlign: 'center' }}>
                <div className="font-semibold text-(--color-navy)">Bekleyen silme talebi yok</div>
              </Card>
            )}
            {delRequests.map((q) => {
              const mp = muadilPerfumes.find((m) => String(m.id) === String(q.muadilId));
              const r = q.review || {};
              const res = q.reserved || {};
              return (
                <Card key={q.id} style={{ padding: '20px', border: `1px solid ${C.redBorder}` }}>
                  <div className="flex justify-between items-center flex-wrap gap-[6px] mb-1">
                    <span className="font-bold text-(--color-text)">{q.userName || 'Kullanıcı'}</span>
                    <div className="flex gap-[6px] items-center">
                      <Badge color="red">Silme Talebi</Badge>
                      <span className="text-xs text-(--color-text-light)">{q.createdAt?.toDate?.()?.toLocaleString('tr-TR') || ''}</span>
                    </div>
                  </div>
                  {mp && <div className="text-xs text-(--color-text-mid) mb-2">→ {mp.brandName} {mp.name}</div>}
                  <div className="flex gap-[10px] text-xs text-(--color-text-mid) mb-2 flex-wrap">
                    {q.kind && <span className="font-semibold">{KIND_LABEL[q.kind]}</span>}
                    <span>Ben. {sc(r.similarity)}</span><span>Yay. {sc(r.projection)}</span><span>Kal. {sc(r.longevity)}</span>
                  </div>
                  {r.text && <p className="text-sm text-(--color-text) leading-relaxed mb-3 mt-0">{r.text}</p>}
                  {q.reason && (
                    <div className="text-[13px] rounded-lg px-3 py-2 mb-3" style={{ background: C.surface, color: C.textMid }}>
                      <b>Neden:</b> {q.reason}
                    </div>
                  )}
                  <div className="text-[12px] mb-3" style={{ color: C.textMid }}>
                    Ayrılan tutar: <b>-{res.xp || 0} XP</b>{res.weeklyXp ? ` (haftalıktan -${res.weeklyXp})` : ''} · <b>-{res.mp || 0} MP</b>
                    {q.badgesLost?.length > 0 && <> · Kaybedilecek rozet: <b>{q.badgesLost.map((id) => BADGES[id]?.label || id).join(', ')}</b></>}
                    <div style={{ color: C.textLight }}>Reddedilirse tutar kullanıcıya iade edilir.</div>
                  </div>
                  <div className="flex gap-2 justify-end">
                    <Btn variant="secondary" size="sm" disabled={busyId === q.id} onClick={() => resolve(q.id, false)}>Reddet (İade Et)</Btn>
                    <Btn variant="danger" size="sm" disabled={busyId === q.id} onClick={() => resolve(q.id, true)}>Onayla ve Sil</Btn>
                  </div>
                </Card>
              );
            })}
          </div>
        )}

        {tab === 'reviews' && pending.length > 0 && (
          <div className="flex items-center justify-between gap-3 flex-wrap mb-4">
            <span className="text-[13px]" style={{ color: C.textMid }}>
              {bulk ? `Onaylanıyor… ${bulk.done}/${bulk.total}` : `${pending.length} yorum bekliyor`}
            </span>
            <Btn variant="success" size="sm" disabled={!!bulk} onClick={() => setConfirm({ type: 'approveAll' })}>
              Tümünü Onayla ({pending.length})
            </Btn>
          </div>
        )}
        {tab === 'reviews' && modError && (
          <div className="text-[13px] rounded-lg px-3 py-2 mb-4" style={{ color: C.red, background: '#fff5f5', border: '1px solid #fecaca' }}>{modError}</div>
        )}

        {tab === 'reviews' && !pending.length && (
          <Card style={{ padding: '60px', textAlign: 'center' }}>
            <div className="text-[36px] mb-3 flex justify-center">
              <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke={C.green} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
            </div>
            <div className="font-semibold text-(--color-navy)">Onay bekleyen yorum yok</div>
          </Card>
        )}

        {tab === 'reviews' && <div className="flex flex-col gap-[14px]">
          {pending.map((c) => {
            const mp = muadilPerfumes.find((m) => m.id === c.muadilPerfumeId);
            const isUpdate = c.status === 'pending_update';
            const pu = c.pendingUpdate;
            return (
              <Card key={c.id} style={{ padding: '20px', border: `1px solid ${isUpdate ? '#c4b5fd' : C.goldBorder}`, background: isUpdate ? '#faf5ff' : C.card }}>
                <div className="flex gap-[10px] mb-[10px]">
                  <div className="w-9 h-9 rounded-full flex items-center justify-center text-sm text-white font-bold shrink-0 overflow-hidden"
                    style={{ background: `linear-gradient(135deg,${C.gold},${C.goldLight})` }}>
                    {c.userPhotoURL
                      ? <img src={c.userPhotoURL} alt={c.userName} className="w-full h-full object-cover" onError={(e) => { e.currentTarget.style.display = 'none'; }} />
                      : (c.userAvatar?.length === 1 ? c.userAvatar : c.userName?.[0]?.toUpperCase() || '?')
                    }
                  </div>
                  <div className="flex-1">
                    <div className="flex justify-between items-center flex-wrap gap-[6px]">
                      <span className="font-bold text-(--color-text)">{c.userName}</span>
                      <div className="flex gap-[6px] items-center">
                        {isUpdate
                          ? <Badge color="purple">Güncelleme İsteği</Badge>
                          : <Badge color="orange">Yeni Yorum</Badge>
                        }
                        {c.abuseFlag && <Badge color="red">Şüpheli</Badge>}
                        <span className="text-xs text-(--color-text-light)">{c.date}</span>
                      </div>
                    </div>
                    {mp && <div className="text-xs text-(--color-text-mid) mt-[2px]">→ {mp.brandName} {mp.name}</div>}
                    {!isUpdate && (
                      <div className="flex gap-[10px] text-xs text-(--color-text-mid) mt-1">
                        <span>Ben. {sc(c.similarity)}</span><span>Yay. {sc(c.projection)}</span><span>Kal. {sc(c.longevity)}</span>
                      </div>
                    )}
                  </div>
                </div>

                {isUpdate && pu ? (
                  <div className="grid grid-cols-2 gap-[10px] mb-3">
                    <div className="bg-(--color-surface) border border-(--color-border) rounded-lg p-3">
                      <div className="text-[11px] font-bold text-(--color-text-mid) tracking-[.05em] uppercase mb-2">Mevcut Yorum</div>
                      <div className="flex gap-2 text-xs text-(--color-text-mid) mb-[6px] flex-wrap">
                        <span>Ben. {sc(c.similarity)}</span><span>Yay. {sc(c.projection)}</span><span>Kal. {sc(c.longevity)}</span>
                      </div>
                      <p className="text-[13px] text-(--color-text) leading-relaxed m-0">{c.text}</p>
                    </div>
                    <div className="bg-[#ede9fe] border border-[#c4b5fd] rounded-lg p-3">
                      <div className="text-[11px] font-bold text-[#6d28d9] tracking-[.05em] uppercase mb-2">Yeni Hali</div>
                      <div className="flex gap-2 text-xs text-[#6d28d9] mb-[6px] flex-wrap">
                        <span>Ben. {sc(pu.similarity)}</span><span>Yay. {sc(pu.projection)}</span><span>Kal. {sc(pu.longevity)}</span>
                      </div>
                      <p className="text-[13px] text-[#3b0764] leading-relaxed m-0">{pu.text}</p>
                    </div>
                  </div>
                ) : (
                  <p className="text-sm text-(--color-text) leading-relaxed mb-3">{c.text}</p>
                )}

                {c.abuseFlag && c.abuseReason && (
                  <div className="flex items-center gap-2 rounded-lg px-3 py-2 mb-3 text-[13px] font-semibold" style={{ background: '#fff5f5', border: '1px solid #fecaca', color: C.red }}>
                    <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="shrink-0"><path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>
                    Spam şüphesi: {c.abuseReason}
                  </div>
                )}
                <div className="flex gap-2 justify-end">
                  <Btn variant="danger" size="sm" disabled={!!bulk} onClick={() => setConfirm({ type: 'reject', c })}>
                    {isUpdate ? 'Reddet (Eskiyi Koru)' : 'Reddet'}
                  </Btn>
                  <Btn variant="success" size="sm" disabled={!!bulk} onClick={() => approveComment(c.id)}>
                    {isUpdate ? 'Onayla (Güncelle)' : 'Onayla'}
                  </Btn>
                </div>
              </Card>
            );
          })}
        </div>}
      </div>

      <Modal open={!!confirm} onClose={() => setConfirm(null)} width="420px"
        title={confirm?.type === 'approveAll' ? 'Tümünü onayla' : 'Yorumu reddet'}>
        {confirm?.type === 'reject' && (
          <div style={{ fontFamily: F }}>
            <p className="text-[14px] mt-0 mb-2" style={{ color: C.text }}>
              {confirm.c.status === 'pending_update'
                ? <><b>{confirm.c.userName}</b> kullanıcısının güncelleme isteğini reddetmek istediğine emin misin? Yorumun eski hâli korunur.</>
                : <><b>{confirm.c.userName}</b> kullanıcısının yorumunu reddetmek istediğine emin misin?</>}
            </p>
            {confirm.c.status !== 'pending_update' && (
              <p className="text-[12px] mt-0 mb-4" style={{ color: C.textLight }}>Reddedilen yorum yayınlanmaz ve ödül kazandırmaz.</p>
            )}
            <div className="flex gap-2 justify-end">
              <Btn variant="secondary" size="sm" onClick={() => setConfirm(null)}>Vazgeç</Btn>
              <Btn variant="danger" size="sm" onClick={() => doReject(confirm.c)}>Evet, reddet</Btn>
            </div>
          </div>
        )}
        {confirm?.type === 'approveAll' && (() => {
          const suspicious = pending.filter((c) => c.abuseFlag).length;
          return (
            <div style={{ fontFamily: F }}>
              <p className="text-[14px] mt-0 mb-2" style={{ color: C.text }}>
                Bekleyen <b>{pending.length}</b> yorumun hepsini onaylamak istediğine emin misin?
              </p>
              {suspicious > 0 && (
                <p className="text-[13px] font-semibold mt-0 mb-2" style={{ color: C.red }}>
                  Bunların {suspicious} tanesi "Şüpheli" olarak işaretli.
                </p>
              )}
              <p className="text-[12px] mt-0 mb-4" style={{ color: C.textLight }}>Onaylanan yorumlar yayınlanır ve sahiplerine ödül verilir.</p>
              <div className="flex gap-2 justify-end">
                <Btn variant="secondary" size="sm" onClick={() => setConfirm(null)}>Vazgeç</Btn>
                <Btn variant="success" size="sm" onClick={() => doApproveAll([...pending])}>Evet, tümünü onayla</Btn>
              </div>
            </div>
          );
        })()}
      </Modal>
    </div>
  );
}
