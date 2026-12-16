import { useState, useEffect, useContext, useRef, useCallback, lazy, Suspense } from 'react';
import { useNavigate, Routes, Route, useLocation, Navigate } from 'react-router-dom';
import axios from 'axios';
import api from '../api';
import { AuthContext } from '../AuthContext';

import { Bell, X } from 'lucide-react';
import { useToast } from '../components/ui/toast';
import { getErrorMessage } from '../utils/errors';
import DashboardLayout from '../components/layout/DashboardLayout';

const AdminHome = lazy(() => import('./admin/AdminHome'));
const AdminCustomers = lazy(() => import('./admin/AdminCustomers'));
const AdminACUnits = lazy(() => import('./admin/AdminACUnits'));
const AdminTechnicians = lazy(() => import('./admin/AdminTechnicians'));
const AdminSchedule = lazy(() => import('./admin/AdminSchedule'));
const AdminBookings = lazy(() => import('./admin/AdminBookings'));
const AdminInventory = lazy(() => import('./admin/AdminInventory'));
const AdminReports = lazy(() => import('./admin/AdminReports'));
const AdminNotifications = lazy(() => import('./admin/AdminNotifications'));
const AdminInvoices = lazy(() => import('./admin/AdminInvoices'));
const AdminFeedback = lazy(() => import('./admin/AdminFeedback'));
const AdminServices = lazy(() => import('./admin/AdminServices'));
const AdminAnalytics = lazy(() => import('./admin/AdminAnalytics'));
const AdminSettings = lazy(() => import('./admin/AdminSettings'));
const AdminClaims = lazy(() => import('./admin/AdminClaims'));
const AdminWhatsApp = lazy(() => import('./admin/AdminWhatsApp'));

export default function AdminDashboard() {
  const { error: showError, success: showSuccess } = useToast();
  const { user, loading: authLoading } = useContext(AuthContext);
  const navigate = useNavigate();
  const location = useLocation();
  const [bookings, setBookings] = useState([]);
  const [technicians, setTechnicians] = useState([]);
  const [loading, setLoading] = useState(true);
  const [isNotifOpen, setIsNotifOpen] = useState(false);
  const [unreadNotifs, setUnreadNotifs] = useState(0);

  const isMountedRef = useRef(true);
  const abortControllerRef = useRef(null);
  const prevNotifsRef = useRef(null);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
    };
  }, []);

  const fetchUnreadNotifs = useCallback(async () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    try {
      const res = await api.get('/admin/notifications?unread=true&limit=1');
      const total = res?.meta?.total ?? res?.data?.meta?.total ?? (Array.isArray(res?.data) ? res.data.length : (Array.isArray(res) ? res.length : 0));
      if (prevNotifsRef.current !== null && total > prevNotifsRef.current) {
        showSuccess('Notifikasi Baru: Ada booking atau aktivitas baru yang masuk!');
      }
      prevNotifsRef.current = total;
      setUnreadNotifs(total);
    } catch {
    }
  }, [showSuccess]);

  const fetchBookings = useCallback(async (force = false) => {
    if (!isMountedRef.current) return;
    if (!force && typeof document !== 'undefined' && document.hidden) return;
    try {
      const d = new Date(Date.now() - 90 * 86400000);
      const dari = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const res = await api.get('/bookings', { params: { dari, limit: 1000 } });
      const rawBookings = res?.data?.data || res?.data || res;
      const finalBookings = Array.isArray(rawBookings) ? rawBookings : (rawBookings?.data && Array.isArray(rawBookings.data) ? rawBookings.data : []);
      if (isMountedRef.current) {
        setBookings(finalBookings);
      }
    } catch (err) {
      console.debug('Polling bookings failed:', err);
    }
  }, []);

  const refreshBookings = fetchBookings;

  const handleBookingCreated = useCallback(() => {
    fetchBookings();
    fetchUnreadNotifs();
    try {
      localStorage.setItem('nara_booking_sync_timestamp', Date.now().toString());
      localStorage.setItem('nara_notification_sync', Date.now().toString());
    } catch (_) {}
    window.dispatchEvent(new CustomEvent('nara-booking-updated'));
    window.dispatchEvent(new CustomEvent('nara-notification-updated'));
  }, [fetchBookings, fetchUnreadNotifs]);

  useEffect(() => {
    fetchUnreadNotifs();
    const notifInterval = setInterval(fetchUnreadNotifs, 30000);
    return () => clearInterval(notifInterval);
  }, [fetchUnreadNotifs]);

  const needsBookingsPoll = location.pathname === '/admin' || location.pathname === '/admin/' || location.pathname.startsWith('/admin/bookings');

  useEffect(() => {
    if (!needsBookingsPoll) return undefined;
    fetchBookings(true);
    const bookingInterval = setInterval(() => fetchBookings(false), 30000);
    return () => clearInterval(bookingInterval);
  }, [fetchBookings, needsBookingsPoll]);

  useEffect(() => {
    const handleGlobalUpdate = () => {
      fetchBookings();
      fetchUnreadNotifs();
    };
    window.addEventListener('focus', handleGlobalUpdate);
    window.addEventListener('nara-booking-created', handleGlobalUpdate);
    window.addEventListener('nara-booking-updated', handleGlobalUpdate);
    window.addEventListener('nara-notification-updated', handleGlobalUpdate);
    const handleStorage = (e) => {
      if (e.key === 'nara_booking_sync_timestamp' || e.key === 'nara_notification_sync') {
        handleGlobalUpdate();
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => {
      window.removeEventListener('focus', handleGlobalUpdate);
      window.removeEventListener('nara-booking-created', handleGlobalUpdate);
      window.removeEventListener('nara-booking-updated', handleGlobalUpdate);
      window.removeEventListener('nara-notification-updated', handleGlobalUpdate);
      window.removeEventListener('storage', handleStorage);
    };
  }, [fetchBookings, fetchUnreadNotifs]);

  useEffect(() => {
    if (authLoading) return;
    if (!user) {
      navigate('/login');
      return;
    }
    if (user.role !== 'admin') {
      if (user.role === 'technician') {
        navigate('/technician/dashboard');
      } else if (user.role === 'customer') {
        navigate('/customer/dashboard');
      } else {
        navigate('/login');
      }
      return;
    }

    const fetchData = async () => {
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      
      const controller = new AbortController();
      abortControllerRef.current = controller;
      
      try {
        const resTechs = await api.get('/technicians', { signal: controller.signal });
        
        const rawTechs = resTechs?.data?.data || resTechs?.data || resTechs;
        const finalTechs = Array.isArray(rawTechs) ? rawTechs : (rawTechs?.data && Array.isArray(rawTechs.data) ? rawTechs.data : []);

        if (isMountedRef.current) {
          setTechnicians(finalTechs);
        }
      } catch (err) {
        if (axios.isCancel(err) || err?.name === 'AbortError' || err?.name === 'CanceledError' || err?.code === 'ERR_CANCELED') {
          return;
        }
        if (isMountedRef.current) {
          const msg = getErrorMessage(err, 'Gagal memuat data dashboard');
          showError(`Gagal memuat data dashboard: ${msg}`);
        }
      } finally {
        if (isMountedRef.current && abortControllerRef.current === controller) {
          setLoading(false);
        }
      }
    };
    fetchData();
  }, [user, authLoading, navigate, showError]);

  const handleAssign = useCallback(async (id, teknisi_id) => {
    try {
      const res = await api.patch(`/admin/bookings/${id}/assign`, { teknisi_id }); 
      const tech = technicians.find(t => t.id === teknisi_id);
      const updatedBooking = res?.data || res;
      if (isMountedRef.current) {
        setBookings(prev => prev.map(b => b.id === id ? { 
          ...b, 
          ...(updatedBooking && updatedBooking.id ? updatedBooking : {}),
          teknisi_id: teknisi_id, 
          teknisi: tech ? { id: tech.id, nama: tech.nama } : (updatedBooking?.teknisi || null) 
        } : b));
      }
      showSuccess(`Teknisi ${tech?.nama || 'terpilih'} berhasil ditugaskan.`);
      refreshBookings();
      fetchUnreadNotifs();
      window.dispatchEvent(new CustomEvent('nara-booking-updated'));
      localStorage.setItem('nara_booking_sync_timestamp', Date.now().toString());
    } catch (err) {
      const msg = getErrorMessage(err, 'Gagal menugaskan teknisi');
      showError(msg);
    }
  }, [technicians, showError, showSuccess, refreshBookings, fetchUnreadNotifs]);

  const handleStatus = useCallback(async (id, status) => {
    try {
      await api.patch(`/bookings/${id}/status`, { status, catatan: 'Diupdate via dashboard' });
      if (isMountedRef.current) {
        setBookings(prev => prev.map(b => b.id === id ? { ...b, status } : b));
      }
      refreshBookings();
      window.dispatchEvent(new CustomEvent('nara-booking-updated'));
      localStorage.setItem('nara_booking_sync_timestamp', Date.now().toString());
    } catch (err) {
      const msg = getErrorMessage(err, 'Gagal mengubah status');
      showError(msg);
    }
  }, [showError, refreshBookings]);

  if (authLoading) return <div className="min-h-screen flex items-center justify-center text-slate-500 font-bold">Memuat sesi...</div>;
  if (!user || user.role !== 'admin') return null;

  const isAdmin = user.role === 'admin';

  return (
    <DashboardLayout role="admin" onOpenNotif={() => setIsNotifOpen(true)} unreadCount={unreadNotifs}>
      <div className="flex-1 flex flex-col min-w-0">
        <Suspense fallback={<div className="p-8 text-center text-xs text-slate-500 font-medium">Memuat halaman admin...</div>}>
        <Routes>
          <Route path="/" element={<AdminHome bookings={bookings} technicians={technicians} loading={loading} handleStatus={handleStatus} handleAssign={handleAssign} isAdmin={isAdmin} onBookingCreated={handleBookingCreated} />} />
          <Route path="/bookings" element={<AdminBookings bookings={bookings} technicians={technicians} loading={loading} handleStatus={handleStatus} handleAssign={handleAssign} isAdmin={isAdmin} onBookingCreated={handleBookingCreated} />} />
          <Route path="/customers/*" element={<AdminCustomers />} />
          <Route path="/ac-units" element={<AdminACUnits />} />
          <Route path="/technicians/*" element={<AdminTechnicians />} />
          <Route path="/invoices" element={<AdminInvoices onBookingUpdated={handleBookingCreated} />} />
          <Route path="/claims" element={<AdminClaims />} />
          <Route path="/whatsapp-cs" element={<AdminWhatsApp />} />
          <Route path="/services" element={<AdminServices />} />
          <Route path="/feedback" element={<AdminFeedback />} />
          <Route path="/inventory" element={<AdminInventory />} />
          <Route path="/schedule" element={<AdminSchedule onBookingAssigned={handleBookingCreated} />} />
          <Route path="/reports" element={<AdminReports />} />
          <Route path="/analytics" element={<AdminAnalytics />} />
          <Route path="/settings" element={<AdminSettings />} />
          <Route path="/profile" element={<AdminSettings />} />
          <Route path="/notifications" element={<AdminNotifications onRefreshCount={fetchUnreadNotifs} />} />
        </Routes>
        </Suspense>
      </div>

      {isNotifOpen && (
        <>
          <div 
            className="fixed inset-0 bg-slate-900/40 backdrop-blur-sm z-40 transition-opacity animate-in fade-in duration-200" 
            onClick={() => setIsNotifOpen(false)} 
          />
          <div 
            className="fixed right-0 top-0 bottom-0 w-full sm:w-[440px] bg-white z-50 shadow-2xl flex flex-col animate-in slide-in-from-right duration-300 border-l border-slate-200"
            onKeyDown={(e) => { if (e.key === 'Escape') setIsNotifOpen(false); }}
            tabIndex={-1}
            role="dialog"
            aria-modal="true"
            aria-label="Pusat Notifikasi"
          >
            <div className="p-5 border-b border-slate-100 flex justify-between items-center bg-slate-50/70 shrink-0">
              <div className="flex items-center gap-3">
                <div className="p-2.5 bg-blue-50 text-blue-600 rounded-xl border border-blue-200/60">
                  <Bell className="w-5 h-5 text-blue-600" />
                </div>
                <div>
                  <h3 className="font-black text-slate-900 text-base flex items-center gap-2">
                    <span>Pusat Notifikasi</span>
                    {unreadNotifs > 0 && (
                      <span className="px-2 py-0.5 rounded-full text-xs font-black bg-rose-50 text-rose-700 border border-rose-200">
                        {unreadNotifs} Baru
                      </span>
                    )}
                  </h3>
                </div>
              </div>
              <button 
                onClick={() => setIsNotifOpen(false)} 
                className="p-2 hover:bg-slate-200 rounded-xl transition-colors cursor-pointer text-slate-500 hover:text-slate-700"
                aria-label="Tutup Pusat Notifikasi"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-4 sm:p-5 custom-scrollbar">
              <Suspense fallback={<div className="p-6 text-center text-xs text-slate-500 font-medium">Memuat notifikasi...</div>}>
                <AdminNotifications 
                  isDrawer={true} 
                  onClose={() => setIsNotifOpen(false)} 
                  onRefreshCount={fetchUnreadNotifs} 
                />
              </Suspense>
            </div>
          </div>
        </>
      )}
    </DashboardLayout>
  );
}
