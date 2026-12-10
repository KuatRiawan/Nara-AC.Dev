import { useState, useMemo, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Calculator, Clock, ShieldCheck, ArrowRight, Check, Sparkles } from 'lucide-react';
import { Button } from '../ui/button';
import api from '../../api';

const SERVICE_TO_AI_PARAMS = {
  standard: { keluhan_utama: 'Cuci Rutin / Berdebu', usia_ac_tahun: 2 },
  foam: { keluhan_utama: 'Cuci Rutin / Berdebu', usia_ac_tahun: 4 },
  semioh: { keluhan_utama: 'Bocor Air / Menetes', usia_ac_tahun: 5 },
  overhaul: { keluhan_utama: 'AC Mati Total / Error', usia_ac_tahun: 7 },
};

export default function EstimatorCard({ services = [] }) {
  const navigate = useNavigate();
  const [unitCount, setUnitCount] = useState(2);
  const [selectedService, setSelectedService] = useState('semioh'); // 'standard' | 'foam' | 'semioh' | 'overhaul'
  const [aiEstimate, setAiEstimate] = useState(null);

  useEffect(() => {
    let active = true;
    const params = SERVICE_TO_AI_PARAMS[selectedService] || SERVICE_TO_AI_PARAMS.semioh;
    api.post('/ai/estimate', {
      tipe_customer: 'Rumah Tangga',
      tipe_ac: 'Split Standard',
      kapasitas_pk: 1.0,
      usia_ac_tahun: params.usia_ac_tahun,
      keluhan_utama: params.keluhan_utama,
      penggantian_sparepart: 0,
      freon_ditambahkan: 0,
    }).then((res) => {
      if (!active) return;
      const d = res?.data || res;
      if (d && d.estimasi_rentang_biaya) {
        setAiEstimate(d);
      }
    }).catch(() => {
      if (active) setAiEstimate(null);
    });
    return () => { active = false; };
  }, [selectedService]);

  const serviceOptions = useMemo(() => {
    const list = Array.isArray(services) ? services : [];
    const std = list.find(s => s.kode === 'SRV-CUCI-01' || (s.nama_layanan || '').toLowerCase().includes('standard') || s.id === 1);
    const foam = list.find(s => s.kode === 'SRV-CUCI-051-RMH-FOAM' || (s.nama_layanan || '').toLowerCase().includes('foam') || s.id === 44);
    const cr = list.find(s => s.kode === 'SRV-CUCI-CORE' || ((s.nama_layanan || '').toLowerCase().includes('semi') && (s.nama_layanan || '').toLowerCase().includes('overhaul')) || s.id === 4);
    const cf = list.find(s => s.kode === 'SRV-CUCI-FREON' || ((s.nama_layanan || '').toLowerCase().includes('overhaul') && !(s.nama_layanan || '').toLowerCase().includes('semi')) || s.id === 5);

    return {
      standard: {
        id: 'standard',
        tierKey: 'biasa',
        serviceId: std?.id || 1,
        name: 'Cuci AC Standard',
        badge: 'Rutin',
        basePrice: std?.harga !== undefined ? Number(std.harga) : 75000,
        durationPerUnit: std?.durasi_menit !== undefined ? Number(std.durasi_menit) : 60,
        warranty: '14 Hari',
        desc: 'Pembersihan filter & evaporator ringan',
      },
      foam: {
        id: 'foam',
        tierKey: 'foam',
        serviceId: foam?.id || 44,
        name: 'Cuci Foam / Sabun',
        badge: 'Chemical Foam',
        basePrice: foam?.harga !== undefined ? Number(foam.harga) : 115000,
        durationPerUnit: foam?.durasi_menit !== undefined ? Number(foam.durasi_menit) : 75,
        warranty: '14 Hari',
        desc: 'Chemical foaming agent rontokkan lendir & kerak',
      },
      semioh: {
        id: 'semioh',
        tierKey: 'semioh',
        serviceId: cr?.id || 4,
        name: 'Cuci Semi Overhaul',
        badge: 'Paling Diminati',
        basePrice: cr?.harga !== undefined ? Number(cr.harga) : 200000,
        durationPerUnit: cr?.durasi_menit !== undefined ? Number(cr.durasi_menit) : 90,
        warranty: '30 Hari',
        desc: 'Bongkar blower, talang air & tuntas bocor air',
      },
      overhaul: {
        id: 'overhaul',
        tierKey: 'overhaul',
        serviceId: cf?.id || 5,
        name: 'Cuci Overhaul Total',
        badge: 'Restorasi Total',
        basePrice: cf?.harga !== undefined ? Number(cf.harga) : 350000,
        durationPerUnit: cf?.durasi_menit !== undefined ? Number(cf.durasi_menit) : 120,
        warranty: '45 Hari',
        desc: 'Bongkar total & perendaman chemical soak menyeluruh',
      },
    };
  }, [services]);

  const calculation = useMemo(() => {
    const s = serviceOptions[selectedService] || serviceOptions.semioh;
    const subtotal = s.basePrice * unitCount;
    const total = subtotal;
    const estTime = Math.round((s.durationPerUnit * unitCount) * (unitCount > 1 ? 0.85 : 1));

    return {
      subtotal,
      memberDiscount: 0,
      total,
      estTime,
      serviceName: s.name,
      warranty: s.warranty,
    };
  }, [selectedService, unitCount, serviceOptions]);

  const handleBookingRedirect = () => {
    const s = serviceOptions[selectedService] || serviceOptions.semioh;
    navigate(`/booking?kategori=cuci&tier=${s.tierKey}&layanan=${s.serviceId}&units=${unitCount}`);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 20 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, delay: 0.1 }}
      className="relative"
    >
      <motion.div
        animate={{
          opacity: [0.3, 0.55, 0.3],
          scale: [0.98, 1.02, 0.98],
        }}
        transition={{ duration: 6, repeat: Infinity, ease: 'easeInOut' }}
        className="absolute -inset-2 bg-gradient-to-r from-blue-400/40 via-sky-300/40 to-cyan-400/40 rounded-3xl blur-2xl pointer-events-none"
      />

      <div className="relative bg-white/95 backdrop-blur-2xl p-6 sm:p-7 rounded-3xl border border-sky-100 shadow-2xl shadow-blue-900/10 text-left">
        
        <div className="flex items-center gap-2.5 mb-6">
          <div className="w-10 h-10 rounded-2xl bg-blue-50 text-blue-600 flex items-center justify-center">
            <Calculator className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-lg font-black text-slate-900 tracking-tight">Kalkulator Estimasi</h3>
            <p className="text-xs text-slate-500 mt-0.5">Hitung biaya & waktu servis AC Anda</p>
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <div role="group" aria-labelledby="estimator-unit-count-label" className="flex items-center justify-between mb-2">
              <label id="estimator-unit-count-label" className="text-xs font-bold text-slate-700 uppercase tracking-wider">
                Jumlah Unit AC
              </label>
              <span className="text-xs font-bold text-blue-600 bg-blue-50 px-2 py-0.5 rounded-md">
                {unitCount} Unit Terpilih
              </span>
            </div>
            <div className="grid grid-cols-4 gap-2">
              {[1, 2, 3, 4].map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => setUnitCount(num)}
                  className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer text-center ${
                    unitCount === num
                      ? 'bg-blue-600 text-white border-blue-600 shadow-md shadow-blue-500/20'
                      : 'bg-sky-50/60 text-slate-700 border-sky-100 hover:bg-sky-100/60'
                  }`}
                >
                  {num} {num === 4 ? 'Unit+' : 'Unit'}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label id="estimator-service-label" className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-2">
              Pilih Paket Servis
            </label>
            <div className="space-y-2">
              {Object.values(serviceOptions).map((opt) => {
                const isSelected = selectedService === opt.id;
                return (
                  <div
                    key={opt.id}
                    onClick={() => setSelectedService(opt.id)}
                    className={`p-3 rounded-xl border transition-all cursor-pointer flex items-center justify-between ${
                      isSelected
                        ? 'bg-blue-50/80 border-blue-500 shadow-xs'
                        : 'bg-white border-sky-100 hover:border-sky-300'
                    }`}
                  >
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`w-4 h-4 rounded-full border flex items-center justify-center ${
                          isSelected
                            ? 'border-blue-600 bg-blue-600 text-white'
                            : 'border-slate-300 bg-white'
                        }`}
                      >
                        {isSelected && <Check className="w-3 h-3 stroke-[3]" />}
                      </div>
                      <div>
                        <p className="text-xs font-bold text-slate-900 flex items-center gap-1.5">
                          {opt.name}
                          <span className="text-xs font-bold text-blue-600 bg-sky-100 px-1.5 py-0.2 rounded">
                            {opt.badge}
                          </span>
                        </p>
                        <p className="text-xs text-slate-500">{opt.desc}</p>
                      </div>
                    </div>
                    <span className="text-xs font-extrabold text-slate-900 font-mono">
                      Rp {(opt.basePrice / 1000).toLocaleString('id-ID')}k
                      <span className="text-xs font-normal text-slate-500">/unit</span>
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          <motion.div
            layout
            className="bg-gradient-to-br from-sky-50 to-blue-50/70 p-4 rounded-2xl border border-sky-200/80 mt-4 space-y-2.5"
          >
            <div className="flex items-center justify-between text-xs text-slate-600">
              <span className="flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-blue-600" />
                Estimasi Pengerjaan:
              </span>
              <span className="font-bold text-slate-800">± {calculation.estTime} Menit</span>
            </div>

            {aiEstimate && (
              <div className="flex items-center justify-between text-[11px] text-indigo-700 bg-indigo-50/80 px-2.5 py-1.5 rounded-lg border border-indigo-200/70">
                <span className="font-semibold flex items-center gap-1">
                  <Sparkles className="w-3 h-3 text-indigo-600" />
                  Prediksi AI /unit:
                </span>
                <span className="font-bold">
                  {aiEstimate.estimasi_rentang_biaya} · {aiEstimate.rentang_durasi_menit}
                </span>
              </div>
            )}

            <div className="flex items-center justify-between text-xs text-slate-600">
              <span className="flex items-center gap-1">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-600" />
                Garansi Resmi:
              </span>
              <span className="font-bold text-emerald-700">{calculation.warranty} Penuh</span>
            </div>

            <div className="flex items-center justify-between text-xs text-blue-700 bg-blue-50/80 px-2.5 py-1.5 rounded-lg border border-blue-200/80">
              <span className="font-semibold flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-blue-600" />
                Standar Layanan:
              </span>
              <span className="font-bold">Teknisi Tersertifikasi &amp; SOP Presisi</span>
            </div>

            <div className="pt-2 border-t border-sky-200 flex items-center justify-between">
              <div>
                <span className="text-xs font-bold uppercase text-slate-500 tracking-wider">
                  Total Estimasi Biaya
                </span>
                <p className="text-xl sm:text-2xl font-black text-blue-700 font-mono">
                  Rp {calculation.total.toLocaleString('id-ID')}
                </p>
              </div>
              <Button
                onClick={handleBookingRedirect}
                className="bg-blue-600 hover:bg-blue-700 text-white font-bold h-11 px-5 rounded-xl text-xs sm:text-sm shadow-md shadow-blue-500/25 transition-all cursor-pointer flex items-center gap-1.5 group"
              >
                <span>Pesan Paket Ini</span>
                <ArrowRight className="w-4 h-4 group-hover:translate-x-1 transition-transform" />
              </Button>
            </div>
          </motion.div>
        </div>

      </div>
    </motion.div>
  );
}
