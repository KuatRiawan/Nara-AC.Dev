import { useState, useRef, useEffect, useMemo } from 'react';
import { Link } from 'react-router-dom';
import api from '../api';
import { 
  MessageSquare, X, Send, Bot, Maximize2, Minimize2, 
  RotateCcw, Copy, Check, Wrench, ShieldCheck, Truck, 
  Tag, Clock, ChevronRight, Sparkles, Info
} from 'lucide-react';
import { cn } from '../lib/utils';
import { buildWhatsAppUrl } from '../hooks/useBusinessProfile';

// ===== Helper: ubah slot chatbot -> URL form booking (prefill agar user tidak mengisi 2x) =====
const tierFromLayanan = (layanan) => {
  const s = (Array.isArray(layanan) ? layanan.join(' ') : String(layanan || '')).toLowerCase();
  if (s.includes('semi')) return 'semioh';
  if (s.includes('overhaul')) return 'overhaul';
  if (s.includes('foam') || s.includes('sabun')) return 'foam';
  if (s.includes('bongkar')) return 'bongkar';
  if (s.includes('pasang')) return 'pasang';
  if (s.includes('cuci') || s.includes('servis')) return 'biasa';
  if (s.includes('cek') || s.includes('diagnosa') || s.includes('rusak') || s.includes('error') || s.includes('keluhan')) return 'diagnosa';
  return null;
};

const kapasitasFromPk = (pk) => {
  const raw = Array.isArray(pk) ? pk[0] : pk;
  const n = parseFloat(String(raw ?? '').replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0) return null;
  return n > 1.25 ? '1.5-2' : '0.5-1';
};

const lokasiFromSlot = (lokasi) => {
  const s = String(lokasi || '').toLowerCase();
  if (s.includes('apart') || s.includes('kos')) return 'apartemen';
  if (s.includes('kantor') || s.includes('perusahaan') || s.includes('bisnis')) return 'kantor';
  if (s.includes('rumah')) return 'rumah';
  return null;
};

const buildBookingUrl = (slots = {}) => {
  const params = new URLSearchParams();
  const tier = tierFromLayanan(slots.LAYANAN);
  if (tier) {
    if (tier === 'pasang' || tier === 'bongkar') params.set('kategori', 'pasang_bongkar');
    else if (tier === 'diagnosa') params.set('kategori', 'diagnosa');
    else params.set('kategori', 'cuci');
    params.set('tier', tier);
  }
  const kapasitas = kapasitasFromPk(slots.PK);
  if (kapasitas) params.set('kapasitas', kapasitas);
  const lokasi = lokasiFromSlot(slots.LOKASI);
  if (lokasi) params.set('lokasi', lokasi);
  const units = parseInt(Array.isArray(slots.JUMLAH_UNIT) ? slots.JUMLAH_UNIT[0] : (slots.JUMLAH_UNIT || slots.UNIT || ''), 10);
  if (Number.isFinite(units) && units > 0) params.set('units', String(units));
  const qs = params.toString();
  return `/booking${qs ? `?${qs}` : ''}`;
};

// Helper pemformat teks markdown ringan & responsif
function FormattedMessage({ text }) {
  if (!text) return null;

  const lines = text.split('\n');

  return (
    <div className="space-y-1.5 leading-relaxed text-[13.5px] sm:text-sm">
      {lines.map((line, lineIdx) => {
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={lineIdx} className="h-1.5" />;
        }

        // Bullet point parsing
        const isBullet = trimmed.startsWith('* ') || trimmed.startsWith('- ') || trimmed.startsWith('• ');
        const cleanLine = isBullet ? trimmed.replace(/^(\*|-|•)\s+/, '') : line;

        // Bold & code tag parsing
        const parts = cleanLine.split(/(\*\*.*?\*\*|`.*?`)/g);
        const renderedParts = parts.map((part, pIdx) => {
          if (part.startsWith('**') && part.endsWith('**')) {
            return (
              <strong key={pIdx} className="font-semibold text-slate-900">
                {part.slice(2, -2)}
              </strong>
            );
          }
          if (part.startsWith('`') && part.endsWith('`')) {
            return (
              <code key={pIdx} className="font-mono text-xs px-1.5 py-0.5 rounded bg-slate-100 text-blue-700 font-semibold border border-slate-200">
                {part.slice(1, -1)}
              </code>
            );
          }
          return part;
        });

        if (isBullet) {
          return (
            <div key={lineIdx} className="flex items-start gap-2 pl-1">
              <span className="w-1.5 h-1.5 rounded-full bg-blue-600 mt-2 shrink-0" />
              <div className="flex-1">{renderedParts}</div>
            </div>
          );
        }

        return <p key={lineIdx}>{renderedParts}</p>;
      })}
    </div>
  );
}

export default function ChatbotWidget({ 
  isOpen: externalIsOpen, 
  onClose, 
  hideFloatingButton = false 
}) {
  const [internalIsOpen, setInternalIsOpen] = useState(false);
  const isControlled = externalIsOpen !== undefined;
  const isOpen = isControlled ? externalIsOpen : internalIsOpen;

  // Mode ukuran: compact (standar) vs expanded (studio/lapang)
  const [isExpanded, setIsExpanded] = useState(false);
  const [copiedId, setCopiedId] = useState(null);

  const [messages, setMessages] = useState([
    { 
      id: 'msg-welcome',
      role: 'bot', 
      text: 'Halo Kak! Selamat datang di NARA AC. Ada yang bisa saya bantu seputar info tarif, booking teknisi, cek status order, atau klaim garansi servis hari ini?' 
    }
  ]);
  const [input, setInput] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [quickReplies, setQuickReplies] = useState([]);
  const [conversationId, setConversationId] = useState(() => 'conv-' + Math.random().toString(36).slice(2, 10));
  const [activeSlots, setActiveSlots] = useState({});
  const endRef = useRef(null);
  const inputRef = useRef(null);

  const handleClose = () => {
    if (onClose) onClose();
    if (!isControlled) setInternalIsOpen(false);
  };

  const handleToggle = () => {
    if (isControlled) {
      if (isOpen && onClose) onClose();
    } else {
      setInternalIsOpen(prev => !prev);
    }
  };

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isLoading, isOpen, isExpanded]);

  useEffect(() => {
    if (isOpen) {
      setTimeout(() => inputRef.current?.focus(), 150);
    }
  }, [isOpen]);

  // Keyboard shortcut: ESC untuk minimize atau close
  useEffect(() => {
    const handleKeyDown = (e) => {
      if (e.key === 'Escape' && isOpen) {
        if (isExpanded) {
          setIsExpanded(false);
        } else {
          handleClose();
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, isExpanded]);

  const handleCopy = (text, id) => {
    navigator.clipboard?.writeText(text);
    setCopiedId(id);
    setTimeout(() => setCopiedId(null), 2000);
  };

  const handleResetSession = async () => {
    const newConvId = 'conv-' + Math.random().toString(36).slice(2, 10);
    setConversationId(newConvId);
    setActiveSlots({});
    setQuickReplies([]);
    setMessages([
      {
        id: 'msg-welcome-' + Date.now(),
        role: 'bot',
        text: 'Sesi percakapan baru telah dimulai. Silakan ajukan pertanyaan seputar servis AC, hitung estimasi biaya, atau cek status pesanan Anda!'
      }
    ]);
    try {
      await api.post('/ai/reset', { conversationId }).catch(() => {});
    } catch {}
  };

  const handleSend = async (e, textToSend = null) => {
    e?.preventDefault();
    
    const userText = (textToSend || input).trim();
    if (!userText || isLoading) return;

    const userMsgId = 'user-' + Date.now();
    setMessages(prev => [...prev, { id: userMsgId, role: 'user', text: userText }]);
    setInput('');
    setIsLoading(true);
    setQuickReplies([]);

    try {
      const res = await api.post('/ai/answer', { 
        text: userText, 
        conversationId 
      }, { timeout: 35000 });
      
      const data = res.data || res;
      const botText = data?.jawaban || data?.pesan || data?.reply || 'Maaf, saya tidak dapat memahami permintaan tersebut.';
      const actions = data?.aksi || [];
      const newQuickReplies = data?.quick_replies || [];
      const estimation = data?.estimation || null;
      const orderInfo = data?.order_info || null;
      const collectedSlots = data?.collected_slots || null;

      if (collectedSlots && typeof collectedSlots === 'object') {
        setActiveSlots(prev => ({ ...prev, ...collectedSlots }));
      }

      if (newQuickReplies && newQuickReplies.length > 0) {
        setQuickReplies(newQuickReplies);
      }

      let action = null;
      if (actions && actions.length > 0) {
        const rawAction = actions[0];
        action = {
          text: rawAction.text || rawAction.label || 'Buka Layanan',
          link: rawAction.link || rawAction.path || '/booking',
        };
        // Aksi booking: lengkapi URL dengan prefill slot yang sudah dijawab di chat
        // agar user tidak perlu mengisi ukuran AC / lokasi dua kali di form.
        if ((rawAction.type === 'open_booking' || action.link === '/booking') && (data?.prefill_data || collectedSlots)) {
          const pref = data?.prefill_data || {};
          action = {
            text: 'Isi Form Booking Sekarang',
            link: buildBookingUrl({
              LAYANAN: pref.layanan_raw || collectedSlots?.LAYANAN,
              PK: pref.kapasitas_pk ?? collectedSlots?.PK,
              LOKASI: pref.lokasi_raw || collectedSlots?.LOKASI,
              UNIT: pref.jumlah_unit || collectedSlots?.JUMLAH_UNIT,
            }),
          };
        } else if (rawAction.type === 'open_status' || action.link === '/status') {
          // Lacak pesanan: langsung ke halaman status kode terkait, bukan daftar umum
          const kode = data?.order_info?.order_id || collectedSlots?.ORDER_ID || '';
          if (kode) {
            action = {
              text: 'Lihat Detail Status Pengerjaan',
              link: `/status/${encodeURIComponent(String(kode).toUpperCase())}`,
            };
          }
        }
      } else if (data?.next_action === 'open_booking') {
        const pref = data?.prefill_data || {};
        action = {
          text: 'Isi Form Booking Sekarang',
          link: buildBookingUrl({
            LAYANAN: pref.layanan_raw || collectedSlots?.LAYANAN,
            PK: pref.kapasitas_pk ?? collectedSlots?.PK,
            LOKASI: pref.lokasi_raw || collectedSlots?.LOKASI,
            UNIT: pref.jumlah_unit || collectedSlots?.JUMLAH_UNIT,
          }),
        };
      } else if (data?.next_action === 'open_status') {
        const kode = data?.order_info?.order_id || collectedSlots?.ORDER_ID || '';
        action = kode
          ? { text: 'Lihat Detail Status Pengerjaan', link: `/status/${encodeURIComponent(String(kode).toUpperCase())}` }
          : { text: 'Cek Status Pengerjaan', link: '/status' };
      } else if (data?.next_action === 'open_complaint') {
        action = { text: 'Ajukan Klaim Garansi', link: '/claims' };
      }

      // Alur booking: walau slot belum lengkap, selalu sediakan tombol form yang ter-prefill
      // agar user tidak perlu mengisi dua kali (ukuran AC & lokasi sudah diketahui asisten).
      if (!action && data?.intent === 'booking') {
        action = {
          text: 'Lanjut Isi Form Booking',
          link: buildBookingUrl({ ...activeSlots, ...(collectedSlots || {}) }),
        };
      }

      const botMessage = { 
        id: 'bot-' + Date.now(),
        role: 'bot', 
        text: botText,
        action,
        estimation,
        orderInfo,
        intent: data?.intent,
      };
      
      setMessages(prev => [...prev, botMessage]);
    } catch (error) {
      console.error('Chatbot error:', error);
      const errorMsg = error.response?.data?.jawaban || 
                       error.response?.data?.pesan ||
                       error.response?.data?.message ||
                       'Layanan asisten AI sedang dalam pemeliharaan. Silakan coba kembali sesaat lagi atau hubungi CS kami.';
      setMessages(prev => [...prev, { id: 'err-' + Date.now(), role: 'bot', text: errorMsg }]);
    } finally {
      setIsLoading(false);
    }
  };

  const starterPrompts = [
    { label: '💰 Cek Tarif Cuci 1 PK', query: 'Berapa biaya cuci AC 1 PK di rumah?' },
    { label: '🛠️ Estimasi & Booking', query: 'Mau booking cuci biasa dan tambah freon R32' },
    { label: '🚚 Lacak Pesanan', query: 'Bagaimana cara mengecek status pengerjaan teknisi?' },
  ];

  const quickFeatures = [
    {
      icon: Tag,
      title: 'Katalog Tarif Resmi',
      desc: '75 item tarif transparan Split Standard & Inverter',
      query: 'Berapa daftar harga cuci biasa, cuci besar, dan isi freon?',
    },
    {
      icon: Wrench,
      title: 'Estimasi Biaya & Durasi',
      desc: 'Hitung otomatis durasi & biaya sesuai PK dan keluhan',
      query: 'Mau booking servis cuci AC di rumah',
    },
    {
      icon: Truck,
      title: 'Lacak Progres Teknisi',
      desc: 'Ketik nomor booking (contoh: NARA-2612160001)',
      query: 'Saya mau cek status teknisi untuk pesanan saya',
    },
    {
      icon: ShieldCheck,
      title: 'Klaim Garansi & Keluhan',
      desc: 'Jaminan servis garansi pengerjaan 30 hari resmi',
      query: 'AC saya masih kurang dingin setelah diservis, mau klaim garansi',
    },
  ];

  return (
    <>
      {/* Floating Action Button */}
      {!hideFloatingButton && (
        <button 
          onClick={handleToggle}
          className={cn(
            "fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] md:bottom-6 right-4 sm:right-6 w-14 h-14 rounded-full shadow-2xl flex items-center justify-center transition-all duration-300 z-40 cursor-pointer border border-white/20",
            isOpen 
              ? "bg-slate-900 text-white hover:bg-slate-800 scale-95 shadow-slate-900/30" 
              : "bg-gradient-to-tr from-blue-700 via-blue-600 to-sky-500 text-white hover:scale-105 hover:shadow-blue-500/40 shadow-blue-600/30"
          )}
          aria-label={isOpen ? "Tutup asisten chat" : "Buka asisten chat NARA AC"}
        >
          {isOpen ? <X className="w-6 h-6" /> : <MessageSquare className="w-6 h-6" />}
        </button>
      )}

      {/* Backdrop overlay saat mode expanded */}
      {isOpen && isExpanded && (
        <div 
          onClick={() => setIsExpanded(false)}
          className="fixed inset-0 bg-slate-950/45 backdrop-blur-[2px] z-50 transition-opacity animate-in fade-in duration-200"
          aria-hidden="true"
        />
      )}

      {/* Main Window Container */}
      {isOpen && (
        <div 
          role="dialog"
          aria-labelledby="chatbot-heading"
          className={cn(
            "bg-white flex flex-col z-50 overflow-hidden border border-slate-200/90 shadow-2xl transition-all duration-300",
            isExpanded 
              ? "fixed inset-3 sm:inset-6 md:inset-8 lg:inset-10 max-w-5xl h-[88vh] m-auto rounded-2xl md:rounded-3xl"
              : "fixed bottom-20 sm:bottom-24 right-4 sm:right-6 w-[calc(100vw-2rem)] sm:w-[420px] max-w-[430px] h-[36rem] max-h-[calc(100dvh-6.5rem)] rounded-2xl sm:rounded-3xl"
          )}
        >
          
          {/* Header Bar */}
          <div className="bg-gradient-to-r from-slate-900 via-blue-950 to-blue-900 text-white px-4 py-3 sm:px-5 sm:py-3.5 flex items-center justify-between shadow-sm z-10 shrink-0 border-b border-white/10">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl bg-blue-600/30 border border-blue-400/30 flex items-center justify-center shrink-0 text-sky-300">
                <Bot className="w-5 h-5 sm:w-6 sm:h-6" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h3 id="chatbot-heading" className="font-semibold text-sm sm:text-base leading-tight text-white truncate">
                    Asisten Cerdas NARA AC
                  </h3>
                </div>
                <p className="text-xs text-sky-200/90 flex items-center gap-1.5 mt-0.5">
                  <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse"></span>
                  Siap melayani reservasi & info tarif resmi
                </p>
              </div>
            </div>

            {/* Header Control Buttons */}
            <div className="flex items-center gap-1 text-slate-300">
              <button 
                onClick={handleResetSession}
                title="Mulai sesi percakapan baru"
                aria-label="Reset percakapan"
                className="p-1.5 sm:p-2 rounded-lg hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
              >
                <RotateCcw className="w-4 h-4" />
              </button>

              <button 
                onClick={() => setIsExpanded(prev => !prev)}
                title={isExpanded ? "Kecilkan jendela chat" : "Perbesar tampilan chat"}
                aria-label={isExpanded ? "Kecilkan jendela chat" : "Perbesar tampilan chat"}
                className="p-1.5 sm:p-2 rounded-lg hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
              >
                {isExpanded ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
              </button>

              <button 
                onClick={handleClose}
                title="Tutup chat"
                aria-label="Tutup jendela chat"
                className="p-1.5 sm:p-2 rounded-lg hover:bg-white/10 hover:text-white transition-colors cursor-pointer ml-0.5"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
          
          {/* Main Body (Split View when Expanded on md: screens) */}
          <div className="flex-1 flex min-h-0 bg-slate-50/60 overflow-hidden">
            
            {/* Left: Chat Conversation Stream */}
            <div className="flex-1 flex flex-col min-w-0 bg-slate-50/50">
              
              {/* Messages Container */}
              <div 
                className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4"
                aria-live="polite"
              >
                {messages.map((m) => {
                  const isBot = m.role === 'bot';
                  return (
                    <div 
                      key={m.id} 
                      className={cn("flex flex-col group", isBot ? "items-start" : "items-end")}
                    >
                      <div className={cn("flex items-end gap-2 max-w-[92%] sm:max-w-[85%]", isBot ? "flex-row" : "flex-row-reverse")}>
                        {isBot && (
                          <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0 mb-1 shadow-sm">
                            <Bot className="w-4 h-4" />
                          </div>
                        )}
                        
                        <div className={cn(
                          "relative p-3.5 sm:p-4 rounded-2xl shadow-sm transition-all",
                          isBot 
                            ? "bg-white border border-slate-200/80 text-slate-800 rounded-bl-sm" 
                            : "bg-blue-600 text-white rounded-br-sm shadow-blue-600/10"
                        )}>
                          {/* Bot Message Body */}
                          {isBot ? (
                            <FormattedMessage text={m.text} />
                          ) : (
                            <p className="text-[13.5px] sm:text-sm whitespace-pre-wrap leading-relaxed">{m.text}</p>
                          )}

                          {/* Interactive Estimation Card */}
                          {m.estimation && (
                            <div className="mt-3 p-3.5 rounded-2xl bg-gradient-to-br from-blue-50/90 to-sky-50/70 border border-blue-200/80 text-slate-800 space-y-2.5">
                              <div className="flex items-center justify-between gap-2 pb-2 border-b border-blue-200/60">
                                <span className="flex items-center gap-1.5 text-xs font-bold text-blue-950">
                                  <Sparkles className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                                  <span>Estimasi Biaya &amp; Waktu</span>
                                </span>
                                <span className="text-[10px] font-bold text-blue-700 bg-blue-100/80 px-2 py-0.5 rounded-full shrink-0">
                                  Otomatis
                                </span>
                              </div>
                              <div className="grid grid-cols-2 gap-2.5 text-xs">
                                <div className="bg-white p-2.5 rounded-xl border border-blue-100/90 shadow-2xs">
                                  <div className="text-[11px] text-slate-500 font-medium">Estimasi Biaya</div>
                                  <div className="text-sm font-black text-blue-700 mt-0.5 leading-snug">
                                    {m.estimation.estimasi_biaya_formatted}
                                  </div>
                                  <div className="text-[10px] text-slate-500 mt-1 leading-tight">
                                    Rentang: {m.estimation.estimasi_rentang_biaya}
                                  </div>
                                </div>
                                <div className="bg-white p-2.5 rounded-xl border border-blue-100/90 shadow-2xs">
                                  <div className="text-[11px] text-slate-500 font-medium">Estimasi Waktu</div>
                                  <div className="text-sm font-black text-slate-800 mt-0.5 flex items-center gap-1 leading-snug">
                                    <Clock className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                    <span>±{m.estimation.estimasi_durasi_menit} Menit</span>
                                  </div>
                                  <div className="text-[10px] text-slate-500 mt-1 leading-tight">
                                    Rentang: {m.estimation.rentang_durasi_menit}
                                  </div>
                                </div>
                              </div>
                              {m.estimation.assumed_defaults?.length > 0 && (() => {
                                const defaultLabels = {
                                  tipe_ac: 'Tipe AC Split Standard',
                                  usia_ac_tahun: 'Usia unit ±3 tahun',
                                  kapasitas_pk: 'Kapasitas 1 PK',
                                  jumlah_unit: '1 unit AC',
                                  tipe_pelanggan: 'Lokasi Rumah',
                                  tingkat_kerusakan: 'Kondisi standar',
                                };
                                const readableAssumptions = m.estimation.assumed_defaults
                                  .map((k) => defaultLabels[k] || k.replace(/_/g, ' '))
                                  .join(', ');
                                return (
                                  <p className="text-[11px] text-slate-600 flex items-start gap-1.5 leading-snug">
                                    <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-slate-400" />
                                    <span>Perkiraan standar: {readableAssumptions}.</span>
                                  </p>
                                );
                              })()}
                              <p className="text-[11px] text-amber-800 bg-amber-50/90 border border-amber-200/80 rounded-xl px-2.5 py-2 flex items-start gap-1.5 leading-snug">
                                <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600" />
                                <span>
                                  Nominal di atas adalah estimasi awal. Untuk kepastian biaya, silakan hubungi{' '}
                                  <a
                                    href={buildWhatsAppUrl('6281385293137', 'Halo Admin NARA AC, saya ingin konfirmasi estimasi biaya dari chatbot.')}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-bold underline underline-offset-2"
                                  >
                                    admin kami
                                  </a>.
                                </span>
                              </p>
                            </div>
                          )}

                          {/* Interactive Order Status Card */}
                          {m.orderInfo && m.orderInfo.found && (
                            <div className="mt-3 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-800">
                              <div className="flex items-center justify-between pb-2 mb-2 border-b border-slate-200">
                                <span className="font-semibold text-slate-900 flex items-center gap-1">
                                  <Truck className="w-3.5 h-3.5 text-blue-600" />
                                  Order #{m.orderInfo.order_id}
                                </span>
                                <span className={cn(
                                  "px-2 py-0.5 rounded-full font-bold text-[10px]",
                                  m.orderInfo.status_pekerjaan === 'Done' ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
                                )}>
                                  {m.orderInfo.status_pekerjaan}
                                </span>
                              </div>
                              <div className="space-y-1 text-slate-600">
                                <div><strong>Layanan:</strong> {m.orderInfo.jenis_layanan}</div>
                                <div><strong>Unit:</strong> {m.orderInfo.tipe_ac} ({m.orderInfo.kapasitas_pk} PK)</div>
                                <div><strong>Tanggal:</strong> {m.orderInfo.tanggal}</div>
                              </div>
                            </div>
                          )}

                          {/* Primary Action Button (Call-to-Action) */}
                          {m.action && m.action.text && (
                            <Link 
                              to={m.action.link || '/booking'} 
                              onClick={handleClose}
                              className="inline-flex items-center justify-center gap-1.5 mt-3 text-center bg-blue-600 hover:bg-blue-700 text-white font-semibold py-2 px-4 rounded-xl transition-all w-full shadow-sm text-xs sm:text-sm"
                            >
                              <span>{m.action.text}</span>
                              <ChevronRight className="w-4 h-4" />
                            </Link>
                          )}
                        </div>

                        {/* Copy Button for Bot Messages */}
                        {isBot && (
                          <button
                            onClick={() => handleCopy(m.text, m.id)}
                            className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1.5 rounded-md text-slate-400 hover:text-slate-600 hover:bg-slate-200/70 transition-all text-xs"
                            title="Salin isi pesan"
                            aria-label="Salin isi pesan"
                          >
                            {copiedId === m.id ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
                
                {/* Typing / Loading Indicator */}
                {isLoading && (
                  <div className="flex items-end gap-2">
                    <div className="w-7 h-7 rounded-lg bg-blue-600 text-white flex items-center justify-center shrink-0 mb-1 shadow-sm">
                      <Bot className="w-4 h-4" />
                    </div>
                    <div className="bg-white border border-slate-200 px-4 py-3 rounded-2xl rounded-bl-sm shadow-sm flex items-center gap-1.5">
                      <span className="text-xs text-slate-500 font-medium mr-1">Asisten sedang menganalisis</span>
                      <div className="w-1.5 h-1.5 bg-blue-600 rounded-full animate-bounce [animation-delay:-0.3s]"></div>
                      <div className="w-1.5 h-1.5 bg-blue-600 rounded-full animate-bounce [animation-delay:-0.15s]"></div>
                      <div className="w-1.5 h-1.5 bg-blue-600 rounded-full animate-bounce"></div>
                    </div>
                  </div>
                )}
                
                {/* Starter Prompts (Muncul saat chat masih di awal) */}
                {messages.length === 1 && !isLoading && (
                  <div className="pt-2">
                    <p className="text-xs font-semibold text-slate-500 mb-2 px-1">Topik Bantuan Cepat:</p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {starterPrompts.map((p, idx) => (
                        <button
                          key={idx}
                          onClick={() => handleSend(null, p.query)}
                          className="text-left px-3.5 py-2.5 bg-white hover:bg-blue-50/70 border border-slate-200 hover:border-blue-300 rounded-xl text-xs font-medium text-slate-700 transition-all shadow-sm flex items-center justify-between group"
                        >
                          <span>{p.label}</span>
                          <ChevronRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-blue-600 transition-colors" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Quick Reply Pills */}
                {quickReplies.length > 0 && !isLoading && (
                  <div className="flex flex-wrap gap-1.5 pt-2">
                    {quickReplies.map((reply, idx) => (
                      <button
                        key={idx}
                        onClick={() => handleSend(null, reply)}
                        className="px-3 py-1.5 bg-blue-50/80 hover:bg-blue-100/90 text-blue-700 rounded-full text-xs font-medium border border-blue-200 shadow-sm transition-all"
                      >
                        {reply}
                      </button>
                    ))}
                  </div>
                )}
                
                <div ref={endRef} />
              </div>

              {/* Chat Input Form */}
              <form onSubmit={handleSend} className="p-3 sm:p-4 border-t border-slate-200/80 bg-white">
                <div className="relative flex items-center">
                  <input
                    ref={inputRef}
                    id="chatbot-message-input"
                    name="chatbot_message"
                    type="text"
                    value={input}
                    onChange={(e) => setInput(e.target.value)}
                    placeholder="Tanya harga cuci, booking teknisi, atau ketik nomor order..."
                    aria-label="Ketik pesan untuk asisten"
                    className="flex-1 bg-slate-50 hover:bg-slate-100/60 focus:bg-white border border-slate-200 rounded-full pl-4 pr-12 py-3 text-xs sm:text-sm focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 transition-all text-slate-900 placeholder:text-slate-400"
                    disabled={isLoading}
                  />
                  <button
                    type="submit"
                    disabled={isLoading || !input.trim()}
                    aria-label="Kirim pesan"
                    className="absolute right-1.5 w-9 h-9 bg-blue-600 text-white rounded-full flex items-center justify-center disabled:opacity-40 disabled:bg-slate-300 hover:bg-blue-700 transition-all cursor-pointer shadow-sm"
                  >
                    <Send className="w-4 h-4 ml-0.5" />
                  </button>
                </div>
                <div className="flex items-center justify-between mt-2 px-2 text-[11px] text-slate-400">
                  <span>Tekan <kbd className="font-mono bg-slate-100 px-1 py-0.5 rounded border border-slate-200 text-slate-600">Enter</kbd> untuk mengirim</span>
                  <span className="hidden sm:inline">NARA AC Intelligent Service v3.0</span>
                </div>
              </form>
            </div>

            {/* Right: Studio Sidebar (Only visible in Expanded Mode on md: screens) */}
            {isExpanded && (
              <aside 
                aria-label="Panel informasi dan fitur cerdas"
                className="hidden md:flex flex-col w-72 lg:w-80 border-l border-slate-200 bg-white p-5 overflow-y-auto space-y-5"
              >
                <div>
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-3 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                    Kemampuan AI NARA AC
                  </h4>
                  <div className="space-y-2">
                    {quickFeatures.map((f, i) => {
                      const Icon = f.icon;
                      return (
                        <button
                          key={i}
                          onClick={() => handleSend(null, f.query)}
                          className="w-full text-left p-3 rounded-xl border border-slate-200/80 hover:border-blue-300 bg-slate-50/50 hover:bg-blue-50/50 transition-all group cursor-pointer"
                        >
                          <div className="flex items-center gap-2 font-semibold text-xs text-slate-800 group-hover:text-blue-700">
                            <Icon className="w-4 h-4 text-blue-600 shrink-0" />
                            <span>{f.title}</span>
                          </div>
                          <p className="text-[11px] text-slate-500 mt-1 leading-normal">
                            {f.desc}
                          </p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Live Context Session Slots */}
                <div className="pt-4 border-t border-slate-200">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2 flex items-center justify-between">
                    <span>Detail Sesi Aktif</span>
                    <span className="text-[10px] font-normal text-slate-400 lowercase font-mono">
                      {conversationId.slice(0, 10)}
                    </span>
                  </h4>

                  {Object.keys(activeSlots).length > 0 ? (
                    <div className="bg-slate-50 p-3 rounded-xl border border-slate-200/80 space-y-1.5 text-xs">
                      {activeSlots.LAYANAN && (
                        <div className="flex items-start justify-between">
                          <span className="text-slate-500">Layanan:</span>
                          <span className="font-semibold text-slate-800 text-right">
                            {Array.isArray(activeSlots.LAYANAN) ? activeSlots.LAYANAN.join(', ') : activeSlots.LAYANAN}
                          </span>
                        </div>
                      )}
                      {activeSlots.PK && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">Kapasitas:</span>
                          <span className="font-semibold text-blue-700 font-mono">{activeSlots.PK} PK</span>
                        </div>
                      )}
                      {activeSlots.LOKASI && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">Lokasi:</span>
                          <span className="font-semibold text-slate-800 capitalize">{activeSlots.LOKASI}</span>
                        </div>
                      )}
                      {activeSlots.ORDER_ID && (
                        <div className="flex items-center justify-between">
                          <span className="text-slate-500">Nomor Order:</span>
                          <span className="font-mono font-bold text-slate-800 bg-slate-200/80 px-1.5 py-0.5 rounded text-[11px]">
                            {activeSlots.ORDER_ID}
                          </span>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="bg-slate-50/70 p-3 rounded-xl border border-dashed border-slate-200 text-center">
                      <p className="text-[11px] text-slate-500 leading-normal">
                        Sebutkan tipe AC, kapasitas PK, atau keluhan Anda. Asisten akan otomatis mengisi parameter estimasi!
                      </p>
                    </div>
                  )}
                </div>

                {/* Hubungi Hotline Admin Manusia */}
                <div className="pt-2">
                  <div className="p-3 rounded-xl bg-amber-50/70 border border-amber-200/80 text-[11px] text-amber-900 leading-normal">
                    <strong>Butuh bantuan teknis darurat?</strong>
                    <p className="text-amber-700 mt-0.5">Teknisi kami siap melayani kunjungan darurat di area Jabodetabek.</p>
                  </div>
                </div>
              </aside>
            )}

          </div>
        </div>
      )}
    </>
  );
}
