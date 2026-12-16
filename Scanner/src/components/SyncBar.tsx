// Online/offline status, scans waiting to upload, when the guest list was last refreshed, and "Sync now".
// Staff should always know whether the gate is checking with the server or from the phone's own list.
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import { useSync } from '@/lib/sync';
import { colors } from '@/lib/theme';

// "19:42", or "16 Dec, 19:42" if it wasn't today
export function shortTime(iso: string) {
  const d = new Date(iso);
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  return d.toDateString() === new Date().toDateString() ? time : `${d.toLocaleDateString([], { day: 'numeric', month: 'short' })}, ${time}`;
}

export function SyncBar({ dark = false }: { dark?: boolean }) {
  const { online, syncing, queued, ticketCount, lastSyncAt, notice, syncNow } = useSync();

  const status = online === null ? 'Connecting…' : online ? 'Online' : 'Offline';
  const dot = online === null ? colors.muted : online ? colors.accept : colors.offline;
  const details = [
    ticketCount ? `${ticketCount} guest${ticketCount === 1 ? '' : 's'} saved` : 'No guest list saved yet',
    lastSyncAt ? `updated ${shortTime(lastSyncAt)}` : null,
  ].filter(Boolean).join(' · ');

  return (
    <View style={[styles.bar, dark && styles.barDark]}>
      <View style={styles.row}>
        <View style={[styles.dot, { backgroundColor: dot }]} />
        <View style={{ flex: 1 }}>
          <Text style={styles.status}>
            {status}
            {queued > 0 && <Text style={styles.queued}>{`  ·  ${queued} waiting to upload`}</Text>}
          </Text>
          <Text style={styles.details} numberOfLines={1}>{details}</Text>
        </View>
        <Pressable
          style={[styles.button, syncing && { opacity: 0.6 }]}
          onPress={syncNow}
          disabled={syncing}
          hitSlop={8}
          accessibilityRole="button"
          accessibilityLabel="Sync now">
          {syncing ? <ActivityIndicator color="#fff" size="small" /> : <Text style={styles.buttonText}>Sync now</Text>}
        </Pressable>
      </View>
      {notice && <Text style={styles.notice}>{notice}</Text>}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 12 },
  barDark: { backgroundColor: 'rgba(12,10,36,0.82)', borderColor: 'rgba(143,176,255,0.25)' },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  dot: { width: 12, height: 12, borderRadius: 6 },
  status: { color: colors.text, fontSize: 16, fontWeight: '700' },
  queued: { color: colors.offline, fontWeight: '700' },
  details: { color: colors.muted, fontSize: 13, marginTop: 2 },
  button: { backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 9, paddingHorizontal: 12, minWidth: 92, alignItems: 'center' },
  buttonText: { color: '#fff', fontSize: 14, fontWeight: '700' },
  notice: { color: colors.sky, fontSize: 13, marginTop: 8 },
});
