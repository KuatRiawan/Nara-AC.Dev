import { useState, useEffect, useMemo, useRef, useContext, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import api from '../api';
import { AuthContext } from '../AuthContext';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import CompanyLogo from '../components/CompanyLogo';
import AddressSelector from '../components/booking/AddressSelector';
import OfficialInvoicePaper from '../components/OfficialInvoicePaper';
import ScrollToTopButton from '../components/ui/ScrollToTopButton';
import PageHeader from '../components/layout/PageHeader';
import Footer from '../components/layout/Footer';
import { cn } from '../lib/utils';
import { hargaCuci, hargaInstalasi, hargaDiagnosa } from '../data/pricelist';
import { useBusinessProfile, buildWhatsAppUrl, COPYRIGHT_TEXT } from '../hooks/useBusinessProfile';
import { useContextualBack } from '../hooks/useContextualBack';
import { useFocusTrap } from '../hooks/useFocusTrap';
import {
  Clock,
  ArrowLeft,
  ArrowRight,
  Wrench,
  ShieldCheck,
  CheckCircle2,
  Loader2,
  Calculator,
  User,
  Phone,
  Check,
  Copy,
  Wind,
  FileText,
  MessageSquare,
  AlertCircle,
  Percent,
  CalendarOff,
  Sun,
  Sunset,
  Printer,
  X,
  History,
  Plus,
  Trash2,
  Layers,
  Ticket,
  Send,
  RefreshCw,
  CreditCard,
  QrCode,
  Banknote,
  Search,
  Filter,
  Tag,
  Home,
  Building2,
  Building,
  ChevronDown,
  ChevronUp,
  HelpCircle,
  Info,
  Zap,
} from 'lucide-react';

export default function BookingPage() {
  const { whatsappNumber } = useBusinessProfile();
  const { user } = useContext(AuthContext);
  const { goBack, fallbackLabel } = useContextualBack('/');

  const [services, setServices] = useState([]);
  const [customerUnits, setCustomerUnits] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [propertyType, setPropertyType] = useState('rumah'); // 'rumah' | 'kantor' | 'apartemen'
  const [acCapacity, setAcCapacity] = useState('0.5-1'); // '0.5-1' | '1.5-2'
  const [mainCategory, setMainCategory] = useState('cuci'); // 'cuci' | 'pasang_bongkar' | 'diagnosa'
  const [selectedTier, setSelectedTier] = useState('biasa');
  const [showAddons, setShowAddons] = useState(false);
  const [isManualSearch, setIsManualSearch] = useState(false);
  const [manualSearchQuery, setManualSearchQuery] = useState('');

  const [step, setStep] = useState(1);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef(false);
  const idempotencyKeyRef = useRef(null);
  const [isInvoiceModalOpen, setIsInvoiceModalOpen] = useState(false);
  const [successData, setSuccessData] = useState(null);
  const [copiedTicket, setCopiedTicket] = useState(false);
  const [waInvoiceState, setWaInvoiceState] = useState({ status: 'idle', message: '' });
  const invoiceModalRef = useRef(null);

  useFocusTrap(invoiceModalRef, isInvoiceModalOpen, () => setIsInvoiceModalOpen(false));

  const [availability, setAvailability] = useState(null);
  const [loadingAvailability, setLoadingAvailability] = useState(false);
  const [availabilityError, setAvailabilityError] = useState('');
  const [availabilityRetry, setAvailabilityRetry] = useState(0);

  const [form, setForm] = useState({
    layanan_id: '',
    ac_unit_id: '',
    nama: '',
    kontak: '',
    alamat: '',
    keluhan: '',
    tanggal: '',
    jam: '',
    jumlah_unit: 1,
    extra_items: [],
    metode_pembayaran: 'transfer',
  });

  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [showRestoreDraft, setShowRestoreDraft] = useState(false);
  const [userHasInteracted, setUserHasInteracted] = useState(false);
  const [aiCostEstimate, setAiCostEstimate] = useState(null);
  const [loadingAiCost, setLoadingAiCost] = useState(false);
  const [aiCostError, setAiCostError] = useState('');

  const normalizeComplaintCategory = useCallback((rawText) => {
    const text = String(rawText || '').trim().toLowerCase();
    if (!text) return 'Cuci Rutin / Berdebu';
    if (/(mati|error|tidak nyala|gak nyala|kedip|trip|jeglek|listrik|modul|kompresor)/.test(text)) {
      return 'AC Mati Total / Error';
    }
    if (/(berisik|bunyi|getar|bau|apek|asam)/.test(text)) {
      return 'Suara Berisik / Bau';
    }
    if (/(kurang dingin|tidak dingin|gak dingin|panas|freon|angin)/.test(text)) {
      return 'AC Kurang Dingin';
    }
    if (/(bocor|netes|menetes|air|rembes|talang)/.test(text)) {
      return 'Bocor Air / Menetes';
    }
    return 'Cuci Rutin / Berdebu';
  }, []);

  const fetchAiCostEstimate = useCallback(async (customKeluhan) => {
    const rawKeluhan = typeof customKeluhan === 'string' ? customKeluhan : form.keluhan;
    const normalizedKeluhan = normalizeComplaintCategory(rawKeluhan);
    const mappedCustomerType = propertyType === 'kantor' ? 'Bisnis/Kantor' : 'Rumah Tangga';
    const mappedPk = acCapacity === '1.5-2' ? 2.0 : 1.0;

    try {
      setLoadingAiCost(true);
      setAiCostError('');
      const res = await api.post('/predict-cost', {
        tipe_customer: mappedCustomerType,
        tipe_ac: 'Split Standard',
        kapasitas_pk: mappedPk,
        usia_ac_tahun: 3,
        keluhan_utama: normalizedKeluhan,
      });
      const data = res?.data?.data || res?.data;
      if (data && data.estimated_cost) {
        setAiCostEstimate({
          ...data,
          kategori_terdeteksi: normalizedKeluhan,
        });
      }
    } catch {
      setAiCostError('Estimasi AI sedang tidak tersedia. Tarif katalog di Ringkasan tetap dapat digunakan.');
    } finally {
      setLoadingAiCost(false);
    }
  }, [form.keluhan, propertyType, acCapacity, normalizeComplaintCategory]);

  const [operatingSettings, setOperatingSettings] = useState({
    open: '08:00',
    close: '19:00',
    days: [0, 1, 2, 3, 4, 5, 6],
  });

  const fetchOperatingSettings = useCallback(async () => {
    try {
      const res = await api.get('/settings/operating-hours');
      const data = res?.data || res;
      if (data && Array.isArray(data.days)) {
        setOperatingSettings(data);
      }
    } catch (_) {}
  }, []);

  useEffect(() => {
    fetchOperatingSettings();
    const handleOpsUpdate = () => fetchOperatingSettings();
    window.addEventListener('nara-ops-updated', handleOpsUpdate);
    const handleStorage = (e) => {
      if (e.key === 'nara_ops_updated') fetchOperatingSettings();
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('nara-ops-updated', handleOpsUpdate);
      window.removeEventListener('storage', handleStorage);
    };
  }, [fetchOperatingSettings]);

  const isDayClosed = useCallback((dateStr) => {
    if (!dateStr) return false;
    const [y, m, d] = dateStr.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    const dow = dt.getDay(); // 0 = Minggu, 1 = Senin, dst
    const activeDays = operatingSettings.days || [1, 2, 3, 4, 5, 6];
    return !activeDays.includes(dow);
  }, [operatingSettings.days]);

  // Alias kompatibilitas
  const isSunday = isDayClosed;

  const operatingDaysText = useMemo(() => {
    const dayNames = { 0: 'Minggu', 1: 'Senin', 2: 'Selasa', 3: 'Rabu', 4: 'Kamis', 5: 'Jumat', 6: 'Sabtu' };
    const days = operatingSettings.days || [1, 2, 3, 4, 5, 6];
    if (days.length === 7) return 'Setiap Hari (Senin – Minggu)';
    if (days.length === 6 && !days.includes(0)) return 'Senin – Sabtu (Minggu Libur)';
    return days.map((d) => dayNames[d]).join(', ');
  }, [operatingSettings.days]);

  const getLocalDateStr = (daysAhead = 0) => {
    const d = new Date();
    if (daysAhead) d.setDate(d.getDate() + daysAhead);
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  };

  const formatIndoDate = (dateStr) => {
    if (!dateStr) return '';
    try {
      const [y, m, d] = dateStr.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      return dt.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'short', year: 'numeric' });
    } catch {
      return dateStr;
    }
  };

  const getQuickDateBadge = (daysAhead) => {
    const dStr = getLocalDateStr(daysAhead);
    if (isDayClosed(dStr)) {
      const [y, m, d] = dStr.split('-').map(Number);
      const dt = new Date(y, m - 1, d);
      const dayName = dt.toLocaleDateString('id-ID', { weekday: 'long' });
      return { label: `Libur (${dayName})`, status: 'closed' };
    }
    if (daysAhead === 0) {
      const now = new Date();
      const currentHour = now.getHours();
      const closeHour = parseInt(operatingSettings.close?.split(':')[0] || '19', 10);
      if (currentHour >= closeHour - 1) {
        return { label: 'Slot Habis Hari Ini', status: 'closed' };
      }
      return { label: 'Slot Tersedia', status: 'available' };
    }
    if (daysAhead === 1) {
      return { label: 'Rekomendasi', status: 'recommended' };
    }
    return { label: 'Slot Lengkap', status: 'available' };
  };

  useEffect(() => {
    try {
      const savedDraft = sessionStorage.getItem('bookingFormDraft');
      if (savedDraft && !userHasInteracted) {
        const draft = JSON.parse(savedDraft);
        const ONE_DAY = 24 * 60 * 60 * 1000;
        if (Date.now() - (draft.timestamp || 0) < ONE_DAY) {
          setShowRestoreDraft(true);
        } else {
          sessionStorage.removeItem('bookingFormDraft');
        }
      }
    } catch (_) {}

    const handleBeforeUnload = (e) => {
      if (hasUnsavedChanges) {
        e.preventDefault();
        e.returnValue = 'Anda memiliki data booking yang belum disimpan.';
        return e.returnValue;
      }
    };

    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [hasUnsavedChanges, userHasInteracted]);

  useEffect(() => {
    if (user && user.role === 'customer') {
      setForm((prev) => ({
        ...prev,
        nama: prev.nama || user.nama || '',
        kontak: prev.kontak || user.kontak || '',
      }));
      api.get('/customer/ac-units')
        .then((res) => {
          const list = Array.isArray(res?.data) ? res.data : (Array.isArray(res) ? res : []);
          setCustomerUnits(list);
        })
        .catch(() => {});
      api.get('/customer/profile')
        .then((res) => {
          const cust = res?.data?.customer || res?.customer;
          if (cust) {
            setForm((prev) => ({
              ...prev,
              nama: prev.nama || cust.nama || user.nama || '',
              kontak: prev.kontak || cust.kontak || user.kontak || '',
              alamat: prev.alamat || cust.alamat || '',
            }));
          }
        })
        .catch(() => {});
    }
  }, [user]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const preselectedLayanan = params.get('layanan');
    const preselectedPaket = params.get('paket') || params.get('service') || params.get('tier');
    const preselectedKategori = params.get('kategori') || params.get('cat');
    const preselectedUnits = parseInt(params.get('units') || params.get('jumlah') || '1', 10);
    const preselectedAcUnitId = params.get('ac_unit_id');

    // Prefill dari chatbot: ukuran AC (kapasitas/pk) & tempat (lokasi/property)
    const preselectedKapasitas = (params.get('kapasitas') || params.get('pk') || '').trim();
    if (preselectedKapasitas === '0.5-1' || preselectedKapasitas === '1.5-2') {
      setAcCapacity(preselectedKapasitas);
    } else if (/^[12](\.[05])?$/.test(preselectedKapasitas)) {
      setAcCapacity(parseFloat(preselectedKapasitas) > 1 ? '1.5-2' : '0.5-1');
    }
    const preselectedLokasi = (params.get('lokasi') || params.get('property') || '').trim().toLowerCase();
    if (preselectedLokasi.includes('apart') || preselectedLokasi.includes('kos')) {
      setPropertyType('apartemen');
    } else if (preselectedLokasi.includes('kantor') || preselectedLokasi.includes('perusahaan') || preselectedLokasi.includes('bisnis')) {
      setPropertyType('kantor');
    } else if (preselectedLokasi.includes('rumah')) {
      setPropertyType('rumah');
    }

    if (preselectedKategori && ['cuci', 'pasang_bongkar', 'diagnosa'].includes(preselectedKategori)) {
      setMainCategory(preselectedKategori);
    }

    const defaultDate = isSunday(getLocalDateStr(1)) ? getLocalDateStr(2) : getLocalDateStr(1);

    api.get('/services')
      .then((res) => {
        const sList = Array.isArray(res) ? res : (Array.isArray(res?.data) ? res.data : (res?.data?.data || []));
        setServices(sList);

        let matchedService = null;
        if (preselectedPaket) {
          const p = preselectedPaket.toLowerCase();
          if (p.includes('core_freon') || p.includes('freon_core') || p === 'overhaul') {
            matchedService = sList.find((s) => s.kode === 'SRV-CUCI-FREON' || (s.nama_layanan.toLowerCase().includes('freon') && s.nama_layanan.toLowerCase().includes('core')));
            setMainCategory('cuci');
            setSelectedTier('overhaul');
          } else if (p.includes('semioh') || p === 'core') {
            matchedService = sList.find((s) => s.kode === 'SRV-CUCI-CORE' || s.nama_layanan.toLowerCase().includes('semi'));
            setMainCategory('cuci');
            setSelectedTier('semioh');
          } else if (p.includes('foam')) {
            matchedService = sList.find((s) => s.kode === 'SRV-CUCI-051-RMH-FOAM' || s.nama_layanan.toLowerCase().includes('foam'));
            setMainCategory('cuci');
            setSelectedTier('foam');
          } else if (p.includes('standard') || p.includes('standar') || p === 'biasa') {
            matchedService = sList.find((s) => s.kode === 'SRV-CUCI-01' || s.nama_layanan.toLowerCase().includes('standard'));
            setMainCategory('cuci');
            setSelectedTier('biasa');
          } else if (p.includes('pasang')) {
            matchedService = sList.find((s) => s.kode === 'SRV-INST-051-RMH-PASANG' || s.nama_layanan.toLowerCase().includes('pasang'));
            setMainCategory('pasang_bongkar');
            setSelectedTier('pasang');
          } else if (p.includes('bongkar')) {
            matchedService = sList.find((s) => s.kode === 'SRV-BONGKAR-01' || s.nama_layanan.toLowerCase().includes('bongkar'));
            setMainCategory('pasang_bongkar');
            setSelectedTier('bongkar');
          } else if (p.includes('berat')) {
            matchedService = sList.find((s) => s.kode === 'SRV-LAIN-CEK-BERAT');
            setMainCategory('diagnosa');
            setSelectedTier('diagnosa_berat');
          } else if (p.includes('diagnosa') || p.includes('cek')) {
            matchedService = sList.find((s) => s.kode === 'SRV-LAIN-CEK-RINGAN');
            setMainCategory('diagnosa');
            setSelectedTier('diagnosa_ringan');
          }
        }

        if (!matchedService && preselectedLayanan) {
          matchedService = sList.find((s) => String(s.id) === String(preselectedLayanan) || s.kode === preselectedLayanan);
          if (matchedService) {
            if (matchedService.kategori === 'instalasi' || matchedService.kode?.includes('INST') || matchedService.kode?.includes('BONGKAR')) {
              setMainCategory('pasang_bongkar');
              setSelectedTier(matchedService.kode?.includes('BONGKAR') ? 'bongkar' : 'pasang');
            } else if (matchedService.kategori === 'lainnya' || matchedService.kode?.includes('CEK')) {
              setMainCategory('diagnosa');
              setSelectedTier(matchedService.kode?.includes('BERAT') ? 'diagnosa_berat' : 'diagnosa_ringan');
            } else {
              setMainCategory('cuci');
              if (matchedService.kode?.includes('FREON') || (matchedService.kode?.includes('OH') && !matchedService.kode?.includes('SEMIOH'))) {
                setSelectedTier('overhaul');
              } else if (matchedService.kode?.includes('CORE') || matchedService.kode?.includes('SEMIOH')) {
                setSelectedTier('semioh');
              } else if (matchedService.kode?.includes('FOAM')) {
                setSelectedTier('foam');
              } else {
                setSelectedTier('biasa');
              }
            }
          }
        }

        const defaultService = matchedService || sList.find((s) => s.kode === 'SRV-CUCI-01') || sList[0];

        setForm((prev) => ({
          ...prev,
          layanan_id: defaultService ? String(defaultService.id) : '',
          ac_unit_id: preselectedAcUnitId ? String(preselectedAcUnitId) : prev.ac_unit_id,
          jumlah_unit: preselectedUnits > 0 ? preselectedUnits : 1,
          tanggal: prev.tanggal || defaultDate,
          jam: prev.jam || '',
          keluhan: prev.keluhan,
        }));
      })
      .catch(() => setError('Gagal memuat layanan. Pastikan koneksi internet stabil.'))
      .finally(() => setLoading(false));
  }, []);

  // Dapatkan 4 paket Cuci / 2 paket Pasang-Bongkar / 2 Diagnosa sesuai Tempat & PK
  const resolvedMainServices = useMemo(() => {
    if (!services || services.length === 0) return [];

    const mapCuci = {
      rumah: {
        '0.5-1': { biasa: 'SRV-CUCI-01', foam: 'SRV-CUCI-051-RMH-FOAM', semioh: 'SRV-CUCI-CORE', overhaul: 'SRV-CUCI-FREON' },
        '1.5-2': { biasa: 'SRV-CUCI-152-RMH-BIASA', foam: 'SRV-CUCI-152-RMH-FOAM', semioh: 'SRV-CUCI-152-RMH-SEMIOH', overhaul: 'SRV-CUCI-152-RMH-OH' },
      },
      kantor: {
        '0.5-1': { biasa: 'SRV-CUCI-051-KTR-BIASA', foam: 'SRV-CUCI-051-KTR-FOAM', semioh: 'SRV-CUCI-051-KTR-SEMIOH', overhaul: 'SRV-CUCI-051-KTR-OH' },
        '1.5-2': { biasa: 'SRV-CUCI-152-KTR-BIASA', foam: 'SRV-CUCI-152-KTR-FOAM', semioh: 'SRV-CUCI-152-KTR-SEMIOH', overhaul: 'SRV-CUCI-152-KTR-OH' },
      },
      apartemen: {
        '0.5-1': { biasa: 'SRV-CUCI-051-APT-BIASA', foam: 'SRV-CUCI-051-APT-FOAM', semioh: 'SRV-CUCI-051-APT-SEMIOH', overhaul: 'SRV-CUCI-051-APT-OH' },
        '1.5-2': { biasa: 'SRV-CUCI-152-APT-BIASA', foam: 'SRV-CUCI-152-APT-FOAM', semioh: 'SRV-CUCI-152-APT-SEMIOH', overhaul: 'SRV-CUCI-152-APT-OH' },
      },
    };

    const mapInstalasi = {
      rumah: {
        '0.5-1': { pasang: 'SRV-INST-051-RMH-PASANG', bongkar: 'SRV-BONGKAR-01' },
        '1.5-2': { pasang: 'SRV-INST-152-RMH-PASANG', bongkar: 'SRV-INST-152-RMH-BONGKAR' },
      },
      kantor: {
        '0.5-1': { pasang: 'SRV-INST-051-KTR-PASANG', bongkar: 'SRV-INST-051-KTR-BONGKAR' },
        '1.5-2': { pasang: 'SRV-INST-152-KTR-PASANG', bongkar: 'SRV-INST-152-KTR-BONGKAR' },
      },
      apartemen: {
        '0.5-1': { pasang: 'SRV-INST-051-APT-PASANG', bongkar: 'SRV-INST-051-APT-BONGKAR' },
        '1.5-2': { pasang: 'SRV-INST-152-APT-PASANG', bongkar: 'SRV-INST-152-APT-BONGKAR' },
      },
    };

    if (mainCategory === 'cuci') {
      const p = mapCuci[propertyType] || mapCuci.rumah;
      const codes = p[acCapacity] || p['0.5-1'];
      const tierConfig = [
        { key: 'biasa', label: 'Cuci AC Standard', badge: 'Perawatan Rutin 2–3 Bulan', desc: 'Pembersihan filter, cover indoor, kisi evaporator, kondensor outdoor, serta cek tekanan freon.' },
        { key: 'foam', label: 'Cuci Foam / Sabun', badge: 'Kerak & Jamur Bandel', desc: 'Chemical foaming agent khusus untuk merontokkan kerak minyak, jamur & lendir evaporator.' },
        { key: 'semioh', label: 'Cuci Semi Overhaul', badge: 'Paling Diminati · Tuntas Bocor Air', isPopular: true, desc: 'Pelepasan talang air drainase & rotor fan blower indoor untuk mengatasi bau apek & tetesan air.' },
        { key: 'overhaul', label: 'Cuci Overhaul Total', badge: 'Deep Clean Komprehensif', desc: 'Bongkar total unit indoor untuk chemical soak evaporator. Performa dingin maksimal seperti AC baru.' },
      ];
      return tierConfig.map((t) => {
        const targetKode = codes[t.key];
        const svc = services.find((s) => s.kode === targetKode) || services.find((s) => s.nama_layanan?.toLowerCase().includes(t.key));
        if (!svc) return null;
        return {
          ...svc,
          // Sumber harga = pricelist resmi (identik dengan chatbot RAG), bukan service_catalog DB
          harga: hargaCuci(acCapacity, propertyType, t.key) ?? svc.harga,
          tierKey: t.key,
          customLabel: t.label,
          badge: t.badge,
          isPopular: t.isPopular,
          cleanDesc: t.desc,
        };
      }).filter(Boolean);
    }

    if (mainCategory === 'pasang_bongkar') {
      const p = mapInstalasi[propertyType] || mapInstalasi.rumah;
      const codes = p[acCapacity] || p['0.5-1'];
      const tierConfig = [
        { key: 'pasang', label: 'Pasang Unit AC', badge: 'Vakum Standar Pabrik', desc: 'Pemasangan unit indoor & outdoor waterpass rapi, proses vakum pipa standar pabrikan & uji performa dingin.' },
        { key: 'bongkar', label: 'Bongkar Unit AC', badge: 'Pump Down Aman', desc: 'Pelepasan unit dengan pump-down penguncian freon aman di kompresor tanpa risiko terbuang.' },
      ];
      return tierConfig.map((t) => {
        const targetKode = codes[t.key];
        const svc = services.find((s) => s.kode === targetKode) || services.find((s) => s.kategori === 'instalasi');
        if (!svc) return null;
        return {
          ...svc,
          // Sumber harga = pricelist resmi (identik dengan chatbot RAG), bukan service_catalog DB
          harga: hargaInstalasi(acCapacity, propertyType, t.key) ?? svc.harga,
          tierKey: t.key,
          customLabel: t.label,
          badge: t.badge,
          cleanDesc: t.desc,
        };
      }).filter(Boolean);
    }

    if (mainCategory === 'diagnosa') {
      const diagnosaServices = [
        { kode: 'SRV-LAIN-CEK-RINGAN', key: 'diagnosa_ringan', label: 'Pengecekan AC Ringan', badge: 'Diagnosa Awal & Cek Ampere', desc: 'Pengecekan fungsi remote, arus listrik (Ampere), hembusan dingin, dan diagnosa awal kendala AC.' },
        { kode: 'SRV-LAIN-CEK-BERAT', key: 'diagnosa_berat', label: 'Pengecekan Kerusakan Berat', badge: 'Diagnosa Komponen Kelistrikan', desc: 'Analisa mendalam kompresor mati, korsleting modul PCB inverter, atau kebocoran freon tersembunyi.' },
      ];
      return diagnosaServices.map((d) => {
        const svc = services.find((s) => s.kode === d.kode) || services.find((s) => s.kode === 'SRV-LAIN-CEK-RINGAN');
        if (!svc) return null;
        return {
          ...svc,
          // Sumber harga = pricelist resmi (identik dengan chatbot RAG), bukan service_catalog DB
          harga: hargaDiagnosa(d.key === 'diagnosa_berat' ? 'berat' : 'ringan') ?? svc.harga,
          tierKey: d.key,
          customLabel: d.label,
          badge: d.badge,
          cleanDesc: d.desc,
        };
      }).filter(Boolean);
    }

    return [];
  }, [services, propertyType, acCapacity, mainCategory]);

  // Harga layanan terpilih = entri tier yang sudah di-override pricelist resmi
  // (identik dengan chatbot RAG), fallback ke service_catalog bila tidak terpetakan.
  const selectedService = useMemo(() => {
    const svc = services.find((s) => String(s.id) === String(form.layanan_id)) || null;
    if (!svc) return null;
    const mapped = resolvedMainServices.find((s) => String(s.id) === String(svc.id));
    return mapped || svc;
  }, [services, form.layanan_id, resolvedMainServices]);

  // Daftar Add-On Lapangan Terstruktur (Freon, Kapasitor, Flushing, dll)
  const resolvedAddons = useMemo(() => {
    if (!services || services.length === 0) return [];

    const freonCodes = acCapacity === '1.5-2' ? [
      { kode: 'SRV-FREON-152-R32-10PSI', label: 'Tambah Freon R32', unitLabel: 'per 10 PSI' },
      { kode: 'SRV-FREON-152-R32-150PSI', label: 'Isi Ulang Penuh Freon R32', unitLabel: '150 PSI' },
      { kode: 'SRV-FREON-152-R410-10PSI', label: 'Tambah Freon R410A', unitLabel: 'per 10 PSI' },
      { kode: 'SRV-FREON-152-R410-150PSI', label: 'Isi Ulang Penuh Freon R410A', unitLabel: '150 PSI' },
      { kode: 'SRV-FREON-152-R22-10PSI', label: 'Tambah Freon R22', unitLabel: 'per 10 PSI' },
      { kode: 'SRV-FREON-152-R22-150PSI', label: 'Isi Ulang Penuh Freon R22', unitLabel: '150 PSI' },
    ] : [
      { kode: 'SRV-FREON-051-R32-10PSI', label: 'Tambah Freon R32', unitLabel: 'per 10 PSI' },
      { kode: 'SRV-FREON-01', label: 'Isi Ulang Penuh Freon R32', unitLabel: '150 PSI' },
      { kode: 'SRV-FREON-051-R410-10PSI', label: 'Tambah Freon R410A', unitLabel: 'per 10 PSI' },
      { kode: 'SRV-FREON-051-R410-150PSI', label: 'Isi Ulang Penuh Freon R410A', unitLabel: '150 PSI' },
      { kode: 'SRV-FREON-051-R22-10PSI', label: 'Tambah Freon R22', unitLabel: 'per 10 PSI' },
      { kode: 'SRV-FREON-051-R22-150PSI', label: 'Isi Ulang Penuh Freon R22', unitLabel: '150 PSI' },
    ];

    const repairCodes = [
      { kode: 'SRV-PERB-KAPASITOR', label: 'Ganti Kapasitor Baru', unitLabel: 'per unit' },
      { kode: 'SRV-PERB-CEK-BOCOR-RINGAN', label: 'Cek Kebocoran Freon Ringan', unitLabel: 'nepel & flare' },
      { kode: 'SRV-PERB-CEK-BOCOR-BERAT', label: 'Cek Kebocoran Freon Berat', unitLabel: 'pipa tanam / evap' },
      { kode: 'SRV-CUCI-FLUSHING-INDOOR', label: 'Flushing Pipa Indoor', unitLabel: 'pembersih oli' },
      { kode: 'SRV-CUCI-FLUSHING-TOTAL', label: 'Flushing Sirkulasi Total', unitLabel: 'indoor & outdoor' },
      { kode: 'SRV-PERB-LAS-TITIK', label: 'Las Tembaga per Titik', unitLabel: 'per titik las' },
      { kode: 'SRV-PERB-GANTI-UBEN', label: 'Ganti Uben Evaporator', unitLabel: 'per lekukan' },
      { kode: 'SRV-INST-BOBOK-1M', label: 'Bobok Tembok Pipa', unitLabel: 'per 1 meter' },
      { kode: 'SRV-INST-PLAFON-1M', label: 'Jalur Pipa Plafon', unitLabel: 'per 1 meter' },
      { kode: 'SRV-LAIN-ANGKUT-5KM', label: 'Jasa Bawa Unit Workshop', unitLabel: 'radius 5 KM' },
    ];

    const list = [];
    [...freonCodes, ...repairCodes].forEach((item) => {
      const s = services.find((sv) => sv.kode === item.kode);
      if (s) {
        list.push({ ...s, addonLabel: item.label, addonUnit: item.unitLabel });
      }
    });
    return list;
  }, [services, acCapacity]);

  // Sinkronisasi form.layanan_id otomatis saat tab/tempat/PK berubah
  useEffect(() => {
    if (isManualSearch) return;
    if (resolvedMainServices.length > 0) {
      const existing = resolvedMainServices.find((s) => String(s.id) === String(form.layanan_id));
      if (existing) {
        if (existing.tierKey && existing.tierKey !== selectedTier) {
          setSelectedTier(existing.tierKey);
        }
        return;
      }
      const matched = resolvedMainServices.find((s) => s.tierKey === selectedTier) || resolvedMainServices[0];
      if (matched && String(form.layanan_id) !== String(matched.id)) {
        setForm((f) => ({ ...f, layanan_id: String(matched.id) }));
      }
    }
  }, [resolvedMainServices, selectedTier, isManualSearch, form.layanan_id]);

  // Mode manual search untuk pengguna yang ingin mencari dari seluruh 75 katalog
  const manualFilteredServices = useMemo(() => {
    if (!manualSearchQuery.trim()) return services;
    const q = manualSearchQuery.toLowerCase().trim();
    return services.filter((s) => {
      const name = (s.nama_layanan || '').toLowerCase();
      const code = (s.kode || '').toLowerCase();
      const desc = (s.deskripsi || '').toLowerCase();
      return name.includes(q) || code.includes(q) || desc.includes(q) || String(s.harga).includes(q);
    });
  }, [services, manualSearchQuery]);

  const calculation = useMemo(() => {
    if (!selectedService) {
      return { basePrice: 0, subtotal: 0, discount: 0, total: 0, estDuration: 60, warranty: '14 Hari', totalUnits: 1, items: [] };
    }
    const primaryPrice = Number(selectedService.harga) || 0;
    const primaryUnits = Number(form.jumlah_unit) || 1;
    let subtotal = primaryPrice * primaryUnits;
    let units = primaryUnits;
    let estDuration = (Number(selectedService.durasi_menit) || 60) * primaryUnits;

    const itemsSummary = [{
      layanan_id: selectedService.id,
      nama: selectedService.nama_layanan,
      units: primaryUnits,
      hargaSatuan: primaryPrice,
      subtotal: primaryPrice * primaryUnits,
    }];

    if (Array.isArray(form.extra_items)) {
      for (const extra of form.extra_items) {
        const extraSvc = services.find((s) => Number(s.id) === Number(extra.layanan_id));
        if (extraSvc) {
          const eUnits = Number(extra.jumlah_unit) || 1;
          const ePrice = Number(extraSvc.harga) || 0;
          const eSubtotal = ePrice * eUnits;
          subtotal += eSubtotal;
          units += eUnits;
          estDuration += (Number(extraSvc.durasi_menit) || 60) * eUnits;
          itemsSummary.push({
            layanan_id: extraSvc.id,
            nama: extraSvc.nama_layanan,
            units: eUnits,
            hargaSatuan: ePrice,
            subtotal: eSubtotal,
            catatan: extra.catatan || '',
          });
        }
      }
    }

    const discount = 0;
    const discountLabel = '';
    const isMember = Boolean(user && user.role === 'customer');

    const total = subtotal - discount;

    let warranty = `${selectedService.garansi_hari || 14} Hari`;
    const allNames = itemsSummary.map((i) => (i.nama || '').toLowerCase()).join(' ');
    if (Number(selectedService.garansi_hari) === 45 || (allNames.includes('freon') && allNames.includes('core'))) {
      warranty = '45 Hari Penuh';
    } else if (Number(selectedService.garansi_hari) === 30 || allNames.includes('core') || allNames.includes('bongkar') || allNames.includes('freon')) {
      warranty = '30 Hari Penuh';
    }

    return {
      basePrice: primaryPrice,
      subtotal,
      discount,
      discountLabel,
      isMember,
      total,
      estDuration,
      warranty,
      totalUnits: units,
      items: itemsSummary,
    };
  }, [selectedService, form.jumlah_unit, form.extra_items, services, user]);

  useEffect(() => {
    if (!form.tanggal || !form.layanan_id) return;
    let isMounted = true;
    setLoadingAvailability(true);
    setAvailabilityError('');

    api.get('/availability', {
      params: {
        tanggal: form.tanggal,
        layanan_id: form.layanan_id,
        jumlah_unit: calculation.totalUnits,
        durasi_menit: calculation.estDuration,
      },
    })
      .then((res) => {
        if (!isMounted) return;
        const data = (res && typeof res === 'object' && res.slot !== undefined)
          ? res
          : (res?.data || res);

        if (!data || typeof data !== 'object') {
          throw new Error('Format data ketersediaan tidak valid dari server.');
        }

        setAvailability(data);

        if (!data.buka) {
          setForm((prev) => ({ ...prev, jam: '' }));
        } else {
          setForm((prev) => {
            const currentSlotValid = Array.isArray(data.slot) && data.slot.some((s) => s.jam === prev.jam && s.tersedia);
            if (!currentSlotValid) {
              const firstAvailable = Array.isArray(data.slot) ? data.slot.find((s) => s.tersedia) : null;
              return { ...prev, jam: firstAvailable ? firstAvailable.jam : '' };
            }
            return prev;
          });
        }
      })
      .catch(() => {
        if (!isMounted) return;
        setAvailability(null);
        setAvailabilityError('Gagal memverifikasi ketersediaan jadwal. Silakan periksa koneksi internet.');
      })
      .finally(() => {
        if (isMounted) setLoadingAvailability(false);
      });

    return () => {
      isMounted = false;
    };
  }, [form.tanggal, form.layanan_id, calculation.totalUnits, calculation.estDuration, availabilityRetry]);

  const restoreDraft = () => {
    try {
      const savedDraft = sessionStorage.getItem('bookingFormDraft');
      if (savedDraft) {
        const draft = JSON.parse(savedDraft);
        delete draft.timestamp;
        setForm((prev) => ({ ...prev, ...draft }));
        setShowRestoreDraft(false);
        sessionStorage.removeItem('bookingFormDraft');
        setHasUnsavedChanges(false);
        setUserHasInteracted(true);
      }
    } catch (_) {}
  };

  const discardDraft = () => {
    try {
      sessionStorage.removeItem('bookingFormDraft');
      setShowRestoreDraft(false);
      setHasUnsavedChanges(false);
      setUserHasInteracted(false);
    } catch (_) {}
  };

  useEffect(() => {
    if (step > 1 && step < 5) {
      try {
        sessionStorage.setItem('bookingFormDraft', JSON.stringify({
          ...form,
          timestamp: Date.now(),
          currentStep: step,
        }));
      } catch (_) {}
    }
  }, [step, form]);

  const handleChange = (e) => {
    const newForm = { ...form, [e.target.name]: e.target.value };
    setForm(newForm);
    if (!userHasInteracted) setUserHasInteracted(true);
    try {
      sessionStorage.setItem('bookingFormDraft', JSON.stringify({
        ...newForm,
        timestamp: Date.now(),
      }));
      if (userHasInteracted) setHasUnsavedChanges(true);
    } catch (_) {}
  };

  const handleNext = () => {
    if (step === 1) {
      if (!form.layanan_id) {
        setError('Silakan pilih salah satu paket layanan terlebih dahulu.');
        return;
      }
      if (!form.jumlah_unit || form.jumlah_unit < 1) {
        setError('Jumlah unit minimal 1.');
        return;
      }
    }
    if (step === 2) {
      if (!form.tanggal) {
        setError('Silakan tentukan tanggal kunjungan teknisi.');
        return;
      }
      if (availability && !availability.buka) {
        setError(availability.alasan || `CV. Nara Teknindotama libur operasional pada tanggal ini. Silakan pilih hari layanan aktif (${operatingDaysText}).`);
        return;
      }
      if (!form.jam) {
        setError('Silakan pilih jam kedatangan teknisi yang masih tersedia.');
        return;
      }
      const selectedSlot = availability?.slot?.find((s) => s.jam === form.jam);
      if (selectedSlot && !selectedSlot.tersedia) {
        setError(`Slot jam ${form.jam} WIB tidak dapat dipilih: ${selectedSlot.alasan || 'Sudah lewat atau penuh'}. Silakan pilih slot jam lain.`);
        return;
      }
    }
    if (step === 3) {
      if (!form.nama.trim()) {
        setError('Nama lengkap pemesan wajib diisi.');
        return;
      }
      if (!form.kontak.trim()) {
        setError('Nomor WhatsApp aktif wajib diisi untuk notifikasi tiket.');
        return;
      }
      if (!form.alamat.trim() || form.alamat.trim().length < 8) {
        setError('Harap lengkapi alamat lokasi (pilih Kota, Kecamatan, dan masukkan Nama Jalan / Nomor Rumah).');
        return;
      }
      if (!idempotencyKeyRef.current) {
        idempotencyKeyRef.current = `idem-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
      }
    }
    setError('');
    setStep((prev) => prev + 1);
    setHasUnsavedChanges(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handlePrev = () => {
    setError('');
    setStep((prev) => prev - 1);
    setHasUnsavedChanges(false);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsSubmitting(true);
    setError('');

    try {
      if (!idempotencyKeyRef.current) {
        idempotencyKeyRef.current = `idem-${Date.now()}-${crypto.randomUUID().slice(0, 8)}`;
      }

      const hasExtra = Array.isArray(form.extra_items) && form.extra_items.length > 0;
      const allItems = hasExtra ? [
        {
          layanan_id: parseInt(form.layanan_id, 10),
          jumlah_unit: parseInt(form.jumlah_unit, 10) || 1,
          catatan: form.keluhan.trim(),
        },
        ...form.extra_items.map((it) => ({
          layanan_id: parseInt(it.layanan_id, 10),
          jumlah_unit: parseInt(it.jumlah_unit, 10) || 1,
          catatan: (it.catatan || '').trim(),
        })),
      ] : null;

      const payload = {
        layanan_id: parseInt(form.layanan_id, 10),
        nama: form.nama.trim(),
        kontak: form.kontak.trim(),
        alamat: form.alamat.trim(),
        jadwal_mulai: `${form.tanggal}T${form.jam}:00+07:00`,
        keluhan: form.keluhan.trim(),
        jumlah_unit: allItems ? allItems.reduce((acc, it) => acc + it.jumlah_unit, 0) : (parseInt(form.jumlah_unit, 10) || 1),
        ac_unit_id: form.ac_unit_id ? parseInt(form.ac_unit_id, 10) : null,
        metode_pembayaran: form.metode_pembayaran || 'transfer',
        skema_pembayaran: 'pay_after_service',
        idempotency_key: idempotencyKeyRef.current,
        ...(allItems ? { items: allItems } : {}),
      };

      const res = await api.post('/bookings', payload);
      const bookingResult = res?.kode_booking ? res : (res?.data || res);
      setSuccessData(bookingResult);
      setWaInvoiceState({ status: 'idle', message: '' });
      idempotencyKeyRef.current = null;
      setStep(5);
      setHasUnsavedChanges(false);
      setUserHasInteracted(false);
      try {
        sessionStorage.removeItem('bookingFormDraft');
        localStorage.setItem('nara_booking_sync_timestamp', Date.now().toString());
        localStorage.setItem('nara_notification_sync', Date.now().toString());
      } catch (_) {}
      window.dispatchEvent(new CustomEvent('nara-booking-created', { detail: bookingResult }));
      window.dispatchEvent(new CustomEvent('nara-booking-updated', { detail: bookingResult }));
      window.dispatchEvent(new CustomEvent('nara-notification-updated', { detail: bookingResult }));
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (err) {
      const msg = err?.fields?.jadwal_mulai
        || err?.error?.message
        || err?.message
        || err?.response?.data?.error?.message
        || 'Terjadi kesalahan saat memproses booking. Silakan coba lagi.';
      setError(msg);
    } finally {
      isSubmittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const handleSendWhatsAppInvoice = async () => {
    const bookingId = successData?.id || successData?.data?.id;
    if (!bookingId || waInvoiceState.status === 'sending') return;

    setWaInvoiceState({ status: 'sending', message: 'Mengirim invoice ke WhatsApp...' });
    try {
      const res = await api.post(`/payments/bookings/${bookingId}/send-whatsapp`, {
        tipe_invoice: 'initial',
        kontak: form.kontak,
      });
      const payload = res?.data || res;
      if (payload?.success === false || payload?.status === 'failed') {
        setWaInvoiceState({
          status: 'failed',
          message: payload?.message || 'Pengiriman invoice gagal. Klik untuk mencoba kirim ulang.',
        });
      } else {
        setWaInvoiceState({
          status: 'sent',
          message: payload?.message || `Invoice berhasil dikirim ke WhatsApp ${form.kontak}.`,
        });
      }
    } catch (err) {
      setWaInvoiceState({
        status: 'failed',
        message: err?.message || 'Gagal mengirim invoice ke WhatsApp. Silakan coba lagi.',
      });
    }
  };

  const copyBookingCode = (code) => {
    navigator.clipboard.writeText(code);
    setCopiedTicket(true);
    setTimeout(() => setCopiedTicket(false), 2500);
  };

  const setQuickDate = (daysAhead) => {
    setForm((prev) => ({ ...prev, tanggal: getLocalDateStr(daysAhead) }));
  };

  const complaintTags = [
    'Cuci Rutin / Berdebu',
    'Bocor Air / Menetes',
    'AC Kurang Dingin',
    'Suara Berisik / Bau',
    'AC Mati Total / Error',
  ];

  const handleAddComplaint = (tag) => {
    if (!form.keluhan) {
      setForm((prev) => ({ ...prev, keluhan: tag }));
    } else if (!form.keluhan.includes(tag)) {
      setForm((prev) => ({ ...prev, keluhan: `${prev.keluhan}, ${tag}` }));
    }
  };

  const steps = [
    { num: 1, title: 'Paket & Unit' },
    { num: 2, title: 'Jadwal Servis' },
    { num: 3, title: 'Data & Alamat' },
    { num: 4, title: 'Konfirmasi' },
  ];

  const renderSlotBadge = (s, isSelected) => {
    if (!s.tersedia) {
      if (s.kode_alasan === 'DURATION_EXCEEDS_CLOSING' || s.alasan?.includes('melampaui') || s.alasan?.includes('melewati')) {
        return 'Melewati Jam Tutup';
      }
      if (s.kode_alasan === 'PAST_TIME' || s.kode_alasan === 'MIN_LEAD_TIME' || s.alasan?.includes('lewat') || s.alasan?.includes('minimal')) {
        return 'Lewat';
      }
      return 'Penuh';
    }
    if (isSelected) return 'Terpilih';
    return 'Tersedia';
  };

  useEffect(() => {
    if (isInvoiceModalOpen) {
      document.body.classList.add('invoice-modal-open');
    } else {
      document.body.classList.remove('invoice-modal-open');
    }
    return () => {
      document.body.classList.remove('invoice-modal-open');
    };
  }, [isInvoiceModalOpen]);

  return (
    <div className="min-h-screen bg-gradient-to-b from-sky-50/50 via-slate-50 to-white font-sans flex flex-col text-slate-800 print:bg-white print:min-h-0 print:block">
      <style>{`
        @media print {
          @page { size: A4 portrait; margin: 8mm 10mm 10mm 10mm; }
          html, body {
            background: #ffffff !important;
            color: #0f172a !important;
            margin: 0 !important;
            padding: 0 !important;
            height: auto !important;
            min-height: 0 !important;
            overflow: visible !important;
            -webkit-print-color-adjust: exact !important;
            print-color-adjust: exact !important;
            font-size: 11px !important;
          }
          body.invoice-modal-open #root,
          body:has(#invoice-print-portal) #root { display: none !important; }
          header, footer, aside, nav, .print\\:hidden, [data-print-hide="true"] { display: none !important; }
          .invoice-modal-backdrop {
            position: static !important;
            inset: auto !important;
            background: transparent !important;
            padding: 0 !important;
            margin: 0 !important;
            display: block !important;
            overflow: visible !important;
          }
          .invoice-modal-card {
            position: static !important;
            width: 100% !important;
            max-width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            border: none !important;
            box-shadow: none !important;
            background: #ffffff !important;
            max-height: none !important;
            overflow: visible !important;
            display: block !important;
          }
        }
      `}</style>

      <PageHeader onBack={goBack} backLabel={fallbackLabel}>
        <Link
          to="/status"
          className="hidden sm:flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-blue-600 transition-colors py-2 px-3 rounded-xl hover:bg-sky-50"
        >
          <FileText className="w-3.5 h-3.5 text-blue-500" />
          <span>Cek Status Tiket</span>
        </Link>
      </PageHeader>

      <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-8 sm:py-12">
        {step < 5 && (
          <div className="max-w-3xl mx-auto mb-10 sm:mb-12">
            <div className="flex justify-between text-xs text-slate-500 mb-3 sm:hidden">
              <span>Langkah {step} dari {steps.length}</span>
              <span>{steps[step - 1]?.title}</span>
            </div>
            <div className="flex items-center justify-between relative px-4 sm:px-8">
              <div className="absolute left-8 right-8 top-5 -translate-y-1/2 h-1 bg-slate-200 rounded-full z-0" />
              <motion.div
                className="absolute left-8 top-5 -translate-y-1/2 h-1 bg-gradient-to-r from-blue-600 to-sky-500 rounded-full z-0"
                initial={false}
                animate={{ width: `calc(${((step - 1) / (steps.length - 1)) * 100}% - 16px)` }}
                transition={{ duration: 0.3, ease: 'easeInOut' }}
              />

              {steps.map((s) => {
                const isPassed = step > s.num;
                const isCurrent = step === s.num;

                return (
                  <div key={s.num} className="relative z-10 flex flex-col items-center">
                    <div
                      className={cn(
                        'w-10 h-10 rounded-2xl flex items-center justify-center text-xs font-black transition-all duration-300 shadow-xs',
                        isPassed
                          ? 'bg-blue-600 text-white'
                          : isCurrent
                            ? 'bg-white text-blue-600 border-2 border-blue-600 ring-4 ring-blue-500/15'
                            : 'bg-white text-slate-500 border border-slate-200'
                      )}
                    >
                      {isPassed ? <Check className="w-5 h-5 stroke-[2.5]" /> : s.num}
                    </div>
                    <span
                      className={cn(
                        'mt-2 text-xs font-bold uppercase tracking-wider whitespace-nowrap hidden sm:inline',
                        isCurrent ? 'text-blue-600 font-black' : isPassed ? 'text-slate-700' : 'text-slate-500'
                      )}
                    >
                      {s.title}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {error && (
          <motion.div
            initial={{ opacity: 0, y: -10 }}
            animate={{ opacity: 1, y: 0 }}
            className="max-w-5xl mx-auto mb-6 p-4 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-sm font-semibold flex items-center gap-3 shadow-xs"
          >
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0" />
            <span className="flex-1">{error}</span>
          </motion.div>
        )}

        {step === 5 && (
          <motion.div
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            transition={{ duration: 0.3 }}
            className="max-w-2xl mx-auto py-4 sm:py-8 text-center"
          >
            <div className="w-18 h-18 bg-emerald-100 border border-emerald-200 rounded-3xl flex items-center justify-center mx-auto mb-5">
              <CheckCircle2 className="w-10 h-10 text-emerald-600" />
            </div>

            <h1 className="text-3xl sm:text-4xl font-black text-slate-900 tracking-tight mb-2">
              Booking Berhasil Dibuat!
            </h1>
            <p className="text-slate-500 text-sm sm:text-base max-w-lg mx-auto mb-8">
              Jadwal servis Anda telah terdaftar di sistem NARA AC. Simpan kode tiket di bawah untuk memantau pengerjaan teknisi dan mengunduh invoice.
            </p>

            {(() => {
              const bCode = successData?.kode_booking || successData?.data?.kode_booking || 'AC-XXXX';
              return (
                <div className="bg-white rounded-3xl border border-sky-100 shadow-xl p-6 sm:p-8 mb-6 text-left relative overflow-hidden">
                  <div className="absolute top-0 inset-x-0 h-2 bg-gradient-to-r from-blue-600 via-sky-500 to-emerald-500" />

                  <div className="flex flex-wrap items-center justify-between gap-3 pb-4 mb-4 border-b border-slate-100">
                    <div className="flex items-center gap-2">
                      <Ticket className="w-4 h-4 text-blue-600" />
                      <span className="text-xs font-extrabold text-slate-500 uppercase tracking-widest">
                        KODE TIKET LAYANAN
                      </span>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-3 py-1 rounded-full">
                      <span className="w-2 h-2 rounded-full bg-emerald-500" />
                      Status: Terjadwal (Scheduled)
                    </span>
                  </div>

                  <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-br from-sky-50/90 via-blue-50/50 to-slate-50 border border-sky-200/80 mb-6 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3.5">
                    <div className="min-w-0 flex-1">
                      <span className="text-[11px] font-semibold text-slate-500 uppercase tracking-wider block mb-1">
                        Nomor Tiket Pemesanan Resmi
                      </span>
                      <div className="font-mono font-black text-blue-700 text-base sm:text-lg md:text-xl tracking-wider break-all select-all">
                        {bCode}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => copyBookingCode(bCode)}
                      className="shrink-0 w-full sm:w-auto py-2.5 px-4 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold transition-all flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {copiedTicket ? <Check className="w-4 h-4 text-emerald-300" /> : <Copy className="w-4 h-4" />}
                      <span>{copiedTicket ? 'Kode Tersalin!' : 'Salin Kode'}</span>
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs mb-6">
                    <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100">
                      <span className="text-slate-500 font-semibold block mb-1">Paket & Volume:</span>
                      <p className="font-bold text-slate-900 text-sm">{selectedService?.nama_layanan || 'Service AC'}</p>
                      <p className="text-slate-600 font-semibold mt-0.5">{calculation.totalUnits} Unit AC</p>
                    </div>

                    <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100">
                      <span className="text-slate-500 font-semibold block mb-1">Waktu Pengerjaan:</span>
                      <p className="font-bold text-slate-900 text-sm">{formatIndoDate(form.tanggal)}</p>
                      <p className="text-slate-600 font-semibold mt-0.5">Pukul {form.jam} WIB</p>
                    </div>

                    <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100">
                      <span className="text-slate-500 font-semibold block mb-1">Pemesan & Kontak:</span>
                      <p className="font-bold text-slate-900">{form.nama}</p>
                      <p className="text-slate-600 font-mono mt-0.5">{form.kontak}</p>
                    </div>

                    <div className="bg-slate-50 p-4 rounded-2xl border border-slate-100">
                      <span className="text-slate-500 font-semibold block mb-1">Estimasi Biaya & Metode:</span>
                      <p className="font-black text-blue-600 text-base font-mono">Rp {calculation.total.toLocaleString('id-ID')}</p>
                      <p className="text-slate-600 text-xs font-semibold mt-0.5">
                        Metode: {form.metode_pembayaran === 'cash' ? 'Tunai di Tempat' : form.metode_pembayaran === 'qris' ? 'QRIS' : 'Transfer Bank'}
                      </p>
                    </div>
                  </div>

                  <div className="p-3.5 bg-sky-50/70 border border-sky-100 rounded-xl text-xs text-slate-600 flex items-start gap-2.5">
                    <ShieldCheck className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                    <span>Garansi pengerjaan <strong>{calculation.warranty}</strong> aktif otomatis setelah teknisi menyelesaikan servis.</span>
                  </div>
                </div>
              );
            })()}

            <div className="max-w-xl mx-auto space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <Link to={`/status/${successData?.kode_booking || ''}`} className="w-full">
                  <Button className="w-full h-12 px-5 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-md shadow-blue-600/20 cursor-pointer flex items-center justify-center gap-2">
                    <FileText className="w-4 h-4" />
                    <span>Pantau Status Tiket</span>
                    <ArrowRight className="w-4 h-4 ml-0.5" />
                  </Button>
                </Link>

                <Button
                  type="button"
                  onClick={() => setIsInvoiceModalOpen(true)}
                  className="w-full h-12 px-5 rounded-2xl bg-white hover:bg-blue-50 border-2 border-blue-600 text-blue-700 font-bold text-sm cursor-pointer flex items-center justify-center gap-2"
                >
                  <Printer className="w-4 h-4 text-blue-600" />
                  <span>Lihat & Cetak Invoice</span>
                </Button>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-4 text-left space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <div>
                    <div className="text-xs font-bold text-slate-900">Pengiriman Invoice & Bantuan WhatsApp</div>
                    <div className="text-[11px] text-slate-500">
                      Kirim salinan E-Invoice ke nomor WhatsApp Anda ({form.kontak}) atau hubungi Customer Service.
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      disabled={waInvoiceState.status === 'sending'}
                      onClick={handleSendWhatsAppInvoice}
                      className="rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold h-9 px-3.5 cursor-pointer flex items-center gap-1.5"
                    >
                      {waInvoiceState.status === 'sending' ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : waInvoiceState.status === 'failed' ? (
                        <RefreshCw className="w-3.5 h-3.5" />
                      ) : (
                        <Send className="w-3.5 h-3.5" />
                      )}
                      <span>
                        {waInvoiceState.status === 'sent'
                          ? 'Kirim Ulang Invoice WA'
                          : waInvoiceState.status === 'failed'
                            ? 'Coba Kirim Ulang'
                            : 'Kirim Invoice ke WA'}
                      </span>
                    </Button>

                    <a
                      href={buildWhatsAppUrl(whatsappNumber, `Halo Admin NARA AC, saya butuh bantuan terkait tiket ${successData?.kode_booking || ''}`)}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      <Button
                        type="button"
                        size="sm"
                        variant="outline"
                        className="rounded-xl border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-bold h-9 px-3.5 cursor-pointer flex items-center gap-1.5"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-blue-600" />
                        <span>Chat CS NARA AC</span>
                      </Button>
                    </a>
                  </div>
                </div>

                {waInvoiceState.status !== 'idle' && (
                  <div
                    className={cn(
                      'p-2.5 rounded-xl text-xs font-semibold flex items-center gap-2 border',
                      waInvoiceState.status === 'sent'
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : waInvoiceState.status === 'failed'
                          ? 'bg-rose-50 text-rose-800 border-rose-200'
                          : 'bg-blue-50 text-blue-800 border-blue-200'
                    )}
                  >
                    {waInvoiceState.status === 'sent' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                    ) : waInvoiceState.status === 'failed' ? (
                      <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                    ) : (
                      <Loader2 className="w-4 h-4 text-blue-600 animate-spin shrink-0" />
                    )}
                    <span>{waInvoiceState.message}</span>
                  </div>
                )}
              </div>
            </div>
          </motion.div>
        )}

        {step < 5 && (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
            <div className="lg:col-span-7 bg-white rounded-3xl border border-sky-100/90 shadow-xl shadow-blue-900/5 p-6 sm:p-8 relative">
              <AnimatePresence mode="wait">
                {step === 1 && (
                  <motion.div
                    key="step-1"
                    initial={{ opacity: 0, x: -16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 16 }}
                    transition={{ duration: 0.22 }}
                    className="space-y-6"
                  >
                    <div>
                      <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                        Pilih Paket Servis AC
                      </h2>
                    </div>

                    {customerUnits.length > 0 && (
                      <div className="p-4 rounded-2xl bg-blue-50/60 border border-blue-200/80 space-y-2">
                        <label htmlFor="booking-ac-unit-select" className="text-xs font-bold text-slate-800 block">
                          Pilih Unit AC Terdaftar (Opsional):
                        </label>
                        <select
                          id="booking-ac-unit-select"
                          value={form.ac_unit_id || ''}
                          onChange={(e) => setForm((f) => ({ ...f, ac_unit_id: e.target.value }))}
                          className="w-full h-10 rounded-xl border border-blue-200 bg-white px-3 text-xs font-semibold text-slate-800"
                        >
                          <option value="">-- Tidak Spesifik / Unit Baru --</option>
                          {customerUnits.map((u) => (
                            <option key={u.id} value={u.id}>
                              {u.brand} {u.model || ''} ({u.kapasitas_pk || 1} PK) - {u.lokasi}
                            </option>
                          ))}
                        </select>
                      </div>
                    )}

                    {/* Wizard Interaktif Ramah Pengguna */}
                    <div className="space-y-4">
                      {/* Langkah 1 & 2: Pilih Lokasi & Kapasitas AC */}
                      <div className="p-4 sm:p-5 rounded-2xl bg-white border border-slate-200/90 shadow-xs space-y-4">
                        {/* Baris 1: Tempat / Lokasi AC */}
                        <div>
                          <div className="flex items-center justify-between mb-2">
                            <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                              <Home className="w-3.5 h-3.5 text-blue-600" />
                              1. Pilih Lokasi Pengerjaan:
                            </label>
                          </div>
                          <div className="grid grid-cols-3 gap-1.5 sm:gap-3">
                            {[
                              { id: 'rumah', label: 'Rumah Tinggal', icon: Home },
                              { id: 'kantor', label: 'Kantor / Usaha', icon: Building2 },
                              { id: 'apartemen', label: 'Apartemen', icon: Building },
                            ].map((item) => {
                              const Icon = item.icon;
                              const isActive = propertyType === item.id;
                              return (
                                <button
                                  key={item.id}
                                  type="button"
                                  onClick={() => setPropertyType(item.id)}
                                  className={cn(
                                    'p-2 sm:p-3 rounded-xl border-2 transition-all cursor-pointer flex flex-col sm:flex-row items-center sm:items-center text-center sm:text-left gap-1 sm:gap-2.5 justify-center sm:justify-start',
                                    isActive
                                      ? 'border-blue-600 bg-blue-50/70 text-blue-900 shadow-xs'
                                      : 'border-slate-200 hover:border-slate-300 bg-slate-50/50 text-slate-700 hover:bg-white'
                                  )}
                                >
                                  <div
                                    className={cn(
                                      'w-7 h-7 rounded-lg flex items-center justify-center shrink-0',
                                      isActive ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-600'
                                    )}
                                  >
                                    <Icon className="w-3.5 h-3.5" />
                                  </div>
                                  <p className="font-bold text-[11px] sm:text-sm leading-tight">{item.label}</p>
                                </button>
                              );
                            })}
                          </div>
                        </div>

                        {/* Baris 2: Ukuran / Kapasitas AC */}
                        <div className="pt-3 border-t border-slate-100">
                          <div className="flex items-center justify-between mb-2">
                            <label className="text-xs font-bold uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                              <Wind className="w-3.5 h-3.5 text-blue-600" />
                              2. Kapasitas / Ukuran AC:
                            </label>
                          </div>
                          <div className="grid grid-cols-2 gap-2 sm:gap-3">
                            {[
                              { id: '0.5-1', label: '0.5 PK – 1 PK' },
                              { id: '1.5-2', label: '1.5 PK – 2 PK' },
                            ].map((cap) => {
                              const isActive = acCapacity === cap.id;
                              return (
                                <button
                                  key={cap.id}
                                  type="button"
                                  onClick={() => setAcCapacity(cap.id)}
                                  className={cn(
                                    'p-3 rounded-xl border-2 text-left transition-all cursor-pointer flex items-center justify-between gap-2',
                                    isActive
                                      ? 'border-blue-600 bg-blue-50/70 text-blue-900 shadow-xs'
                                      : 'border-slate-200 hover:border-slate-300 bg-slate-50/50 text-slate-700 hover:bg-white'
                                  )}
                                >
                                  <p className="font-bold text-xs sm:text-sm">{cap.label}</p>
                                  <div
                                    className={cn(
                                      'w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0',
                                      isActive ? 'border-blue-600 bg-blue-600 text-white' : 'border-slate-300 bg-white'
                                    )}
                                  >
                                    {isActive && <Check className="w-3 h-3 stroke-[3]" />}
                                  </div>
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>

                      {/* Langkah 3: Pilihan Kategori Kebutuhan Utama */}
                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2.5">
                        <div className="w-full sm:w-auto grid grid-cols-3 p-1 bg-slate-200/70 rounded-xl text-xs font-bold gap-1">
                          <button
                            type="button"
                            onClick={() => {
                              setMainCategory('cuci');
                              setIsManualSearch(false);
                            }}
                            className={cn(
                              'px-2 sm:px-3.5 py-2 sm:py-1.5 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1 sm:gap-1.5 text-center',
                              mainCategory === 'cuci' && !isManualSearch
                                ? 'bg-white text-blue-700 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            )}
                          >
                            <Wind className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span className="truncate">Cuci AC</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setMainCategory('pasang_bongkar');
                              setIsManualSearch(false);
                            }}
                            className={cn(
                              'px-2 sm:px-3.5 py-2 sm:py-1.5 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1 sm:gap-1.5 text-center',
                              mainCategory === 'pasang_bongkar' && !isManualSearch
                                ? 'bg-white text-blue-700 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            )}
                          >
                            <Wrench className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span className="truncate">Instalasi</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => {
                              setMainCategory('diagnosa');
                              setIsManualSearch(false);
                            }}
                            className={cn(
                              'px-2 sm:px-3.5 py-2 sm:py-1.5 rounded-lg transition-all cursor-pointer flex items-center justify-center gap-1 sm:gap-1.5 text-center',
                              mainCategory === 'diagnosa' && !isManualSearch
                                ? 'bg-white text-blue-700 shadow-xs'
                                : 'text-slate-600 hover:text-slate-900'
                            )}
                          >
                            <HelpCircle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                            <span className="truncate">Diagnosa</span>
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setIsManualSearch(!isManualSearch)}
                          className="text-xs font-semibold text-slate-500 hover:text-blue-600 flex items-center justify-center sm:justify-start gap-1 cursor-pointer py-1"
                        >
                          <Search className="w-3.5 h-3.5 shrink-0" />
                          <span className="truncate">{isManualSearch ? 'Pilihan Praktis' : 'Semua Katalog'}</span>
                        </button>
                      </div>

                      {/* Tampilan Kartu Layanan Terpilih (Bersih & Elegan) */}
                      {loading ? (
                        <div className="space-y-3">
                          {[1, 2, 3].map((i) => (
                            <div key={i} className="h-24 bg-slate-100 animate-pulse rounded-2xl" />
                          ))}
                        </div>
                      ) : isManualSearch ? (
                        /* Render Pencarian Manual jika diaktifkan */
                        <div className="space-y-3">
                          <div className="relative">
                            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <Input
                              type="text"
                              placeholder="Ketik nama layanan, kode, kapasitas, atau harga..."
                              value={manualSearchQuery}
                              onChange={(e) => setManualSearchQuery(e.target.value)}
                              className="pl-9 text-xs rounded-xl h-10 border-slate-200 bg-white"
                            />
                          </div>
                          <div className="space-y-2.5 max-h-[380px] overflow-y-auto pr-1">
                            {manualFilteredServices.map((svc) => {
                              const isSelected = String(form.layanan_id) === String(svc.id);
                              return (
                                <div
                                  key={svc.id}
                                  onClick={() => setForm({ ...form, layanan_id: String(svc.id) })}
                                  className={cn(
                                    'p-3.5 rounded-xl border-2 transition-all cursor-pointer flex items-center justify-between gap-3',
                                    isSelected
                                      ? 'border-blue-600 bg-blue-50/70 shadow-xs'
                                      : 'border-slate-200 bg-white hover:border-blue-300'
                                  )}
                                >
                                  <div>
                                    <div className="flex items-center gap-2">
                                      <h4 className="font-bold text-xs sm:text-sm text-slate-900">{svc.nama_layanan}</h4>
                                      <span className="text-[10px] font-mono text-slate-400">{svc.kode}</span>
                                    </div>
                                    <p className="text-[11px] text-slate-500 line-clamp-1 mt-0.5">{svc.deskripsi}</p>
                                  </div>
                                  <div className="text-right shrink-0">
                                    <span className="font-bold text-sm text-blue-700 font-mono">
                                      Rp {(svc.harga || 0).toLocaleString('id-ID')}
                                    </span>
                                    <span className="text-[10px] text-slate-400 block">{svc.durasi_menit} mnt</span>
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      ) : (
                        /* Render Pilihan Utama Sesuai Tempat & Ukuran */
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3 sm:gap-4">
                          {resolvedMainServices.map((svc) => {
                            const isSelected = String(form.layanan_id) === String(svc.id);
                            const garansiHari = Number(svc.garansi_hari || 14);

                            return (
                              <div
                                key={svc.id}
                                onClick={() => {
                                  setSelectedTier(svc.tierKey);
                                  setForm({ ...form, layanan_id: String(svc.id) });
                                }}
                                className={cn(
                                  'p-4 sm:p-5 rounded-2xl border-2 transition-all cursor-pointer relative group flex flex-col justify-between gap-3',
                                  isSelected
                                    ? 'border-blue-600 bg-blue-50/60 shadow-md shadow-blue-600/10 ring-1 ring-blue-500'
                                    : 'border-slate-200 hover:border-blue-300 bg-white hover:bg-blue-50/20'
                                )}
                              >
                                <div>
                                  <div className="flex items-center justify-between gap-2 mb-2">
                                    <span
                                      className={cn(
                                        'px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider',
                                        svc.isPopular
                                          ? 'bg-blue-600 text-white'
                                          : 'bg-slate-100 text-slate-700 border border-slate-200'
                                      )}
                                    >
                                      {svc.badge || svc.kategori}
                                    </span>
                                    <div
                                      className={cn(
                                        'w-5 h-5 rounded-full border-2 flex items-center justify-center shrink-0 transition-colors',
                                        isSelected
                                          ? 'border-blue-600 bg-blue-600 text-white'
                                          : 'border-slate-300 bg-white group-hover:border-blue-400'
                                      )}
                                    >
                                      {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                                    </div>
                                  </div>

                                  <h3 className="font-extrabold text-slate-900 text-base leading-tight">
                                    {svc.customLabel || svc.nama_layanan}
                                  </h3>

                                  <p className="text-xs text-slate-600 mt-1.5 line-clamp-2 leading-relaxed">
                                    {svc.cleanDesc || svc.deskripsi}
                                  </p>
                                </div>

                                <div className="pt-3 border-t border-slate-100 flex items-end justify-between">
                                  <div>
                                    <span className="text-[10px] font-bold text-slate-400 block uppercase">Tarif Satuan</span>
                                    <span className="text-lg font-black text-blue-700 font-mono">
                                      Rp {(svc.harga || 0).toLocaleString('id-ID')}
                                    </span>
                                    <span className="text-xs text-slate-400"> / unit</span>
                                  </div>
                                  <div className="text-right text-[11px] font-semibold text-slate-500 space-y-0.5">
                                    <div className="flex items-center gap-1 justify-end text-slate-600">
                                      <Clock className="w-3 h-3 text-blue-500" />
                                      <span>± {svc.durasi_menit} Menit</span>
                                    </div>
                                    <div className="text-emerald-700 font-bold">
                                      Garansi {garansiHari} Hari
                                    </div>
                                  </div>
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* Bagian Add-On Teknisi Lapangan (Accordion Ramah Pengguna) */}
                      <div className="rounded-2xl border border-slate-200/90 bg-white overflow-hidden shadow-xs">
                        <button
                          type="button"
                          onClick={() => setShowAddons(!showAddons)}
                          className="w-full p-4 flex items-center justify-between text-left hover:bg-slate-50/80 transition-colors cursor-pointer"
                        >
                          <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-xl bg-sky-100/80 text-blue-700 flex items-center justify-center font-bold">
                              <Plus className="w-4 h-4" />
                            </div>
                            <div>
                              <h4 className="font-bold text-xs sm:text-sm text-slate-800 flex items-center gap-2">
                                <span>Tambah Layanan Lapangan / Add-On (Opsional)</span>
                                {form.extra_items && form.extra_items.length > 0 && (
                                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black bg-blue-600 text-white">
                                    {form.extra_items.length} dipilih
                                  </span>
                                )}
                              </h4>
                            </div>
                          </div>
                          <div className="text-slate-400">
                            {showAddons ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
                          </div>
                        </button>

                        {showAddons && (
                          <div className="p-4 pt-1 border-t border-slate-100 bg-slate-50/60 space-y-3">
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                              {resolvedAddons.map((addon) => {
                                const currentItem = (form.extra_items || []).find((it) => Number(it.layanan_id) === Number(addon.id));
                                const isChecked = Boolean(currentItem);

                                const handleToggle = () => {
                                  if (isChecked) {
                                    setForm((f) => ({
                                      ...f,
                                      extra_items: (f.extra_items || []).filter((it) => Number(it.layanan_id) !== Number(addon.id)),
                                    }));
                                  } else {
                                    setForm((f) => ({
                                      ...f,
                                      extra_items: [...(f.extra_items || []), { layanan_id: addon.id, jumlah_unit: 1, catatan: '' }],
                                    }));
                                  }
                                };

                                return (
                                  <div
                                    key={addon.id}
                                    onClick={handleToggle}
                                    className={cn(
                                      'p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between gap-3',
                                      isChecked
                                        ? 'border-blue-600 bg-blue-50/80 shadow-xs'
                                        : 'border-slate-200 bg-white hover:border-slate-300'
                                    )}
                                  >
                                    <div className="flex items-center gap-2.5 min-w-0">
                                      <div
                                        className={cn(
                                          'w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors',
                                          isChecked ? 'bg-blue-600 border-blue-600 text-white' : 'border-slate-300 bg-white'
                                        )}
                                      >
                                        {isChecked && <Check className="w-3 h-3 stroke-[3]" />}
                                      </div>
                                      <div className="min-w-0">
                                        <p className="font-bold text-xs text-slate-800 truncate">{addon.addonLabel}</p>
                                        <p className="text-[10px] text-slate-500 font-medium">{addon.addonUnit}</p>
                                      </div>
                                    </div>

                                    <div className="text-right shrink-0">
                                      <span className="font-bold text-xs text-blue-700 font-mono">
                                        +Rp {(addon.harga || 0).toLocaleString('id-ID')}
                                      </span>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>

                            {/* Bantuan Catatan Teknisi */}
                            <div className="p-3 rounded-xl bg-amber-50/80 border border-amber-200/80 flex items-start gap-2.5">
                              <Info className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                              <p className="text-xs text-amber-900 leading-relaxed">
                                <strong>Catatan Teknisi:</strong> Jika Anda belum yakin apakah AC memerlukan tambah freon atau sparepart, biarkan kosong. Teknisi Nara AC akan melakukan cek tekanan manifold & arus kompresor secara transparan di tempat sebelum melakukan tindakan tambahan.
                              </p>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="pt-6 border-t border-slate-100">
                      <div role="group" aria-labelledby="booking-unit-count-label" className="flex items-center justify-between mb-3">
                        <label id="booking-unit-count-label" className="text-xs font-bold text-slate-800 uppercase tracking-wider block">
                          Jumlah Unit AC yang Diservis
                        </label>
                        <span className="text-xs font-black text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-lg">
                          {form.jumlah_unit} Unit Terpilih
                        </span>
                      </div>

                      <div className="grid grid-cols-4 gap-2 mb-3">
                        {[1, 2, 3, 4].map((num) => (
                          <button
                            key={num}
                            type="button"
                            onClick={() => setForm((f) => ({ ...f, jumlah_unit: num }))}
                            className={cn(
                              'py-2.5 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer flex items-center justify-center',
                              form.jumlah_unit === num
                                ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-500/20'
                                : 'bg-slate-50/80 text-slate-700 border-slate-200 hover:bg-slate-100'
                            )}
                          >
                            <span>{num} Unit</span>
                          </button>
                        ))}
                      </div>

                      <div className="flex items-center justify-between bg-slate-50 p-3 rounded-2xl border border-slate-200">
                        <span className="text-xs font-semibold text-slate-600">Sesuaikan jumlah unit:</span>
                        <div className="flex items-center gap-3">
                          <button
                            type="button"
                            onClick={() => setForm((f) => ({ ...f, jumlah_unit: Math.max(1, f.jumlah_unit - 1) }))}
                            aria-label="Kurangi jumlah unit"
                            className="w-8 h-8 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 font-black text-slate-700 flex items-center justify-center cursor-pointer"
                          >
                            -
                          </button>
                          <span className="w-8 text-center font-black text-slate-900 font-mono text-base">
                            {form.jumlah_unit}
                          </span>
                          <button
                            type="button"
                            onClick={() => setForm((f) => ({ ...f, jumlah_unit: Math.min(20, f.jumlah_unit + 1) }))}
                            aria-label="Tambah jumlah unit"
                            className="w-8 h-8 rounded-lg bg-white border border-slate-300 hover:bg-slate-100 font-black text-slate-700 flex items-center justify-center cursor-pointer"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="mt-4 p-4 rounded-2xl bg-blue-50/50 border border-blue-100/80">
                        <div className="flex items-center justify-between gap-3">
                          <span className="text-xs font-bold text-slate-800 flex items-center gap-1.5">
                            <Layers className="w-4 h-4 text-blue-600" />
                            Layanan Berbeda untuk Unit Lain?
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              const otherServices = services.filter((s) => s.id !== Number(form.layanan_id));
                              const nextSvc = otherServices[0] || services[0];
                              if (!nextSvc) return;
                              setForm((f) => ({
                                ...f,
                                extra_items: [...(f.extra_items || []), { layanan_id: nextSvc.id, jumlah_unit: 1, catatan: '' }],
                              }));
                            }}
                            className="shrink-0 text-xs font-bold text-blue-600 hover:text-blue-700 bg-white hover:bg-blue-50 border border-blue-200 px-3 py-1.5 rounded-xl flex items-center gap-1 cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Tambah Layanan</span>
                          </button>
                        </div>

                        {form.extra_items && form.extra_items.length > 0 && (
                          <div className="mt-3 space-y-2.5 pt-3 border-t border-blue-100">
                            {form.extra_items.map((extra, idx) => (
                              <div key={idx} className="bg-white p-3 rounded-xl border border-blue-100/80 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                                <div className="flex-1">
                                  <label className="text-[10px] font-bold text-slate-500 uppercase tracking-wider block mb-1">
                                    Layanan Tambahan #{idx + 1}
                                  </label>
                                  <select
                                    value={extra.layanan_id}
                                    onChange={(e) => {
                                      const val = Number(e.target.value);
                                      setForm((f) => ({
                                        ...f,
                                        extra_items: f.extra_items.map((it, i) => (i === idx ? { ...it, layanan_id: val } : it)),
                                      }));
                                    }}
                                    className="w-full text-xs font-semibold text-slate-800 bg-slate-50 border border-slate-200 rounded-lg p-2"
                                  >
                                    {services.map((s) => (
                                      <option key={s.id} value={s.id}>
                                        {s.nama_layanan} : Rp {Number(s.harga).toLocaleString('id-ID')} ({s.durasi_menit} mnt)
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div className="flex items-center gap-3 self-end sm:self-center">
                                  <div className="flex items-center gap-2 bg-slate-50 border border-slate-200 rounded-lg p-1">
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setForm((f) => ({
                                          ...f,
                                          extra_items: f.extra_items.map((it, i) => (i === idx ? { ...it, jumlah_unit: Math.max(1, it.jumlah_unit - 1) } : it)),
                                        }));
                                      }}
                                      className="w-6 h-6 rounded bg-white text-slate-700 font-bold text-xs flex items-center justify-center cursor-pointer border border-slate-200"
                                    >
                                      -
                                    </button>
                                    <span className="w-6 text-center font-mono font-bold text-xs text-slate-900">
                                      {extra.jumlah_unit}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setForm((f) => ({
                                          ...f,
                                          extra_items: f.extra_items.map((it, i) => (i === idx ? { ...it, jumlah_unit: Math.min(10, it.jumlah_unit + 1) } : it)),
                                        }));
                                      }}
                                      className="w-6 h-6 rounded bg-white text-slate-700 font-bold text-xs flex items-center justify-center cursor-pointer border border-slate-200"
                                    >
                                      +
                                    </button>
                                  </div>

                                  <button
                                    type="button"
                                    onClick={() => {
                                      setForm((f) => ({
                                        ...f,
                                        extra_items: f.extra_items.filter((_, i) => i !== idx),
                                      }));
                                    }}
                                    className="p-1.5 text-rose-500 hover:text-rose-700 hover:bg-rose-50 rounded-lg cursor-pointer"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                  </button>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="pt-6 border-t border-slate-100 flex justify-end">
                      <Button
                        type="button"
                        onClick={handleNext}
                        className="w-full sm:w-auto h-12 px-8 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-lg shadow-blue-600/25 cursor-pointer flex items-center justify-center gap-2"
                      >
                        <span>Pilih Jadwal Kedatangan</span>
                        <ArrowRight className="w-4 h-4" />
                      </Button>
                    </div>
                  </motion.div>
                )}

                {step === 2 && (
                  <motion.div
                    key="step-2"
                    initial={{ opacity: 0, x: -16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 16 }}
                    transition={{ duration: 0.22 }}
                    className="space-y-6"
                  >
                    <div>
                      <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                        Tentukan Tanggal & Jam Servis
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-500 mt-1">
                        Operasional {operatingDaysText} ({availability?.jam_operasional || `${operatingSettings.open}–${operatingSettings.close}`} WIB) · Estimasi durasi: <strong>{calculation.estDuration} menit</strong>.
                      </p>
                    </div>

                    <div>
                      <div role="group" aria-labelledby="booking-date-label" className="flex items-center justify-between mb-2">
                        <label id="booking-date-label" className="text-xs font-bold text-slate-800 uppercase tracking-wider block">
                          Tanggal Kedatangan Teknisi
                        </label>
                        {form.tanggal && (
                          <span className="text-xs font-semibold text-blue-600">
                            {formatIndoDate(form.tanggal)}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-3 gap-2 mb-3">
                        {[
                          { days: 0, label: 'Hari Ini' },
                          { days: 1, label: 'Besok' },
                          { days: 2, label: 'Lusa' },
                        ].map(({ days, label }) => {
                          const targetDate = getLocalDateStr(days);
                          const isSelected = form.tanggal === targetDate;
                          const badge = getQuickDateBadge(days);

                          return (
                            <button
                              key={label}
                              type="button"
                              onClick={() => setQuickDate(days)}
                              className={cn(
                                'py-2.5 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer flex flex-col items-center justify-center text-center',
                                isSelected
                                  ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-500/20'
                                  : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                              )}
                            >
                              <span>{label}</span>
                              <span
                                className={cn(
                                  'text-xs font-semibold mt-0.5',
                                  isSelected
                                    ? 'text-sky-200'
                                    : badge.status === 'closed'
                                      ? 'text-rose-500'
                                      : badge.status === 'recommended'
                                        ? 'text-blue-600'
                                        : 'text-emerald-600'
                                )}
                              >
                                {badge.label}
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <Input
                        type="date"
                        name="tanggal"
                        value={form.tanggal}
                        min={getLocalDateStr(0)}
                        onChange={handleChange}
                        className="h-12 rounded-xl text-sm font-semibold border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-blue-500 cursor-pointer"
                      />
                    </div>

                    <div>
                      <div role="group" aria-labelledby="booking-time-label" className="flex items-center justify-between mb-2">
                        <label id="booking-time-label" className="text-xs font-bold text-slate-800 uppercase tracking-wider block">
                          Pilihan Jam Kedatangan ({availability?.jam_operasional || `${operatingSettings.open}–${operatingSettings.close}`} WIB)
                        </label>
                        {form.jam && availability?.buka && (
                          <span className="text-xs font-bold text-blue-700 bg-blue-50 px-2.5 py-0.5 rounded-md border border-blue-100">
                            Pukul {form.jam} WIB
                          </span>
                        )}
                      </div>

                      {loadingAvailability && (
                        <div className="p-6 rounded-2xl bg-sky-50/60 border border-sky-100 flex items-center justify-center gap-3 text-slate-600 text-xs font-semibold">
                          <Loader2 className="w-4 h-4 animate-spin text-blue-600" />
                          <span>Memeriksa ketersediaan teknisi untuk {formatIndoDate(form.tanggal)}...</span>
                        </div>
                      )}

                      {!loadingAvailability && availabilityError && (
                        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-medium flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
                            <span>{availabilityError}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => setAvailabilityRetry((prev) => prev + 1)}
                            className="text-xs font-bold text-rose-700 underline cursor-pointer"
                          >
                            Coba Lagi
                          </button>
                        </div>
                      )}

                      {!loadingAvailability && availability && !availability.buka && (
                        <div className="p-5 rounded-2xl bg-amber-50/90 border border-amber-200 text-amber-950">
                          <div className="flex items-start gap-3.5">
                            <div className="w-10 h-10 rounded-xl bg-amber-100 border border-amber-300 flex items-center justify-center shrink-0 text-amber-700">
                              <CalendarOff className="w-5 h-5" />
                            </div>
                            <div className="flex-1">
                              <h4 className="text-sm font-bold text-amber-950">
                                {availability.alasan || 'Libur Operasional Servis'}
                              </h4>
                              <p className="text-xs text-amber-800 mt-1 leading-relaxed">
                                CV. Nara Teknindotama melayani operasional {operatingDaysText} ({operatingSettings.open} – {operatingSettings.close} WIB). Silakan pilih hari layanan aktif berikutnya.
                              </p>
                              <button
                                type="button"
                                onClick={() => setQuickDate(isDayClosed(getLocalDateStr(1)) ? 2 : 1)}
                                className="mt-3 inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold cursor-pointer"
                              >
                                <span>Pilih Hari Layanan Berikutnya</span>
                                <ArrowRight className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        </div>
                      )}

                      {!loadingAvailability && availability && availability.buka && (
                        <div className="space-y-4">
                          {(() => {
                            const slots = availability.slot || [];
                            const availableCount = slots.filter((s) => s.tersedia).length;
                            const morningSlots = slots.filter((s) => parseInt(s.jam.split(':')[0], 10) < 12);
                            const afternoonSlots = slots.filter((s) => parseInt(s.jam.split(':')[0], 10) >= 12);

                            if (availableCount === 0) {
                              return (
                                <div className="p-4 rounded-2xl bg-amber-50 border border-amber-200 text-amber-900 text-xs flex items-start gap-3">
                                  <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                                  <div>
                                    <p className="font-bold text-amber-950">Seluruh slot waktu untuk tanggal ini sudah penuh atau telah melewati batas jam operasional.</p>
                                    <p className="text-amber-800 mt-1">
                                      Pemesanan memerlukan minimal 60 menit sebelum jadwal dan pengerjaan selesai sebelum pukul 19:00 WIB.
                                    </p>
                                    <button
                                      type="button"
                                      onClick={() => setQuickDate(1)}
                                      className="mt-2.5 inline-flex items-center gap-1 text-xs font-bold text-blue-700 hover:underline cursor-pointer"
                                    >
                                      <span>Lihat Slot Waktu Besok</span>
                                      <ArrowRight className="w-3.5 h-3.5" />
                                    </button>
                                  </div>
                                </div>
                              );
                            }

                            return (
                              <>
                                {morningSlots.length > 0 && (
                                  <div>
                                    <div className="flex items-center gap-1.5 mb-2">
                                      <Sun className="w-3.5 h-3.5 text-amber-500" />
                                      <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                                        Slot Pagi (08:00 – 11:00 WIB)
                                      </span>
                                    </div>
                                    <div className="grid grid-cols-2 xs:grid-cols-3 sm:grid-cols-4 gap-2">
                                      {morningSlots.map((s) => {
                                        const isSelected = form.jam === s.jam;
                                        return (
                                          <button
                                            key={s.jam}
                                            type="button"
                                            disabled={!s.tersedia}
                                            title={s.alasan || `Pukul ${s.jam} WIB`}
                                            onClick={() => s.tersedia && setForm({ ...form, jam: s.jam })}
                                            className={cn(
                                              'py-2.5 px-2 rounded-xl text-xs font-bold border transition-all text-center flex flex-col items-center justify-center',
                                              !s.tersedia
                                                ? 'bg-slate-100/70 text-slate-500 border-slate-200 cursor-not-allowed opacity-55'
                                                : isSelected
                                                  ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-500/20 cursor-pointer'
                                                  : 'bg-white text-slate-700 border-slate-200 hover:border-sky-300 hover:bg-sky-50/50 cursor-pointer'
                                            )}
                                          >
                                            <span className={cn(!s.tersedia && 'line-through decoration-slate-400/60')}>
                                              {s.jam} WIB
                                            </span>
                                            <span
                                              className={cn(
                                                'text-[9px] mt-0.5',
                                                !s.tersedia
                                                  ? 'text-slate-500 font-normal'
                                                  : isSelected
                                                    ? 'text-sky-200 font-semibold'
                                                    : 'text-emerald-600 font-semibold'
                                              )}
                                            >
                                              {renderSlotBadge(s, isSelected)}
                                            </span>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}

                                {afternoonSlots.length > 0 && (
                                  <div>
                                    <div className="flex items-center gap-1.5 mb-2">
                                      <Sunset className="w-3.5 h-3.5 text-blue-500" />
                                      <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                                        Slot Siang & Sore (12:00 – 18:00 WIB)
                                      </span>
                                    </div>
                                    <div className="grid grid-cols-2 xs:grid-cols-3 sm:grid-cols-4 gap-2">
                                      {afternoonSlots.map((s) => {
                                        const isSelected = form.jam === s.jam;
                                        return (
                                          <button
                                            key={s.jam}
                                            type="button"
                                            disabled={!s.tersedia}
                                            title={s.alasan || `Pukul ${s.jam} WIB`}
                                            onClick={() => s.tersedia && setForm({ ...form, jam: s.jam })}
                                            className={cn(
                                              'py-2.5 px-2 rounded-xl text-xs font-bold border transition-all text-center flex flex-col items-center justify-center',
                                              !s.tersedia
                                                ? 'bg-slate-100/70 text-slate-500 border-slate-200 cursor-not-allowed opacity-55'
                                                : isSelected
                                                  ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-500/20 cursor-pointer'
                                                  : 'bg-white text-slate-700 border-slate-200 hover:border-sky-300 hover:bg-sky-50/50 cursor-pointer'
                                            )}
                                          >
                                            <span className={cn(!s.tersedia && 'line-through decoration-slate-400/60')}>
                                              {s.jam} WIB
                                            </span>
                                            <span
                                              className={cn(
                                                'text-[9px] mt-0.5',
                                                !s.tersedia
                                                  ? 'text-slate-500 font-normal'
                                                  : isSelected
                                                    ? 'text-sky-200 font-semibold'
                                                    : 'text-emerald-600 font-semibold'
                                              )}
                                            >
                                              {renderSlotBadge(s, isSelected)}
                                            </span>
                                          </button>
                                        );
                                      })}
                                    </div>
                                  </div>
                                )}
                              </>
                            );
                          })()}
                        </div>
                      )}

                      <div className="mt-4 p-3 bg-sky-50/80 rounded-xl border border-sky-100 flex items-center gap-2.5 text-xs text-slate-600">
                        <Clock className="w-4 h-4 text-blue-600 shrink-0" />
                        <span>
                          Jam operasional berakhir pukul 19:00 WIB. Slot pukul 18:00 WIB tersedia untuk layanan berdurasi ≤ 60 menit (1 unit).
                        </span>
                      </div>
                    </div>

                    <div className="pt-6 border-t border-slate-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handlePrev}
                        className="w-full sm:w-auto h-12 px-6 rounded-2xl border-slate-300 text-slate-700 font-bold text-sm cursor-pointer justify-center"
                      >
                        <ArrowLeft className="w-4 h-4 mr-1.5" />
                        <span>Kembali</span>
                      </Button>

                      <Button
                        type="button"
                        onClick={handleNext}
                        className="w-full sm:w-auto h-12 px-6 sm:px-8 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-lg shadow-blue-600/25 cursor-pointer flex items-center justify-center gap-2"
                      >
                        <span>Lanjut Isi Alamat</span>
                        <ArrowRight className="w-4 h-4" />
                      </Button>
                    </div>
                  </motion.div>
                )}

                {step === 3 && (
                  <motion.div
                    key="step-3"
                    initial={{ opacity: 0, x: -16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 16 }}
                    transition={{ duration: 0.22 }}
                    className="space-y-6"
                  >
                    <div>
                      <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                        Data Pemesan & Lokasi
                      </h2>
                    </div>

                    <div className="space-y-4">
                      <div>
                        <label htmlFor="booking-nama" className="text-xs font-bold text-slate-800 uppercase tracking-wider block mb-1.5">
                          Nama Lengkap Pemesan *
                        </label>
                        <div className="relative">
                          <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <Input
                            id="booking-nama"
                            name="nama"
                            value={form.nama}
                            onChange={handleChange}
                            placeholder="Contoh: Budi Santoso"
                            className="h-12 pl-10 rounded-xl text-sm border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-blue-500"
                            autoComplete="name"
                          />
                        </div>
                      </div>

                      <div>
                        <label htmlFor="booking-kontak" className="text-xs font-bold text-slate-800 uppercase tracking-wider block mb-1.5">
                          Nomor WhatsApp Aktif *
                        </label>
                        <div className="relative">
                          <Phone className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                          <Input
                            id="booking-kontak"
                            name="kontak"
                            value={form.kontak}
                            onChange={handleChange}
                            placeholder="Contoh: 081234567890"
                            type="tel"
                            className="h-12 pl-10 rounded-xl text-sm border-slate-200 bg-slate-50 focus:bg-white focus:ring-2 focus:ring-blue-500 font-mono"
                            autoComplete="tel"
                          />
                        </div>
                      </div>

                      <AddressSelector
                        value={form.alamat}
                        onChange={(assembled) => {
                          setForm((prev) => ({ ...prev, alamat: assembled }));
                          if (assembled.trim() && error.includes('Alamat')) {
                            setError('');
                          }
                        }}
                        required={true}
                      />

                      <div>
                        <label htmlFor="booking-keluhan" className="text-xs font-bold text-slate-800 uppercase tracking-wider block mb-1.5">
                          Catatan Keluhan AC (Opsional)
                        </label>
                        <textarea
                          id="booking-keluhan"
                          name="keluhan"
                          value={form.keluhan}
                          onChange={handleChange}
                          rows={2}
                          placeholder="Jelaskan kendala AC Anda..."
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-sm focus:bg-white focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
                        />

                        <div className="flex flex-wrap gap-1.5 mt-2">
                          {complaintTags.map((tag) => (
                            <button
                              key={tag}
                              type="button"
                              onClick={() => {
                                handleAddComplaint(tag);
                                fetchAiCostEstimate(form.keluhan ? `${form.keluhan}, ${tag}` : tag);
                              }}
                              className="text-xs font-semibold text-slate-600 bg-slate-100 hover:bg-blue-50 hover:text-blue-600 px-2.5 py-1 rounded-lg border border-slate-200/80 cursor-pointer"
                            >
                              + {tag}
                            </button>
                          ))}
                        </div>

                        {/* AI Cost Estimation by Data Science Team (A26-CS054) */}
                        <div className="mt-4 p-4 rounded-2xl bg-sky-50/70 border border-sky-200/80 shadow-xs">
                          <div className="flex items-center justify-between gap-2 mb-2">
                            <div className="flex items-center gap-2 text-slate-900 font-bold text-xs">
                              <Calculator className="w-4 h-4 text-blue-600 shrink-0" />
                              <span>Estimasi Total Biaya Penanganan (AI)</span>
                            </div>
                            {aiCostEstimate && (
                              <button
                                type="button"
                                onClick={() => fetchAiCostEstimate()}
                                className="text-[11px] font-semibold text-blue-700 hover:text-blue-800 underline cursor-pointer"
                              >
                                {loadingAiCost ? 'Menghitung...' : 'Hitung Ulang'}
                              </button>
                            )}
                          </div>
                          {aiCostEstimate ? (
                            <div className="space-y-1.5">
                              {aiCostEstimate.kategori_terdeteksi && (
                                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-600">
                                  <span>Kategori Analisa:</span>
                                  <span className="font-semibold text-slate-800 bg-white px-2 py-0.5 rounded-md border border-sky-200/80">
                                    {aiCostEstimate.kategori_terdeteksi}
                                  </span>
                                </div>
                              )}
                              <div className="flex items-baseline justify-between pt-1 gap-2">
                                <span className="text-xs text-slate-600 font-medium">Perkiraan Total Lapangan:</span>
                                <span className="text-sm font-black text-blue-700 font-mono">
                                  Rp {aiCostEstimate.lower_bound?.toLocaleString('id-ID')} - Rp {aiCostEstimate.upper_bound?.toLocaleString('id-ID')}
                                </span>
                              </div>
                              <p className="text-[11px] text-slate-600 leading-snug">
                                {aiCostEstimate.disclaimer}
                              </p>
                            </div>
                          ) : (
                            <div className="space-y-2">
                              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs text-slate-600">
                                <span>Ingin perkiraan biaya tambahan berdasarkan keluhan AC?</span>
                                <Button
                                  type="button"
                                  variant="outline"
                                  onClick={() => fetchAiCostEstimate()}
                                  className="h-8 px-3.5 text-xs font-bold bg-white text-blue-700 border-blue-200 hover:bg-blue-50 shrink-0"
                                >
                                  {loadingAiCost ? 'Memproses...' : 'Cek Estimasi AI'}
                                </Button>
                              </div>
                              {aiCostError && (
                                <p className="text-[11px] font-medium text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                                  {aiCostError}
                                </p>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="pt-6 border-t border-slate-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handlePrev}
                        className="w-full sm:w-auto h-12 px-6 rounded-2xl border-slate-300 text-slate-700 font-bold text-sm cursor-pointer justify-center"
                      >
                        <ArrowLeft className="w-4 h-4 mr-1.5" />
                        <span>Kembali</span>
                      </Button>

                      <Button
                        type="button"
                        onClick={handleNext}
                        className="w-full sm:w-auto h-12 px-5 sm:px-8 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-sm shadow-lg shadow-blue-600/25 cursor-pointer flex items-center justify-center gap-1.5 sm:gap-2"
                      >
                        <span>Cek Ringkasan</span>
                        <ArrowRight className="w-4 h-4 shrink-0" />
                      </Button>
                    </div>
                  </motion.div>
                )}

                {step === 4 && (
                  <motion.div
                    key="step-4"
                    initial={{ opacity: 0, x: -16 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, x: 16 }}
                    transition={{ duration: 0.22 }}
                    className="space-y-6"
                  >
                    <div>
                      <h2 className="text-2xl sm:text-3xl font-black text-slate-900 tracking-tight">
                        Konfirmasi Pesanan
                      </h2>
                    </div>

                    <div className="bg-sky-50/50 border border-sky-100 rounded-2xl p-5 space-y-4">
                      <div className="pb-3 border-b border-sky-100">
                        <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block mb-2">Paket Layanan Dipilih:</span>
                        <div className="space-y-1.5">
                          {calculation.items.map((it, idx) => (
                            <div key={idx} className="flex items-center justify-between text-xs">
                              <span className="font-bold text-slate-900">{it.nama}</span>
                              <span className="font-mono text-slate-600 font-semibold">{it.units} Unit × Rp {it.hargaSatuan.toLocaleString('id-ID')}</span>
                            </div>
                          ))}
                          <div className="text-right pt-1">
                            <span className="text-xs text-blue-600 font-bold font-mono">Total {calculation.totalUnits} Unit AC</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pb-3 border-b border-sky-100">
                        <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Jadwal Servis:</span>
                        <div className="text-right">
                          <span className="font-bold text-slate-900 text-sm block">{formatIndoDate(form.tanggal)}</span>
                          <span className="text-xs text-slate-500 font-semibold">Pukul {form.jam} WIB (±{calculation.estDuration} menit)</span>
                        </div>
                      </div>

                      <div className="flex items-center justify-between pb-3 border-b border-sky-100">
                        <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Pemesan & WA:</span>
                        <div className="text-right">
                          <span className="font-bold text-slate-900 text-sm block">{form.nama}</span>
                          <span className="text-xs text-slate-500 font-mono">{form.kontak}</span>
                        </div>
                      </div>

                      <div>
                        <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block mb-1">Alamat Tujuan:</span>
                        <p className="text-xs font-semibold text-slate-800 leading-relaxed bg-white p-3 rounded-xl border border-sky-100">
                          {form.alamat}
                        </p>
                      </div>

                      {form.keluhan && (
                        <div>
                          <span className="text-xs font-bold text-slate-500 uppercase tracking-wider block mb-1">Keluhan / Catatan:</span>
                          <p className="text-xs text-slate-600 bg-white p-2.5 rounded-xl border border-sky-100">
                            {form.keluhan}
                          </p>
                        </div>
                      )}

                      {aiCostEstimate && (
                        <div className="pt-2 border-t border-sky-100 flex items-center justify-between text-xs">
                          <span className="font-bold text-slate-800 flex items-center gap-1.5">
                            <Calculator className="w-3.5 h-3.5 text-blue-600" />
                            <span>Rentang Estimasi Keluhan:</span>
                          </span>
                          <span className="font-extrabold text-blue-700 font-mono">
                            Rp {aiCostEstimate.lower_bound?.toLocaleString('id-ID')} - Rp {aiCostEstimate.upper_bound?.toLocaleString('id-ID')}
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Pemilihan Metode Pembayaran */}
                    <div className="bg-white border border-slate-200/90 rounded-2xl p-4 sm:p-5 shadow-xs space-y-3.5">
                      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-2 border-b border-slate-100">
                        <div className="flex items-center gap-2">
                          <CreditCard className="w-4 h-4 text-blue-600" />
                          <h3 className="text-sm font-black text-slate-900">Pilih Metode Pembayaran</h3>
                        </div>
                        <span className="self-start sm:self-auto text-[11px] font-bold px-2.5 py-1 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1">
                          <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                          <span>Bayar Setelah Selesai</span>
                        </span>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        {/* Option 1: Transfer Bank */}
                        <div
                          onClick={() => setForm(prev => ({ ...prev, metode_pembayaran: 'transfer' }))}
                          className={cn(
                            "relative p-3.5 rounded-2xl border-2 transition-all cursor-pointer flex items-center justify-between gap-2.5 select-none",
                            form.metode_pembayaran === 'transfer'
                              ? "border-blue-600 bg-blue-50/40 shadow-xs ring-2 ring-blue-500/10"
                              : "border-slate-200 hover:border-slate-300 hover:bg-slate-50/50 bg-white"
                          )}
                        >
                          <div className="flex items-center gap-2.5">
                            <div className={cn(
                              "w-8 h-8 rounded-xl flex items-center justify-center font-bold transition-colors shrink-0",
                              form.metode_pembayaran === 'transfer' ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600"
                            )}>
                              <CreditCard className="w-4 h-4" />
                            </div>
                            <span className="font-black text-slate-900 text-xs">Transfer Bank</span>
                          </div>
                          <div className={cn(
                            "w-4 h-4 rounded-full flex items-center justify-center border transition-all shrink-0",
                            form.metode_pembayaran === 'transfer' ? "bg-blue-600 border-blue-600 text-white" : "border-slate-300 bg-white"
                          )}>
                            {form.metode_pembayaran === 'transfer' && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </div>
                        </div>

                        {/* Option 2: QRIS */}
                        <div
                          onClick={() => setForm(prev => ({ ...prev, metode_pembayaran: 'qris' }))}
                          className={cn(
                            "relative p-3.5 rounded-2xl border-2 transition-all cursor-pointer flex items-center justify-between gap-2.5 select-none",
                            form.metode_pembayaran === 'qris'
                              ? "border-blue-600 bg-blue-50/40 shadow-xs ring-2 ring-blue-500/10"
                              : "border-slate-200 hover:border-slate-300 hover:bg-slate-50/50 bg-white"
                          )}
                        >
                          <div className="flex items-center gap-2.5">
                            <div className={cn(
                              "w-8 h-8 rounded-xl flex items-center justify-center font-bold transition-colors shrink-0",
                              form.metode_pembayaran === 'qris' ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600"
                            )}>
                              <QrCode className="w-4 h-4" />
                            </div>
                            <span className="font-black text-slate-900 text-xs">QRIS</span>
                          </div>
                          <div className={cn(
                            "w-4 h-4 rounded-full flex items-center justify-center border transition-all shrink-0",
                            form.metode_pembayaran === 'qris' ? "bg-blue-600 border-blue-600 text-white" : "border-slate-300 bg-white"
                          )}>
                            {form.metode_pembayaran === 'qris' && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </div>
                        </div>

                        {/* Option 3: Tunai (Cash) */}
                        <div
                          onClick={() => setForm(prev => ({ ...prev, metode_pembayaran: 'cash' }))}
                          className={cn(
                            "relative p-3.5 rounded-2xl border-2 transition-all cursor-pointer flex items-center justify-between gap-2.5 select-none",
                            form.metode_pembayaran === 'cash'
                              ? "border-blue-600 bg-blue-50/40 shadow-xs ring-2 ring-blue-500/10"
                              : "border-slate-200 hover:border-slate-300 hover:bg-slate-50/50 bg-white"
                          )}
                        >
                          <div className="flex items-center gap-2.5">
                            <div className={cn(
                              "w-8 h-8 rounded-xl flex items-center justify-center font-bold transition-colors shrink-0",
                              form.metode_pembayaran === 'cash' ? "bg-blue-600 text-white" : "bg-slate-100 text-slate-600"
                            )}>
                              <Banknote className="w-4 h-4" />
                            </div>
                            <span className="font-black text-slate-900 text-xs">Tunai di Tempat</span>
                          </div>
                          <div className={cn(
                            "w-4 h-4 rounded-full flex items-center justify-center border transition-all shrink-0",
                            form.metode_pembayaran === 'cash' ? "bg-blue-600 border-blue-600 text-white" : "border-slate-300 bg-white"
                          )}>
                            {form.metode_pembayaran === 'cash' && <Check className="w-2.5 h-2.5 stroke-[3]" />}
                          </div>
                        </div>
                      </div>

                      {/* Penjelasan ringkas sesuai opsi yang dipilih */}
                      <div className="p-3 bg-slate-50 rounded-xl border border-slate-100 text-xs text-slate-600 leading-relaxed">
                        {form.metode_pembayaran === 'transfer' && (
                          <span>
                            <strong>Transfer Bank:</strong> Rekening resmi BCA & Mandiri a.n. <strong>CV. Nara Teknindotama</strong> tercantum pada invoice.
                          </span>
                        )}
                        {form.metode_pembayaran === 'qris' && (
                          <span>
                            <strong>QRIS:</strong> QR Code resmi terbit pada e-invoice setelah pengerjaan selesai.
                          </span>
                        )}
                        {form.metode_pembayaran === 'cash' && (
                          <span>
                            <strong>Tunai di Tempat:</strong> Pembayaran diserahkan langsung kepada teknisi setelah servis selesai.
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="pt-6 border-t border-slate-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-3">
                      <Button
                        type="button"
                        variant="outline"
                        onClick={handlePrev}
                        disabled={isSubmitting}
                        className="w-full sm:w-auto h-12 px-5 sm:px-6 rounded-2xl border-slate-300 text-slate-700 font-bold text-sm cursor-pointer justify-center"
                      >
                        <ArrowLeft className="w-4 h-4 mr-1.5" />
                        <span>Ubah Data</span>
                      </Button>

                      <Button
                        type="button"
                        onClick={handleSubmit}
                        disabled={isSubmitting}
                        className="w-full sm:w-auto h-12 px-6 sm:px-8 rounded-2xl bg-blue-600 hover:bg-blue-700 text-white font-extrabold text-sm shadow-xl shadow-blue-600/25 cursor-pointer flex items-center justify-center gap-2"
                      >
                        {isSubmitting ? (
                          <>
                            <Loader2 className="w-4 h-4 animate-spin" />
                            <span>Memproses Booking...</span>
                          </>
                        ) : (
                          <>
                            <CheckCircle2 className="w-4 h-4" />
                            <span>Konfirmasi & Buat Pesanan</span>
                          </>
                        )}
                      </Button>
                    </div>

                    <p className="text-center text-xs text-slate-500 mt-4">
                      Dengan membuat pesanan, Anda menyetujui{' '}
                      <Link to="/terms-conditions" className="text-blue-600 underline hover:text-blue-700">
                        Syarat &amp; Ketentuan Layanan
                      </Link>{' '}
                      serta{' '}
                      <Link to="/privacy-policy" className="text-blue-600 underline hover:text-blue-700">
                        Kebijakan Privasi
                      </Link>{' '}
                      NARA AC.
                    </p>
                  </motion.div>
                )}
              </AnimatePresence>
            </div>

            <div className="lg:col-span-5 sticky top-24">
              <div className="bg-white rounded-3xl border border-sky-100 shadow-xl shadow-blue-900/5 p-6 relative overflow-hidden">
                <div className="absolute top-0 inset-x-0 h-1.5 bg-gradient-to-r from-blue-600 to-sky-500" />

                <h3 className="font-extrabold text-slate-900 text-base mb-4 flex items-center gap-2">
                  <FileText className="w-4 h-4 text-blue-600" />
                  <span>Ringkasan Estimasi Biaya</span>
                </h3>

                {selectedService ? (
                  <div className="space-y-4">
                    <div className="p-3.5 rounded-2xl bg-sky-50/70 border border-sky-100 space-y-2">
                      {calculation.items.map((it, idx) => (
                        <div key={idx} className="flex justify-between items-start">
                          <div>
                            <p className="font-bold text-slate-900 text-sm">{it.nama}</p>
                            <p className="text-xs text-slate-500 font-medium mt-0.5">
                              Rp {it.hargaSatuan.toLocaleString('id-ID')} × {it.units} Unit
                            </p>
                          </div>
                          <span className="text-xs font-bold text-blue-700 font-mono">
                            Rp {it.subtotal.toLocaleString('id-ID')}
                          </span>
                        </div>
                      ))}
                    </div>

                    <div className="space-y-2.5 text-xs pt-2">
                      <div className="flex justify-between text-slate-600">
                        <span>Subtotal Jasa ({calculation.totalUnits} Unit):</span>
                        <span className="font-semibold font-mono text-slate-900">
                          Rp {calculation.subtotal.toLocaleString('id-ID')}
                        </span>
                      </div>

                      {calculation.discount > 0 && (
                        <div className="flex justify-between text-emerald-700 bg-emerald-50 px-2.5 py-1 rounded-lg border border-emerald-200">
                          <span className="font-bold flex items-center gap-1">
                            <Percent className="w-3.5 h-3.5" />
                            {calculation.discountLabel || 'Diskon:'}
                          </span>
                          <span className="font-bold font-mono">
                            -Rp {calculation.discount.toLocaleString('id-ID')}
                          </span>
                        </div>
                      )}

                      <div className="pt-3 border-t border-slate-100 flex items-baseline justify-between">
                        <span className="text-xs font-bold uppercase text-slate-500 tracking-wider">
                          Total Estimasi
                        </span>
                        <div className="text-right">
                          <span className="text-2xl font-black text-blue-700 font-mono tracking-tight">
                            Rp {calculation.total.toLocaleString('id-ID')}
                          </span>
                        </div>
                      </div>
                    </div>

                    <div className="pt-4 border-t border-slate-100 space-y-2 text-xs text-slate-600">
                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-slate-500">
                          <Clock className="w-3.5 h-3.5 text-blue-500" />
                          Estimasi Durasi:
                        </span>
                        <span className="font-bold text-slate-800">± {calculation.estDuration} Menit</span>
                      </div>

                      <div className="flex items-center justify-between">
                        <span className="flex items-center gap-1.5 text-slate-500">
                          <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                          Garansi Resmi:
                        </span>
                        <span className="font-bold text-emerald-700">{calculation.warranty}</span>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="py-8 text-center text-slate-500 text-xs">
                    Pilih paket layanan pada kolom kiri untuk melihat rincian biaya.
                  </div>
                )}

                <div className="mt-6 pt-4 border-t border-slate-100 flex items-center justify-between text-xs text-slate-500">
                  <span className="flex items-center gap-1.5 font-medium">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" />
                    Teknisi Internal CV. Nara
                  </span>
                  <a
                    href={buildWhatsAppUrl(whatsappNumber, 'Halo NARA AC, saya butuh bantuan booking')}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-blue-600 hover:underline font-bold flex items-center gap-1"
                  >
                    <span>Bantuan CS</span>
                  </a>
                </div>
              </div>
            </div>
          </div>
        )}
      </main>

      <Footer />

      {isInvoiceModalOpen && successData && typeof document !== 'undefined' && createPortal(
        <div
          id="invoice-print-portal"
          className="invoice-modal-backdrop fixed inset-0 z-50 overflow-y-auto bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4 sm:p-6 print:static print:p-0 print:m-0 print:bg-white print:overflow-visible print:block print:w-full print:h-auto"
          onClick={(e) => { if (e.target === e.currentTarget) setIsInvoiceModalOpen(false); }}
        >
          <motion.div
            initial={{ opacity: 0, scale: 0.96 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.96 }}
            className="invoice-modal-card bg-white w-full max-w-4xl rounded-3xl shadow-2xl border border-slate-200 overflow-hidden flex flex-col max-h-[90vh] print:max-w-none print:w-full print:rounded-none print:shadow-none print:border-none print:max-h-none print:h-auto print:overflow-visible print:block"
            ref={invoiceModalRef}
            tabIndex={-1}
          >
            <div className="p-3 sm:p-4 bg-gradient-to-r from-blue-600 to-blue-700 text-white flex flex-wrap sm:flex-nowrap items-center justify-between gap-2.5 print:hidden">
              <span className="text-xs font-bold text-white flex items-center gap-1.5 truncate">
                <FileText className="w-4 h-4 text-sky-200 shrink-0" />
                <span className="truncate">E-Invoice Resmi NARA AC</span>
              </span>

              <div className="flex items-center gap-2 shrink-0 ml-auto">
                <Button
                  size="sm"
                  onClick={() => {
                    const origTitle = document.title;
                    document.title = `Invoice_${successData?.kode_booking || successData?.data?.kode_booking || 'NARA'}_CV_Nara_Teknindotama`;
                    window.print();
                    setTimeout(() => { document.title = origTitle; }, 1000);
                  }}
                  className="h-8 px-2.5 sm:px-3 rounded-lg bg-white text-blue-700 hover:bg-blue-50 font-bold text-xs flex items-center gap-1 sm:gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" />
                  <span>Cetak PDF</span>
                </Button>

                <button
                  type="button"
                  onClick={() => setIsInvoiceModalOpen(false)}
                  className="w-8 h-8 rounded-lg hover:bg-white/15 text-white flex items-center justify-center cursor-pointer"
                  aria-label="Tutup modal"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <OfficialInvoicePaper
              booking={{
                ...successData,
                id: successData?.id || successData?.data?.id,
                kode_booking: successData?.kode_booking || successData?.data?.kode_booking || 'AC-XXXX',
                items: successData?.items || calculation.items,
                layanan: selectedService?.nama_layanan || successData?.layanan?.nama || successData?.layanan || 'Cuci AC Standard',
                customer_nama: form.nama,
                kontak: form.kontak,
                alamat: form.alamat,
                keluhan: form.keluhan,
                jadwal_mulai: `${form.tanggal}T${form.jam}:00+07:00`,
                harga: calculation.basePrice,
                jumlah_unit: calculation.totalUnits || form.jumlah_unit,
                total: calculation.total,
                discount: calculation.discount,
              }}
            />
          </motion.div>
        </div>,
        document.body
      )}

      <AnimatePresence>
        {showRestoreDraft && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
          >
            <motion.div
              initial={{ scale: 0.95, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.95, opacity: 0 }}
              className="bg-white rounded-3xl p-6 max-w-md w-full shadow-2xl border border-slate-200"
            >
              <div className="flex items-start gap-4 mb-4">
                <div className="w-12 h-12 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center shrink-0">
                  <History className="w-6 h-6" />
                </div>
                <div>
                  <h3 className="text-xl font-black text-slate-900 tracking-tight mb-1">Data Tersimpan</h3>
                  <p className="text-sm text-slate-600">
                    Kami menemukan data booking yang disimpan sementara. Apakah Anda ingin melanjutkan dari data tersebut?
                  </p>
                </div>
              </div>

              <div className="flex gap-3 justify-end">
                <Button
                  variant="outline"
                  onClick={discardDraft}
                  className="rounded-xl border-slate-200 text-slate-700 hover:bg-slate-100 text-xs font-bold"
                >
                  Buang & Mulai Baru
                </Button>
                <Button
                  onClick={restoreDraft}
                  className="rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold"
                >
                  Lanjutkan Draft
                </Button>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      <ScrollToTopButton />
    </div>
  );
}
