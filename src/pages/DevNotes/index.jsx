import { useMemo, useState } from 'react';
import { useW } from '@/hooks/useW';
import { useSeo } from '@/lib/seo';
import { C, F, FH } from '@/constants/theme';
import { DEV_NOTES, NOTE_TYPES, COMING_SOON } from '@/data/devNotes';
import { Sparkles, Wrench, Bug, Rocket, CalendarDays, ChevronDown, Clock, Layers } from 'lucide-react';

const TYPE_ICON = { new: Sparkles, improved: Wrench, fixed: Bug };
const FILTERS = [{ k: 'all', l: 'Tümü' }, ...Object.entries(NOTE_TYPES).map(([k, v]) => ({ k, l: v.label }))];
const INITIAL = 4;

const fmtDate = (iso, opts = { day: 'numeric', month: 'long', year: 'numeric' }) =>
  new Intl.DateTimeFormat('tr-TR', opts).format(new Date(`${iso}T12:00:00+03:00`));

function TypePill({ type, size = 'sm' }) {
  const t = NOTE_TYPES[type];
  const Icon = TYPE_ICON[type];
  return (
    <span className="inline-flex items-center gap-[5px] rounded-full font-bold whitespace-nowrap"
      style={{ height: size === 'sm' ? 22 : 26, padding: size === 'sm' ? '0 9px' : '0 11px', fontSize: size === 'sm' ? 11 : 12, color: t.color, background: t.bg, border: `1px solid ${t.border}` }}>
      <Icon size={size === 'sm' ? 11 : 13} strokeWidth={2.4} />{t.label}
    </span>
  );
}

// ── Başlık ──────────────────────────────────────────────────────────────────
function Hero({ sm, latest, counts }) {
  return (
    <div className="relative overflow-hidden" style={{ background: `linear-gradient(135deg,${C.navy} 0%,#1b1712 60%,#2a2116 100%)` }}>
      <div aria-hidden className="absolute inset-0 pointer-events-none" style={{ background: 'radial-gradient(520px 260px at 85% 10%, rgba(201,164,107,.26), transparent 70%), radial-gradient(380px 220px at 10% 120%, rgba(201,164,107,.14), transparent 70%)' }} />
      <div aria-hidden className="absolute inset-0 pointer-events-none" style={{ opacity: 0.07, backgroundImage: 'radial-gradient(rgba(255,255,255,.9) 1px, transparent 1px)', backgroundSize: '22px 22px' }} />
      <div className="relative" style={{ maxWidth: 1100, margin: '0 auto', padding: sm ? '40px 16px 34px' : '64px 32px 56px' }}>
        <div className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[.16em]" style={{ color: C.goldLight }}>
          <span style={{ width: 22, height: 1, background: C.goldLight, display: 'inline-block' }} />Muadilci
        </div>
        <h1 className="m-0 mt-3 text-white" style={{ fontFamily: FH, fontWeight: 600, fontSize: sm ? 40 : 60, lineHeight: 1.02, letterSpacing: '-.01em' }}>
          Geliştirici <em style={{ color: C.goldLight, fontStyle: 'italic' }}>Notları</em>
        </h1>
        <p className="m-0 mt-4 text-[15px] leading-[1.6]" style={{ color: 'rgba(255,255,255,.72)', maxWidth: '52ch', fontFamily: F }}>
          Muadilci'de neler değişti, neler yeni? Yaptığımız her güncellemeyi burada, sade bir dille paylaşıyoruz.
        </p>
        <div className="flex flex-wrap gap-2 mt-6" style={{ fontFamily: F }}>
          <span className="inline-flex items-center gap-2 rounded-full text-[12px] font-semibold" style={{ height: 32, padding: '0 14px', background: 'rgba(255,255,255,.08)', border: '1px solid rgba(255,255,255,.16)', color: '#fff' }}>
            <Clock size={14} color={C.goldLight} />Son güncelleme: {fmtDate(latest)}
          </span>
          <span className="inline-flex items-center gap-2 rounded-full text-[12px] font-semibold" style={{ height: 32, padding: '0 14px', background: 'rgba(255,255,255,.08)', border: '1px solid rgba(255,255,255,.16)', color: '#fff' }}>
            <Layers size={14} color={C.goldLight} />{DEV_NOTES.length} güncelleme · {counts.new} yeni özellik
          </span>
        </div>
      </div>
    </div>
  );
}

// ── Sürüm kartı ─────────────────────────────────────────────────────────────
function ReleaseCard({ r, isLatest, items, sm }) {
  const hl = items.find((i) => i.highlight);
  const rest = items.filter((i) => i !== hl);
  return (
    <article className="relative" style={{ paddingLeft: sm ? 22 : 34 }}>
      {/* Zaman çizelgesi noktası */}
      <span className="absolute rounded-full" style={{ left: sm ? 0 : 6, top: 22, width: 14, height: 14, background: isLatest ? `linear-gradient(135deg,${C.gold},${C.goldLight})` : C.card, border: `3px solid ${isLatest ? C.goldBg : C.goldBorder}`, boxShadow: isLatest ? `0 0 0 4px rgba(201,164,107,.18)` : 'none' }} />
      <div className="rounded-[18px]" style={{ background: C.card, border: `1px solid ${isLatest ? C.goldBorder : C.border}`, boxShadow: isLatest ? '0 12px 32px rgba(184,150,90,.14)' : '0 1px 2px rgba(15,15,15,.04), 0 8px 24px rgba(15,15,15,.04)', padding: sm ? 18 : 24 }}>
        <div className="flex items-center gap-2 flex-wrap">
          <span className="inline-flex items-center gap-[6px] text-[12px] font-bold" style={{ color: C.goldDeep }}>
            <CalendarDays size={14} strokeWidth={2.2} />{fmtDate(r.date)}
          </span>
          {isLatest && <span className="text-[10px] font-extrabold uppercase tracking-[.1em] rounded-full px-[8px] py-[3px] text-white" style={{ background: `linear-gradient(135deg,${C.gold},${C.goldLight})` }}>En son</span>}
        </div>
        <h2 className="m-0 mt-2 text-(--color-navy)" style={{ fontFamily: FH, fontWeight: 700, fontSize: sm ? 26 : 30, lineHeight: 1.15 }}>{r.title}</h2>
        {r.summary && <p className="m-0 mt-2 text-[14px] leading-[1.6]" style={{ color: C.textMid }}>{r.summary}</p>}

        {hl && (
          <div className="mt-4 rounded-[14px] p-4" style={{ background: `linear-gradient(135deg,#fffdf9,${C.goldBg})`, border: `1px solid ${C.goldBorder}` }}>
            <div className="flex items-center gap-2 flex-wrap"><TypePill type={hl.type} size="md" /><span className="text-[11px] font-bold uppercase tracking-[.1em]" style={{ color: C.gold }}>Öne çıkan</span></div>
            <div className="mt-2 text-[16px] font-extrabold text-(--color-navy)">{hl.title}</div>
            <p className="m-0 mt-1 text-[14px] leading-[1.6]" style={{ color: C.text }}>{hl.text}</p>
          </div>
        )}

        {rest.length > 0 && (
          <ul className="m-0 p-0 list-none mt-4 flex flex-col">
            {rest.map((it, i) => (
              <li key={it.title} className={sm ? 'flex flex-col gap-[6px] py-3' : 'flex gap-3 py-3'} style={{ borderTop: i || hl ? `1px solid ${C.borderLight}` : 'none' }}>
                <div className="shrink-0 pt-[1px]" style={{ width: sm ? 'auto' : 104 }}><TypePill type={it.type} /></div>
                <div className="min-w-0">
                  <div className="text-[14px] font-bold" style={{ color: C.text }}>{it.title}</div>
                  <p className="m-0 mt-[2px] text-[13px] leading-[1.6]" style={{ color: C.textMid }}>{it.text}</p>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
    </article>
  );
}

// ── Kenar çubuğu parçaları ──────────────────────────────────────────────────
function FilterBar({ filter, setFilter, counts, vertical }) {
  return (
    <div className={vertical ? 'flex flex-col gap-1' : 'grid grid-cols-2 gap-2'}>
      {FILTERS.map(({ k, l }) => {
        const on = filter === k;
        const t = NOTE_TYPES[k];
        return (
          <button key={k} onClick={() => setFilter(k)} className="inline-flex items-center justify-between gap-3 rounded-[10px] cursor-pointer whitespace-nowrap text-[13px]"
            style={{ height: 38, padding: '0 12px', fontFamily: F, fontWeight: on ? 800 : 600, border: `1px solid ${on ? (t?.border || C.goldBorder) : (vertical ? 'transparent' : C.border)}`, background: on ? (t?.bg || C.goldBg) : (vertical ? 'transparent' : C.card), color: on ? (t?.color || C.goldDeep) : C.textMid }}>
            <span className="inline-flex items-center gap-2">
              {t ? (() => { const I = TYPE_ICON[k]; return <I size={14} strokeWidth={2.3} />; })() : <Layers size={14} strokeWidth={2.3} />}
              {l}
            </span>
            <span className="text-[11px] font-bold rounded-full px-[7px] py-[1px]" style={{ background: on ? '#fff' : C.surface, color: on ? (t?.color || C.goldDeep) : C.textLight }}>{counts[k]}</span>
          </button>
        );
      })}
    </div>
  );
}
function ComingSoon() {
  return (
    <div className="rounded-[18px] p-5" style={{ background: `linear-gradient(160deg,${C.navy},#2a2116)`, color: '#fff', fontFamily: F }}>
      <div className="flex items-center gap-2">
        <span className="w-[30px] h-[30px] rounded-[9px] flex items-center justify-center" style={{ background: 'rgba(201,164,107,.2)' }}><Rocket size={16} color={C.goldLight} /></span>
        <span className="text-[15px] font-extrabold">Yakında</span>
      </div>
      <ul className="m-0 p-0 list-none mt-4 flex flex-col gap-3">
        {COMING_SOON.map((c) => (
          <li key={c.title} className="flex gap-3">
            <span className="mt-[7px] w-[6px] h-[6px] rounded-full shrink-0" style={{ background: C.goldLight }} />
            <div>
              <div className="text-[13px] font-bold">{c.title}</div>
              <div className="text-[12px] leading-[1.5] mt-[2px]" style={{ color: 'rgba(255,255,255,.62)' }}>{c.text}</div>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Sayfa ───────────────────────────────────────────────────────────────────
export function DevNotesPage() {
  const { sm, w } = useW();
  const wide = !sm && w >= 960;
  const [filter, setFilter] = useState('all');
  const [showAll, setShowAll] = useState(false);
  useSeo({ title: 'Geliştirici Notları — Muadilci', description: 'Muadilci\'deki yeni özellikler, iyileştirmeler ve düzeltmeler.' });

  const counts = useMemo(() => {
    const c = { all: 0, new: 0, improved: 0, fixed: 0 };
    for (const r of DEV_NOTES) for (const it of r.items) { c[it.type] += 1; c.all += 1; }
    return c;
  }, []);

  const releases = DEV_NOTES
    .map((r) => ({ r, items: filter === 'all' ? r.items : r.items.filter((i) => i.type === filter) }))
    .filter((x) => x.items.length);
  const visible = showAll ? releases : releases.slice(0, INITIAL);

  return (
    <div className="min-h-screen bg-(--color-bg)" style={{ fontFamily: F }}>
      <Hero sm={sm} latest={DEV_NOTES[0].date} counts={counts} />

      <div style={{ maxWidth: 1100, margin: '0 auto', padding: sm ? '20px 16px 48px' : '36px 32px 72px' }}>
        <div className="grid gap-8" style={{ gridTemplateColumns: wide ? '240px minmax(0,1fr)' : 'minmax(0,1fr)', alignItems: 'start' }}>
          {/* Kenar çubuğu */}
          {wide ? (
            <aside className="flex flex-col gap-5" style={{ position: 'sticky', top: 96 }}>
              <div className="rounded-[18px] p-3" style={{ background: C.card, border: `1px solid ${C.border}` }}>
                <div className="text-[11px] font-bold uppercase tracking-[.1em] px-2 pt-1 pb-2" style={{ color: C.textLight }}>Filtrele</div>
                <FilterBar filter={filter} setFilter={setFilter} counts={counts} vertical />
              </div>
              <ComingSoon />
            </aside>
          ) : (
            <FilterBar filter={filter} setFilter={setFilter} counts={counts} />
          )}

          {/* Zaman çizelgesi */}
          <div className="relative">
            <span aria-hidden className="absolute" style={{ left: sm ? 6 : 12, top: 24, bottom: 24, width: 2, background: `linear-gradient(${C.goldBorder},${C.borderLight})` }} />
            <div className="flex flex-col gap-5">
              {visible.map(({ r, items }) => (
                <ReleaseCard key={r.id} r={r} items={items} isLatest={r.id === DEV_NOTES[0].id} sm={sm} />
              ))}
            </div>
            {releases.length > INITIAL && (
              <div className="flex justify-center mt-6" style={{ paddingLeft: sm ? 22 : 34 }}>
                <button onClick={() => setShowAll((s) => !s)} className="inline-flex items-center gap-2 rounded-full cursor-pointer text-[13px] font-bold"
                  style={{ height: 40, padding: '0 18px', background: C.card, border: `1px solid ${C.goldBorder}`, color: C.goldDeep, fontFamily: F }}>
                  {showAll ? 'Daha az göster' : `Daha eski notlar (${releases.length - INITIAL})`}
                  <ChevronDown size={16} style={{ transform: showAll ? 'rotate(180deg)' : 'none', transition: 'transform .2s' }} />
                </button>
              </div>
            )}
          </div>
        </div>

        {!wide && <div className="mt-8"><ComingSoon /></div>}
      </div>
    </div>
  );
}
