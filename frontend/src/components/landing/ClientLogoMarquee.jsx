import React from 'react';

const clientLogos = [
  {
    src: '/images/clients/permata-bank.webp?v=2',
    alt: 'Permata Bank',
    className: 'h-9 sm:h-10 max-w-[155px] sm:max-w-[175px]',
  },
  {
    src: '/images/clients/resik-cemerlang.webp?v=2',
    alt: 'Resik Cemerlang',
    className: 'h-9 sm:h-10 max-w-[155px] sm:max-w-[175px]',
  },
  {
    src: '/images/clients/sunat-rusunda.png?v=2',
    alt: 'Klinik Pratama Sunat Rusunda',
    className: 'h-10 sm:h-11 max-w-[140px] sm:max-w-[160px]',
  },
  {
    src: '/images/clients/vtrans.png?v=2',
    alt: 'VTrans',
    className: 'h-10 sm:h-11 max-w-[125px] sm:max-w-[145px]',
  },
  {
    src: '/images/clients/badan-gizi-nasional.png?v=2',
    alt: 'Badan Gizi Nasional',
    className: 'h-12 sm:h-14 max-w-[130px] sm:max-w-[150px]',
  },
  {
    src: '/images/clients/ana-global-solution.png?v=2',
    alt: 'Ana Global Solution',
    className: 'h-10 sm:h-11 max-w-[145px] sm:max-w-[165px]',
  },
  {
    src: '/images/clients/logicore-indo-techno.png?v=2',
    alt: 'Logicore Indo Techno',
    className: 'h-10 sm:h-11 max-w-[145px] sm:max-w-[165px]',
  },
  {
    src: '/images/clients/alana-beauty-bar.webp?v=2',
    alt: 'Alana Beauty Bar',
    className: 'h-10 sm:h-11 max-w-[140px] sm:max-w-[160px]',
  },
  {
    src: '/images/clients/bandar-aneka-teknik.png?v=2',
    alt: 'Bandar Aneka Teknik',
    className: 'h-12 sm:h-14 max-w-[130px] sm:max-w-[150px]',
  },
  {
    src: '/images/clients/farabi-ichsan-transindo.jpg?v=2',
    alt: 'Farabi Ichsan Transindo',
    className: 'h-10 sm:h-11 max-w-[155px] sm:max-w-[175px]',
  },
  {
    src: '/images/clients/asephi.webp?v=2',
    alt: 'ASEPHI',
    className: 'h-10 sm:h-11 max-w-[140px] sm:max-w-[160px]',
  },
  {
    src: '/images/clients/amrita-mahesa-prima.png?v=2',
    alt: 'Amrita Mahesa Prima',
    className: 'h-12 sm:h-14 max-w-[130px] sm:max-w-[150px]',
  },
  {
    src: '/images/clients/comeumrah.png?v=2',
    alt: 'Come Umrah',
    className: 'h-10 sm:h-11 max-w-[150px] sm:max-w-[170px]',
  },
  {
    src: '/images/clients/elektro-mini.png?v=2',
    alt: 'Elektro Mini',
    className: 'h-9 sm:h-10 max-w-[155px] sm:max-w-[175px]',
  },
];

export default function ClientLogoMarquee() {
  const displayLogos = [...clientLogos, ...clientLogos];

  return (
    <section className="py-6 sm:py-8 bg-slate-50/50 backdrop-blur-xs border-y border-slate-100 overflow-hidden relative">
      <div className="absolute inset-y-0 left-0 w-16 sm:w-32 bg-gradient-to-r from-slate-50 via-slate-50/80 to-transparent z-10 pointer-events-none" />
      <div className="absolute inset-y-0 right-0 w-16 sm:w-32 bg-gradient-to-l from-slate-50 via-slate-50/80 to-transparent z-10 pointer-events-none" />

      <div className="w-full overflow-hidden">
        <div className="animate-marquee flex items-center gap-4 sm:gap-6">
          {displayLogos.map((logo, index) => (
            <div
              key={index}
              className="flex items-center justify-center h-20 sm:h-22 w-44 sm:w-52 px-4 py-2.5 rounded-2xl bg-white border border-slate-100 shadow-2xs hover:shadow-md hover:border-sky-300 hover:scale-102 transition-all duration-300 shrink-0 group"
            >
              <img
                src={logo.src}
                alt={logo.alt || 'Klien NARA AC'}
                loading="lazy"
                decoding="async"
                className={`${logo.className} w-auto object-contain opacity-95 group-hover:opacity-100 group-hover:scale-105 transition-all duration-300`}
              />
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
