// Guest list: search by name and mark present (FR-APP-22, FR-APP-23).
// Read from the phone's saved list, so it works with no connection. Deliberately no way to add a
// person (FR-APP-24). Admissions from here are recorded as MANUAL by the backend (FR-APP-25).
import * as Crypto from 'expo-crypto';
import * as Haptics from 'expo-haptics';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { api, NetworkError, SignedOutError } from '@/api';
import { shortTime, SyncBar } from '@/components/SyncBar';
import { checkInOffline } from '@/lib/offlineCheck';
import { listGuests, type LocalTicket, markUsed } from '@/lib/offlineStore';
import { useSession } from '@/lib/session';
import { useSync } from '@/lib/sync';
import { colors, rejectLabels } from '@/lib/theme';

type Message = { text: string; tone: 'ok' | 'bad' | 'info' };

export default function GuestListScreen() {
  const { token, staff, event } = useSession();
  const { online, listVersion, reportOffline, reportOnline, refresh } = useSync();
  const [guests, setGuests] = useState<LocalTicket[] | null>(null);
  const [query, setQuery] = useState('');
  const [message, setMessage] = useState<Message | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Reload whenever the saved list changes (after each sync round or admission)
  useEffect(() => {
    if (event) listGuests(event.id).then(setGuests).catch(() => setGuests([]));
  }, [event, listVersion]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (guests ?? []).filter((g) => g.attendeeName.toLowerCase().includes(q));
  }, [guests, query]);

  const inside = guests?.filter((g) => g.status === 'USED').length ?? 0;

  async function markPresent(g: LocalTicket) {
    if (!token || !staff || !event || busyId) return;
    setBusyId(g.id);
    const clientScanId = Crypto.randomUUID();
    try {
      let accepted = false;
      let reason: string | null = null;
      let offline = online === false;

      if (!offline) {
        try {
          const res = await api.admitManually(token, { clientScanId, eventId: event.id, ticketId: g.id });
          reportOnline();
          accepted = res.result === 'ACCEPTED';
          if (!accepted && res.result === 'REJECTED') reason = rejectLabels[res.reason] ?? res.reason;
          if (accepted || (res.result === 'REJECTED' && res.reason === 'ALREADY_USED')) {
            await markUsed(event.id, g.id, new Date().toISOString());
          }
        } catch (e) {
          if (!(e instanceof NetworkError)) throw e;
          reportOffline();
          offline = true;
        }
      }

      if (offline) {
        // Same id as the attempt that got no answer, so the guest is never counted twice
        const d = await checkInOffline({ staffId: staff.id, eventId: event.id, clientScanId, lookup: { method: 'MANUAL', ticketId: g.id } });
        accepted = d.result === 'ACCEPTED';
        if (d.result === 'REJECTED') reason = rejectLabels[d.reason] ?? d.reason;
      }

      if (accepted) {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
        setMessage({ text: `${g.attendeeName} admitted${offline ? ' (offline, will upload)' : ''}`, tone: 'ok' });
      } else {
        Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error);
        setMessage({ text: `${g.attendeeName}: ${reason ?? 'not admitted'}`, tone: 'bad' });
      }
      await refresh();
    } catch (e) {
      if (e instanceof SignedOutError) return; // going back to the login screen
      Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning);
      setMessage({ text: e instanceof Error ? e.message : 'Something went wrong', tone: 'bad' });
    } finally {
      setBusyId(null);
    }
  }

  return (
    <View style={styles.container}>
      <SyncBar />

      <View style={styles.summary}>
        <Text style={styles.summaryText}>
          {guests ? `${inside} of ${guests.length} inside` : 'Loading guest list…'}
        </Text>
      </View>

      <TextInput
        style={styles.search}
        placeholder="Search attendee name"
        placeholderTextColor={colors.muted}
        value={query}
        onChangeText={setQuery}
        autoCorrect={false}
        clearButtonMode="while-editing"
      />
      {message && (
        <Text style={[styles.message, message.tone === 'ok' && { color: colors.accept }, message.tone === 'bad' && { color: colors.reject }]}>
          {message.text}
        </Text>
      )}
      {!guests && <ActivityIndicator color={colors.text} style={{ marginTop: 40 }} />}

      <FlatList
        data={filtered}
        keyExtractor={(g) => g.id}
        contentContainerStyle={{ gap: 10, paddingBottom: 24 }}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={
          guests ? (
            <Text style={styles.empty}>
              {guests.length === 0 ? 'No guest list on this phone yet. Connect once so it can be downloaded.' : 'No matching guests'}
            </Text>
          ) : undefined
        }
        renderItem={({ item }) => (
          <View style={styles.row}>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{item.attendeeName}</Text>
              <Text style={styles.meta}>{item.seat ? `Seat ${item.seat} · ${item.category}` : item.category}</Text>
            </View>
            {item.status === 'USED' ? (
              <Text style={styles.done}>{item.usedAt ? `In · ${shortTime(item.usedAt)}` : 'Inside'}</Text>
            ) : item.status === 'CANCELLED' ? (
              <Text style={[styles.done, { opacity: 0.6 }]}>Cancelled</Text>
            ) : (
              <Pressable
                style={[styles.admit, busyId !== null && { opacity: 0.6 }]}
                onPress={() => markPresent(item)}
                disabled={busyId !== null}
                accessibilityRole="button"
                accessibilityLabel={`Mark ${item.attendeeName} present`}>
                {busyId === item.id ? <ActivityIndicator color="#fff" /> : <Text style={styles.admitText}>Mark present</Text>}
              </Pressable>
            )}
          </View>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg, padding: 16, gap: 12 },
  summary: { flexDirection: 'row', justifyContent: 'space-between' },
  summaryText: { color: colors.sky, fontSize: 15, fontWeight: '700' },
  search: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 12, color: colors.text, fontSize: 18, padding: 14 },
  message: { color: colors.text, fontSize: 15 },
  empty: { color: colors.muted, fontSize: 16, textAlign: 'center', marginTop: 24 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderRadius: 12, padding: 14, gap: 12 },
  name: { color: colors.text, fontSize: 18, fontWeight: '600' },
  meta: { color: colors.muted, fontSize: 14, marginTop: 2 },
  done: { color: colors.accept, fontSize: 15, fontWeight: '700' },
  admit: { backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14, minWidth: 120, alignItems: 'center' },
  admitText: { color: '#fff', fontSize: 15, fontWeight: '700' },
});
