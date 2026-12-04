import { useEffect, useState } from 'react';
import { Card, Badge } from '@/components/ui';
import { C, F } from '@/constants/theme';
import { listenMyCouponReports } from '@/lib/coupons';

const fmt = (ts) => (ts?.toDate ? ts.toDate().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }) : '');

const STATUS = {
  pending: { label: 'İnceleniyor', color: 'orange' },
  approved: { label: 'Onaylandı · MP iade edildi', color: 'green' },
  rejected: { label: 'Reddedildi', color: 'red' },
};

// Profil › Taleplerim — "kod çalışmadı" talepleri, yeni → eski
// (Yorum silme artık talep gerektirmiyor: kullanıcı değerlendirmesini anında siler.)
export function RequestsTab({ userId, sm }) {
  const [items, setItems] = useState(null);

  useEffect(() => listenMyCouponReports(userId, setItems), [userId]);

  if (items === null) {
    return <div className="text-center py-10 text-[13px]" style={{ color: C.textLight }}>Yükleniyor…</div>;
  }

  if (!items.length) {
    return <div className="text-center" style={{ padding: sm ? '40px 20px' : '60px', color: C.textLight, fontFamily: F }}>Henüz bir talebin yok.</div>;
  }

  return (
    <div className="flex flex-col gap-3" style={{ fontFamily: F }}>
      {items.map((r) => {
        const st = STATUS[r.status] || STATUS.pending;
        return (
          <Card key={r.id} style={{ padding: sm ? '14px 16px' : '18px 22px' }}>
            <div className="flex justify-between items-center gap-2 flex-wrap mb-1">
              <span className="font-bold text-(--color-navy) text-[15px]">Kod çalışmadı · {r.partnerName}</span>
              <Badge color={st.color}>{st.label}</Badge>
            </div>
            <div className="text-[12px] mb-2" style={{ color: C.textLight }}>Gönderildi: {fmt(r.createdAt)}</div>

            <div className="text-[13px]" style={{ color: C.textMid }}>Kod: <b style={{ color: C.text }}>{r.code}</b> · {r.costMp} MP</div>
            {r.message && <p className="text-[13px] mt-2 mb-0" style={{ color: C.text }}>{r.message}</p>}
            {Array.isArray(r.images) && r.images.length > 0 && (
              <div className="flex gap-2 mt-2">
                {r.images.map((u, i) => (
                  <a key={i} href={u} target="_blank" rel="noopener noreferrer" className="block rounded-[8px] overflow-hidden" style={{ width: 56, height: 72, border: `1px solid ${C.border}` }}>
                    <img src={u} alt={`Kanıt ${i + 1}`} className="w-full h-full object-cover" />
                  </a>
                ))}
              </div>
            )}

            {r.reply && (
              <div className="rounded-[10px] px-3 py-2 mt-3 text-[13px]" style={{ background: C.goldBg, border: `1px solid ${C.goldBorder}` }}>
                <div className="text-[11px] font-bold uppercase tracking-[.05em] mb-1" style={{ color: C.gold }}>Admin yanıtı{r.resolvedAt ? ` · ${fmt(r.resolvedAt)}` : ''}</div>
                <div style={{ color: C.text }}>{r.reply}</div>
              </div>
            )}
            {!r.reply && r.status !== 'pending' && r.resolvedAt && (
              <div className="text-[12px] mt-2" style={{ color: C.textLight }}>Yanıtlandı: {fmt(r.resolvedAt)}</div>
            )}
          </Card>
        );
      })}
    </div>
  );
}
