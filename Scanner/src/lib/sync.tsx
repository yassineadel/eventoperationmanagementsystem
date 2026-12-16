// Keeps the phone's guest list and the server in step (FR-APP-26/27).
// Each round: 1. upload the scans made offline, oldest first; 2. download what changed since the last
// download, so tickets used at other gates are refused here too. A round runs when an event is opened,
// every SYNC_EVERY_MS, as soon as the phone's connection comes back, and when the app returns to the front.
import NetInfo from '@react-native-community/netinfo';
import { createContext, ReactNode, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

import { api, ApiError, NetworkError, SignedOutError } from '@/api';

import { countQueued, countTickets, getListInfo, queuedScans, removeQueued, saveManifest } from './offlineStore';
import { useSession } from './session';

const SYNC_EVERY_MS = 20_000;
const BATCH = 200; // the most scans the server takes in one upload

interface Sync {
  online: boolean | null; // null until the first round has finished
  syncing: boolean;
  queued: number; // scans on this phone waiting to be uploaded
  ticketCount: number; // tickets in the saved list of the open event
  lastSyncAt: string | null; // when the open event's list was last refreshed
  notice: string | null; // something staff should know after a round (refused scans, conflicts)
  listVersion: number; // changes whenever the saved list does, so screens reading it reload
  syncNow(): Promise<void>;
  // A gate request just failed or worked: the status bar shows it at once, without waiting for a round
  reportOffline(): void;
  reportOnline(): void;
  // A scan was queued or the list changed on this phone
  refresh(): Promise<void>;
}

const SyncContext = createContext<Sync | null>(null);

export function SyncProvider({ children }: { children: ReactNode }) {
  const { token, staff, event } = useSession();
  const [online, setOnline] = useState<boolean | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [queued, setQueued] = useState(0);
  const [ticketCount, setTicketCount] = useState(0);
  const [lastSyncAt, setLastSyncAt] = useState<string | null>(null);
  // Kept with the event it is about, so opening another event doesn't show the previous event's notice
  const [notice, setNotice] = useState<{ eventId: string | null; text: string } | null>(null);
  const [listVersion, setListVersion] = useState(0);
  const running = useRef<Promise<void> | null>(null);

  const eventId = event?.id ?? null;
  const staffId = staff?.id ?? null;

  const refresh = useCallback(async () => {
    setQueued(await countQueued());
    if (eventId) {
      setTicketCount(await countTickets(eventId));
      setLastSyncAt((await getListInfo(eventId))?.syncedAt ?? null);
    } else {
      setTicketCount(0);
      setLastSyncAt(null);
    }
    setListVersion((v) => v + 1);
  }, [eventId]);

  const syncNow = useCallback(async () => {
    if (!token || !staffId) return;
    // One round at a time; a second request waits for the round already running
    if (running.current) return running.current;

    running.current = (async () => {
      setSyncing(true);
      try {
        // 1. Upload, in batches, until this staff member's queue is empty
        let refused = 0;
        let conflicts = 0;
        for (;;) {
          const batch = await queuedScans(staffId, BATCH);
          if (batch.length === 0) break;
          const outcomes = await api.syncScans(token, batch);
          refused += outcomes.filter((o) => o.status === 'REFUSED').length;
          conflicts += outcomes.filter((o) => o.status === 'SAVED' && o.conflict).length;
          // Saved, already saved, or refused for good: none of them should be sent again
          await removeQueued(outcomes.map((o) => o.clientScanId));
          if (batch.length < BATCH) break;
        }

        // 2. Download: the whole list the first time, afterwards only the changes
        if (eventId) {
          const info = await getListInfo(eventId);
          await saveManifest(await api.getManifest(token, eventId, info?.generatedAt));
        }

        setOnline(true);
        if (refused || conflicts) {
          const parts = [];
          if (conflicts) parts.push(`${conflicts} guest${conflicts === 1 ? ' was' : 's were'} let in offline with a ticket already used elsewhere`);
          if (refused) parts.push(`${refused} scan${refused === 1 ? ' was' : 's were'} refused by the server`);
          setNotice({ eventId, text: `${parts.join('. ')}. The admin can review this in the console.` });
        }
      } catch (e) {
        if (e instanceof NetworkError) setOnline(false);
        else if (e instanceof SignedOutError) return; // going back to the login screen
        else if (e instanceof ApiError) {
          setOnline(true);
          setNotice({ eventId, text: e.message });
        } else {
          console.warn('Sync failed', e);
        }
      } finally {
        await refresh().catch(() => {});
        setSyncing(false);
        running.current = null;
      }
    })();
    return running.current;
  }, [token, staffId, eventId, refresh]);

  // Rounds: now, then on a timer, on reconnect, and when the app comes back to the front
  useEffect(() => {
    if (!token || !staffId) return;
    // First round straight after this render, then on the timer
    const first = setTimeout(syncNow, 0);
    const timer = setInterval(syncNow, SYNC_EVERY_MS);
    const offNet = NetInfo.addEventListener((state) => {
      if (state.isConnected) syncNow();
      else setOnline(false);
    });
    const appState = AppState.addEventListener('change', (s) => {
      if (s === 'active') syncNow();
    });
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      offNet();
      appState.remove();
    };
  }, [token, staffId, eventId, syncNow, refresh]);

  const value: Sync = {
    online,
    syncing,
    queued,
    ticketCount,
    lastSyncAt,
    notice: notice && notice.eventId === eventId ? notice.text : null,
    listVersion,
    syncNow,
    reportOffline: () => setOnline(false),
    reportOnline: () => setOnline(true),
    refresh,
  };

  return <SyncContext.Provider value={value}>{children}</SyncContext.Provider>;
}

export function useSync(): Sync {
  const s = useContext(SyncContext);
  if (!s) throw new Error('useSync must be used inside SyncProvider');
  return s;
}
