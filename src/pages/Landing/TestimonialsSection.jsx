import { useEffect, useRef, useState } from 'react';
import { useW } from '@/hooks/useW';
import { useData } from '@/contexts/DataContext';
import { C, F, FH } from '@/constants/theme';
import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';

gsap.registerPlugin(ScrollTrigger);

const TESTIMONIALS = [
  {
    av: 'S', name: 'Sami O.', role: 'Koleksiyoner', rating: 5,
    text: "Türkiye'de bütün firmaların bulunduğu, artısı eksisi ve bütün her şeyi ile objektif karşılaştırması olan tek site. Bundan sonra ilk önce Muadilci'de araştırma yapıp öyle alışveriş yapacağım.",
    index: '01',
  },
  {
    av: 'A', name: 'Ali O.', role: 'Parfüm Tutkunu', rating: 5,
    text: "Bu site sayesinde daha isabetli seçimler yapabileceğiz, kullanıcıların bizzat deneyimleri sayesinde pişman olma devri bitti, memnuniyet devri başladı.",
    index: '02',
  },
  {
    av: 'M', name: 'Mahmut E.', role: 'Topluluk Üyesi', rating: 5,
    text: "Lüks parfüm markalarının muadillerini bulmak için biçilmiş kaftan. Lüks parfümlerin yüksek maliyetleri karşısında Muadilci çok güzel iş çıkarıp tüm muadil markaları tek bir yerde topladı. Teşekkürler!",
    index: '03',
  },
];

function Stars({ rating }) {
  return (
    <div className="flex items-center gap-[3px]" aria-label={`${rating} üzerinden 5 yıldız`}>
      {[1, 2, 3, 4, 5].map(i => (
        <svg key={i} width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"
          fill={i <= rating ? C.goldLight : 'rgba(255,255,255,.15)'} xmlns="http://www.w3.org/2000/svg">
          <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
        </svg>
      ))}
    </div>
  );
}

// Altın tırnak ikonu (yazı tipi tırnağı yerine çizim → her ekranda aynı ağırlık)
function QuoteMark() {
  return (
    <svg width="18" height="14" viewBox="0 0 18 14" aria-hidden="true">
      <path fill="currentColor" d="M0 14V8.4C0 3.9 2.3 1.1 6.8 0l.9 1.7C5.3 2.5 4 4.1 3.9 6.3H7.4V14H0Zm10.6 0V8.4c0-4.5 2.3-7.3 6.8-8.4l.6 1.7c-2.4.8-3.7 2.4-3.8 4.6H18V14h-7.4Z" />
    </svg>
  );
}

// Kart: cam efektli koyu yüzey + altın kenar ışıltısı. Alıntı serif ve okunaklı (yüksek
// kontrast); hover'da kart hafifçe yükselir, kenar ve köşe ışığı belirginleşir.
function TestimonialCard({ t, i, compact }) {
  const [hovered, setHovered] = useState(false);
  return (
    <div className={`sr sr-d${i + 1}`} style={{ height: '100%' }}>
      <figure
        onMouseEnter={() => setHovered(true)}
        onMouseLeave={() => setHovered(false)}
        className="relative m-0 h-full flex flex-col overflow-hidden"
        style={{
          borderRadius: 24,
          padding: compact ? '26px 22px 22px' : '34px 32px 28px',
          background: 'linear-gradient(160deg, rgba(255,255,255,.075) 0%, rgba(255,255,255,.025) 45%, rgba(255,255,255,.015) 100%)',
          border: `1px solid ${hovered ? 'rgba(201,164,107,.45)' : 'rgba(255,255,255,.09)'}`,
          boxShadow: hovered
            ? '0 30px 60px -20px rgba(0,0,0,.7), 0 0 0 1px rgba(201,164,107,.08), inset 0 1px 0 rgba(255,255,255,.08)'
            : '0 20px 40px -24px rgba(0,0,0,.6), inset 0 1px 0 rgba(255,255,255,.06)',
          backdropFilter: 'blur(10px)',
          WebkitBackdropFilter: 'blur(10px)',
          transform: hovered ? 'translateY(-6px)' : 'translateY(0)',
          transition: 'transform .5s cubic-bezier(.16,1,.3,1), border-color .4s ease, box-shadow .5s ease',
        }}
      >
        {/* Üst kenar ışıltısı */}
        <div aria-hidden className="absolute left-8 right-8 top-0 h-px pointer-events-none"
          style={{ background: 'linear-gradient(90deg, transparent, rgba(201,164,107,.55), transparent)', opacity: hovered ? 1 : 0.55, transition: 'opacity .4s ease' }} />
        {/* Köşe ışığı */}
        <div aria-hidden className="absolute pointer-events-none"
          style={{ top: -80, right: -80, width: 220, height: 220, borderRadius: '50%', background: 'radial-gradient(circle, rgba(201,164,107,.16), transparent 65%)', opacity: hovered ? 1 : 0.5, transition: 'opacity .5s ease' }} />

        {/* Üst satır: tırnak rozeti + yıldızlar */}
        <div className="relative flex items-center justify-between">
          <span className="flex items-center justify-center rounded-full"
            style={{ width: 42, height: 42, color: C.goldLight, background: 'linear-gradient(135deg, rgba(201,164,107,.22), rgba(201,164,107,.06))', boxShadow: 'inset 0 0 0 1px rgba(201,164,107,.35)' }}>
            <QuoteMark />
          </span>
          <div className="flex items-center gap-2">
            <Stars rating={t.rating} />
            <span className="text-[12px] font-bold" style={{ color: 'rgba(255,255,255,.75)', fontFamily: F, fontVariantNumeric: 'tabular-nums' }}>{t.rating.toFixed(1)}</span>
          </div>
        </div>

        {/* Alıntı */}
        <blockquote className="relative m-0 grow" style={{ marginTop: compact ? 20 : 26 }}>
          <p className="m-0" style={{ fontFamily: FH, fontWeight: 500, fontSize: compact ? 19 : 21, lineHeight: 1.5, letterSpacing: '.003em', color: 'rgba(255,255,255,.9)' }}>
            {t.text}
          </p>
        </blockquote>

        {/* Yazar */}
        <figcaption className="relative flex items-center gap-[14px]" style={{ marginTop: compact ? 22 : 30, paddingTop: compact ? 18 : 22, borderTop: '1px solid rgba(255,255,255,.08)' }}>
          <span className="flex items-center justify-center rounded-full shrink-0"
            style={{ width: 44, height: 44, background: `linear-gradient(135deg, ${C.gold}, ${C.goldLight})`, boxShadow: '0 0 0 3px rgba(201,164,107,.18)', color: '#1a140c' }}>
            <span className="cap-center font-bold" style={{ fontFamily: FH, fontSize: 20 }}>{t.av}</span>
          </span>
          <span className="flex-1 min-w-0">
            <span className="block text-[15px] font-semibold text-white" style={{ fontFamily: F }}>{t.name}</span>
            <span className="block text-[12px] mt-[3px]" style={{ color: C.goldLight, fontFamily: F, letterSpacing: '.02em' }}>{t.role}</span>
          </span>
          <span className="text-[12px] font-bold tracking-[.14em]" style={{ color: 'rgba(255,255,255,.28)', fontFamily: F }}>{t.index}</span>
        </figcaption>
      </figure>
    </div>
  );
}

export function TestimonialsSection() {
  const { sm, xs } = useW();
  const { landingImages } = useData();
  const testimonialsBgSrc = landingImages?.testimonialsBg || null;
  const sectionRef = useRef(null);
  const headingRef = useRef(null);
  const marqueeRef = useRef(null);

  /* Heading parallax scroll */
  useEffect(() => {
    const heading = headingRef.current;
    if (!heading || sm) return;

    const tween = gsap.fromTo(heading,
      { yPercent: 8 },
      {
        yPercent: -8,
        ease: 'none',
        scrollTrigger: {
          trigger: heading,
          start: 'top bottom',
          end: 'bottom top',
          scrub: 1.5,
        },
      }
    );
    return () => tween.scrollTrigger?.kill();
  }, [sm]);

  /* Marquee scroll-driven speed */
  useEffect(() => {
    const el = marqueeRef.current;
    if (!el) return;
    gsap.to(el, {
      xPercent: -50,
      ease: 'none',
      duration: 24,
      repeat: -1,
    });
  }, []);

  /* Cards scroll-reveal */
  useEffect(() => {
    const section = sectionRef.current;
    if (!section) return;
    const items = section.querySelectorAll('.sr');
    const observer = new IntersectionObserver(
      entries => entries.forEach(e => { if (e.isIntersecting) { e.target.classList.add('visible'); observer.unobserve(e.target); } }),
      { threshold: 0.1 }
    );
    items.forEach(el => observer.observe(el));
    return () => observer.disconnect();
  }, []);

  const marqueeText = Array(8).fill('GERÇEK KULLANICI — GERÇEK DENEYİM — MUADILCI — ');

  return (
    <section
      ref={sectionRef}
      className="bg-(--color-text) overflow-hidden border-b border-white/[.06] relative"
    >
      {/* Full-section leaf background */}
      {testimonialsBgSrc && <img
        src={testimonialsBgSrc}
        alt=""
        aria-hidden="true"
        className="absolute inset-0 w-full h-full object-cover object-center pointer-events-none select-none z-0"
        style={{ opacity: 0.08, filter: 'grayscale(30%)' }}
      />}

      {/* Atmospheric glow */}
      <div className="absolute inset-0 pointer-events-none z-[1] bg-[radial-gradient(ellipse_60%_40%_at_20%_60%,rgba(184,147,90,.05)_0%,transparent_70%)]" />

      {/* ── Scrolling marquee strip ── */}
      <div className="border-b border-white/[.06] py-[14px] overflow-hidden whitespace-nowrap relative z-[2]">
        <div ref={marqueeRef} className="inline-block">
          {marqueeText.map((txt, i) => (
            <span
              key={i}
              className="text-[11px] font-bold text-white/45 tracking-[.22em] uppercase"
              style={{ fontFamily: F }}
            >
              {txt}
            </span>
          ))}
          {/* Duplicate for seamless loop */}
          {marqueeText.map((txt, i) => (
            <span
              key={`b${i}`}
              className="text-[11px] font-bold text-white/45 tracking-[.22em] uppercase"
              style={{ fontFamily: F }}
            >
              {txt}
            </span>
          ))}
        </div>
      </div>

      {/* ── Main content ── */}
      <div
        className="max-w-[1400px] mx-auto relative z-[2]"
        style={{
          display: 'grid',
          gridTemplateColumns: xs || sm ? '1fr' : '80px 1fr',
        }}
      >

        {/* Left vertical text strip */}
        {!xs && !sm && (
          <div className="flex items-center justify-center border-r border-white/[.06]">
            <div
              className="whitespace-nowrap text-[10px] font-bold text-white/[.18] tracking-[.25em] uppercase select-none"
              style={{ transform: 'rotate(-90deg)', fontFamily: F }}
            >
              KULLANICI DENEYİMLERİ — MUADILCI
            </div>
          </div>
        )}

        <div style={{ padding: xs || sm ? '64px 20px' : '88px 64px', minWidth: 0 }}>

          {/* Header */}
          <div className="sr mb-[72px]">
            <div className="inline-flex items-center gap-[10px] mb-6">
              <div className="w-7 h-px bg-(--color-gold)" />
              <span
                className="text-[10px] font-bold text-(--color-gold) tracking-[.2em] uppercase"
                style={{ fontFamily: F }}
              >
                Kullanıcıların Söyledikleri
              </span>
            </div>

            <h2
              ref={headingRef}
              className="font-light text-white leading-[1.0] tracking-[-0.02em] m-0"
              style={{
                fontFamily: FH,
                fontSize: xs ? '52px' : sm ? '64px' : 'clamp(64px, 6vw, 96px)',
              }}
            >
              Gerçek<br />
              kullanıcılar,<br />
              <em className="italic text-(--color-gold) font-normal">
                gerçek<br />deneyimler.
              </em>
            </h2>
          </div>

          {/* Kartlar: masaüstünde kademeli (ortadaki aşağıda), mobilde yatay kaydırmalı karusel */}
          {xs ? (
            <div className="flex overflow-x-auto snap-x snap-mandatory -mx-5 px-5 pb-2" style={{ gap: 12, scrollbarWidth: 'none' }}>
              {TESTIMONIALS.map((t, i) => (
                <div key={t.name} className="snap-center shrink-0" style={{ width: '86%' }}>
                  <TestimonialCard t={t} i={i} compact />
                </div>
              ))}
            </div>
          ) : (
            <div className="grid" style={{ gap: sm ? 16 : 22, gridTemplateColumns: sm ? '1fr 1fr' : 'repeat(3, 1fr)', paddingBottom: sm ? 0 : 48 }}>
              {TESTIMONIALS.map((t, i) => (
                <div key={t.name} style={{ height: '100%', transform: !sm && i === 1 ? 'translateY(48px)' : undefined }}>
                  <TestimonialCard t={t} i={i} compact={sm} />
                </div>
              ))}
            </div>
          )}

          {/* Bottom decorative line */}
          <div className="sr mt-16 flex items-center gap-6">
            <div className="flex-1 h-px bg-white/[.08]" />
            <span
              className="text-[10px] font-bold text-white/20 tracking-[.2em] uppercase"
              style={{ fontFamily: F }}
            >
              Muadilci Topluluğu
            </span>
            <div className="flex-1 h-px bg-white/[.08]" />
          </div>
        </div>
      </div>
    </section>
  );
}
