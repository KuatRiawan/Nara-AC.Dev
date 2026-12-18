export const ENGINE_C_SEGMENTS = [
  'Champions',
  'Pelanggan Loyal',
  'Potensial Tinggi',
  'Pelanggan Potensial',
  'Berisiko Hilang',
  'Terdaftar Belum Transaksi',
];

export const SEGMENT_RECOMMENDATIONS_MAP = {
  Champions: 'Prioritaskan jadwal teknisi & tawarkan program loyalti VIP.',
  'Pelanggan Loyal': 'Tawarkan paket cuci rutin berkala atau upsell cuci foam.',
  'Potensial Tinggi': 'Kirim pengingat servis berkala 3 bulanan untuk memperpendek jeda order.',
  'Pelanggan Potensial': 'Berikan promo repeat order pertama (diskon cuci kedua).',
  'Terdaftar Belum Transaksi': 'Kirim pesan onboarding & voucher diskon servis perdana.',
  'Berisiko Hilang': 'Jalankan kampanye win-back & pengingat perawatan AC berkala.',
};

const SEGMENT_STYLE_CONFIG = {
  Champions: {
    label: 'Champions',
    bg: 'bg-emerald-50 text-emerald-700 border-emerald-200',
    dot: 'bg-emerald-500',
    activePill: 'bg-emerald-600 text-white border-emerald-600 shadow-2xs',
    inactivePill: 'bg-white text-emerald-700 border-emerald-200 hover:bg-emerald-50/70',
    priority: 1,
    cluster: 5,
  },
  'Pelanggan Loyal': {
    label: 'Pelanggan Loyal',
    bg: 'bg-blue-50 text-blue-700 border-blue-200',
    dot: 'bg-blue-500',
    activePill: 'bg-blue-600 text-white border-blue-600 shadow-2xs',
    inactivePill: 'bg-white text-blue-700 border-blue-200 hover:bg-blue-50/70',
    priority: 2,
    cluster: 1,
  },
  'Potensial Tinggi': {
    label: 'Potensial Tinggi',
    bg: 'bg-indigo-50 text-indigo-700 border-indigo-200',
    dot: 'bg-indigo-500',
    activePill: 'bg-indigo-600 text-white border-indigo-600 shadow-2xs',
    inactivePill: 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-50/70',
    priority: 3,
    cluster: 4,
  },
  'Pelanggan Potensial': {
    label: 'Pelanggan Potensial',
    bg: 'bg-sky-50 text-sky-700 border-sky-200',
    dot: 'bg-sky-500',
    activePill: 'bg-sky-600 text-white border-sky-600 shadow-2xs',
    inactivePill: 'bg-white text-sky-700 border-sky-200 hover:bg-sky-50/70',
    priority: 4,
    cluster: 2,
  },
  'Berisiko Hilang': {
    label: 'Berisiko Hilang',
    bg: 'bg-amber-50 text-amber-800 border-amber-200',
    dot: 'bg-amber-500',
    activePill: 'bg-amber-600 text-white border-amber-600 shadow-2xs',
    inactivePill: 'bg-white text-amber-800 border-amber-200 hover:bg-amber-50/70',
    priority: 5,
    cluster: 0,
  },
  'Terdaftar Belum Transaksi': {
    label: 'Terdaftar Belum Transaksi',
    bg: 'bg-slate-100 text-slate-700 border-slate-200',
    dot: 'bg-slate-400',
    activePill: 'bg-slate-700 text-white border-slate-700 shadow-2xs',
    inactivePill: 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
    priority: 6,
    cluster: 3,
  },
};

export function getRfmBadge(segment) {
  if (!segment) return null;
  if (Object.prototype.hasOwnProperty.call(SEGMENT_STYLE_CONFIG, segment)) {
    return SEGMENT_STYLE_CONFIG[segment];
  }

  const s = String(segment).trim().toLowerCase();
  if (s.includes('champion')) {
    return { ...SEGMENT_STYLE_CONFIG.Champions, label: segment };
  }
  if (s.includes('loyal')) {
    return { ...SEGMENT_STYLE_CONFIG['Pelanggan Loyal'], label: segment };
  }
  if (s.includes('potensial tinggi') || (s.includes('potensial') && s.includes('tinggi'))) {
    return { ...SEGMENT_STYLE_CONFIG['Potensial Tinggi'], label: segment };
  }
  if (s.includes('potensial') || s.includes('potential') || s.includes('promising')) {
    return { ...SEGMENT_STYLE_CONFIG['Pelanggan Potensial'], label: segment };
  }
  if (s.includes('belum transaksi')) {
    return { ...SEGMENT_STYLE_CONFIG['Terdaftar Belum Transaksi'], label: segment };
  }
  if (
    s.includes('berisiko') ||
    s.includes('risk') ||
    s.includes('hibernat') ||
    s.includes('sleep') ||
    s.includes('attention')
  ) {
    return { ...SEGMENT_STYLE_CONFIG['Berisiko Hilang'], label: segment };
  }
  if (s.includes('lost') || s.includes('churn')) {
    return {
      label: segment,
      bg: 'bg-rose-50 text-rose-700 border-rose-200',
      dot: 'bg-rose-500',
      activePill: 'bg-rose-600 text-white border-rose-600 shadow-2xs',
      inactivePill: 'bg-white text-rose-700 border-rose-200 hover:bg-rose-50/70',
      priority: 7,
      cluster: null,
    };
  }

  return {
    label: segment,
    bg: 'bg-slate-50 text-slate-700 border-slate-200',
    dot: 'bg-slate-400',
    activePill: 'bg-slate-700 text-white border-slate-700 shadow-2xs',
    inactivePill: 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50',
    priority: 8,
    cluster: null,
  };
}

export function formatRupiahIdr(value) {
  if (value === null || value === undefined || value === '' || Number.isNaN(Number(value))) {
    return 'Rp 0';
  }
  return `Rp ${Math.round(Number(value)).toLocaleString('id-ID')}`;
}

export function formatRecencyHari(recencyHari, frequency = 0) {
  if (
    recencyHari === null ||
    recencyHari === undefined ||
    recencyHari === '' ||
    Number.isNaN(Number(recencyHari)) ||
    Number(recencyHari) < 0 ||
    Number(frequency) <= 0
  ) {
    return { text: 'Belum transaksi', isMuted: true };
  }
  const days = Math.trunc(Number(recencyHari));
  if (days === 0) {
    return { text: '0 hari', subtext: 'Hari ini', isMuted: false };
  }
  return { text: `${days} hari`, subtext: null, isMuted: false };
}

export function formatAvgGapHari(jedaHari) {
  if (jedaHari === null || jedaHari === undefined || jedaHari === '' || Number.isNaN(Number(jedaHari))) {
    return { text: 'Belum repeat', isMuted: true };
  }
  const num = Number(jedaHari);
  const rounded = Number.isInteger(num) ? num : Math.round(num * 10) / 10;
  return { text: `${rounded.toLocaleString('id-ID')} hari`, isMuted: false };
}

export function cleanCustomerName(nama) {
  const cleaned = String(nama || '').replace(/\s*\(CUST-\d+\)/i, '').trim();
  return cleaned || 'Pelanggan';
}

export function formatCustomerCode(customer) {
  if (customer?.kode_pelanggan) return customer.kode_pelanggan;
  if (customer?.id != null) return `CUST-${String(customer.id).padStart(3, '0')}`;
  return 'CUST-000';
}

export function formatScoredTimestamp(isoString) {
  if (!isoString) return null;
  const d = new Date(isoString);
  if (Number.isNaN(d.getTime())) return null;
  return `${d.toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })} WIB`;
}
