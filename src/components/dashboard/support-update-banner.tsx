'use client';

import { useEffect, useState, useCallback } from 'react';
import { useUser } from '@/contexts/user-context';
import { getNotifications, markNotificationsAsRead } from '@/lib/data';
import { AlertCircle, ArrowRight } from 'lucide-react';
import { Notification } from '@/lib/types';
import { Button } from '@/components/ui/button';
import { useRouter } from 'next/navigation';

export function SupportUpdateBanner() {
  const { user, currentCompany } = useUser();
  const router = useRouter();
  const [unreadSupportNotifs, setUnreadSupportNotifs] = useState<Notification[]>([]);

  const fetchNotifs = useCallback(async () => {
    if (!user || !currentCompany) return;
    try {
      const allNotifs = await getNotifications(user.id, currentCompany.id);
      const filtered = allNotifs.filter(
        (n) => !n.read && (n.type === 'support_ticket' || n.message.toLowerCase().includes('ticket'))
      );
      setUnreadSupportNotifs(filtered);
    } catch (err) {
      console.error('Error loading support banner notifications:', err);
    }
  }, [user, currentCompany]);

  useEffect(() => {
    fetchNotifs();

    const intervalId = setInterval(fetchNotifs, 15000);
    const handleVisibility = () => {
      if (document.visibilityState === 'visible') fetchNotifs();
    };

    window.addEventListener('mannatic:notifications-updated', fetchNotifs);
    window.addEventListener('focus', fetchNotifs);
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      clearInterval(intervalId);
      window.removeEventListener('mannatic:notifications-updated', fetchNotifs);
      window.removeEventListener('focus', fetchNotifs);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [fetchNotifs]);

  if (unreadSupportNotifs.length === 0) return null;

  const handleGoToSupport = async () => {
    const targetUrl = user?.role === 'Client' ? '/dashboard/requests' : '/dashboard/support';
    if (user && unreadSupportNotifs.length > 0) {
      const unreadIds = unreadSupportNotifs.map(n => n.id);
      setUnreadSupportNotifs([]);
      await markNotificationsAsRead(user.id, unreadIds);
      window.dispatchEvent(new CustomEvent('mannatic:notifications-updated'));
    }
    router.push(targetUrl);
  };

  return (
    <div className="bg-blue-600 text-white px-4 py-3 flex items-center justify-between z-50 shadow-sm relative">
      <div className="flex items-center gap-3">
        <AlertCircle className="h-5 w-5 shrink-0" />
        <span className="font-medium text-sm md:text-base">
          Hai {unreadSupportNotifs.length} aggiornament{unreadSupportNotifs.length > 1 ? 'i' : 'o'} non lett{unreadSupportNotifs.length > 1 ? 'i' : 'o'} sui ticket di supporto.
        </span>
      </div>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        className="shrink-0 text-blue-600 font-semibold hover:bg-blue-50"
        onClick={handleGoToSupport}
      >
        Vai ai Ticket <ArrowRight className="ml-2 h-4 w-4" />
      </Button>
    </div>
  );
}
