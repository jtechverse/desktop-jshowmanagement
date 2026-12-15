import { useEffect } from 'react';
import { fetchActiveBroadcasts, showBroadcast } from '@/lib/broadcasts';
import { getSocket } from '@/lib/socket';
import type { BroadcastInfo } from '@/lib/types';

/**
 * Broadcast listener (web + desktop): shows still-unseen active broadcasts on
 * load and reacts to live `broadcast:notification` pushes. In the desktop app
 * the popup also goes to the Windows notification area via the Go shell, even
 * when the window is hidden in the system tray.
 */
export function BroadcastCenter() {
  useEffect(() => {
    let alive = true;
    void fetchActiveBroadcasts()
      .then((list) => {
        if (!alive) return;
        for (const b of list) showBroadcast(b);
      })
      .catch(() => {});

    const socket = getSocket();
    const onBroadcast = (payload: BroadcastInfo) => {
      if (payload && typeof payload.id === 'string') showBroadcast(payload);
    };
    socket.on('broadcast:notification', onBroadcast);
    return () => {
      alive = false;
      socket.off('broadcast:notification', onBroadcast);
    };
  }, []);

  return null;
}
