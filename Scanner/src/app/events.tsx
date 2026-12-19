// Event picker: only events this staff member is assigned to (FR-APP-03).
// The list is saved on the phone, so with no connection the last list is shown instead.
import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import { api, GateEvent, NetworkError, SignedOutError } from '@/api';
import { countQueued, getSavedEvents, saveEvents } from '@/lib/offlineStore';
import { useSession } from '@/lib/session';
import { abilitiesOf, can, canCheckIn, canInviteFor } from '@/lib/access';
import { colors } from '@/lib/theme';

export default function EventsScreen() {
  const router = useRouter();
  const { token, staff, selectEvent, signOut, resumeEvent, consumeResume } = useSession();
  const [events, setEvents] = useState<GateEvent[] | null>(null);
  const [savedOnly, setSavedOnly] = useState(false); // showing the saved list because the server didn't answer
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0); // bumped by "Try again" to load the list again

  // The app closed while an event was open: go straight back to scanning it, also offline
  useEffect(() => {
    if (resumeEvent) {
      consumeResume();
      router.push('/scan');
    }
  }, [resumeEvent, consumeResume, router]);

  useEffect(() => {
    if (!token) return; // signed out: the router is already going back to the login screen
    api
      .getAssignedEvents(token)
      .then((list) => {
        setEvents(list);
        setSavedOnly(false);
        saveEvents(list).catch(() => {});
      })
      .catch(async (e) => {
        // A sign-out has its own message on the login screen, so don't show it here too
        if (e instanceof SignedOutError) return;
        const saved = e instanceof NetworkError ? await getSavedEvents().catch(() => null) : null;
        if (saved) {
          setEvents(saved);
          setSavedOnly(true);
        } else {
          setError(e instanceof Error ? e.message : String(e));
        }
      });
  }, [token, attempt]);

  // Hide the old error and load the list again
  function retry() {
    setError(null);
    setAttempt((n) => n + 1);
  }

  // Scanning opens the camera; an account with only the guest list goes straight to it
  function open(event: GateEvent) {
    if (!canCheckIn(staff)) {
      if (canInviteFor(staff, event)) openInvitations(event);
      return;
    }
    selectEvent(event);
    router.push(can(staff, 'SCAN') ? '/scan' : '/guest-list');
  }

  // Invitations are online only and don't change the event being scanned, so the event goes as a parameter
  function openInvitations(event: GateEvent) {
    router.push({ pathname: '/invitations', params: { eventId: event.id, name: event.name } });
  }

  const nothingAllowed = abilitiesOf(staff).length === 0;

  // After sign-out the protected screens close and the login screen shows (see _layout.tsx)
  // Scans not uploaded yet would be lost, so say so first
  async function logout() {
    const queued = await countQueued().catch(() => 0);
    if (queued === 0) {
      await signOut();
      return;
    }
    Alert.alert(
      `${queued} scan${queued === 1 ? '' : 's'} not uploaded yet`,
      'Connect to the internet and open an event so they upload first. Signing out now deletes them from this phone.',
      [
        { text: 'Stay signed in', style: 'cancel' },
        { text: 'Delete and sign out', style: 'destructive', onPress: () => signOut({ dropQueued: true }) },
      ],
    );
  }

  return (
    <View style={styles.container}>
      <Text style={styles.hello}>
        Signed in as {staff?.fullName}
        {staff?.superAdmin ? '  ·  Super admin' : ''}
      </Text>
      {nothingAllowed && (
        <View style={styles.waiting}>
          <Text style={styles.waitingTitle}>Waiting for access</Text>
          <Text style={styles.waitingText}>Your account is ready, but nothing has been given to it yet. Ask a super admin to choose what you can do in the app.</Text>
        </View>
      )}
      {savedOnly && (
        <View style={styles.offline}>
          <Text style={styles.offlineText}>Offline · showing the events saved on this phone</Text>
          <Pressable onPress={retry} hitSlop={8}>
            <Text style={styles.offlineRetry}>Retry</Text>
          </Pressable>
        </View>
      )}

      {!events && !error && <ActivityIndicator color={colors.text} style={{ marginTop: 40 }} />}
      {error && (
        <View>
          <Text style={styles.error}>{error}</Text>
          <Pressable style={styles.retry} onPress={retry}>
            <Text style={styles.retryText}>Try again</Text>
          </Pressable>
        </View>
      )}
      {events?.length === 0 && !nothingAllowed && <Text style={styles.empty}>You are not assigned to any events.</Text>}

      <FlatList
        data={events ?? []}
        keyExtractor={(e) => e.id}
        contentContainerStyle={{ gap: 12, paddingBottom: 24 }}
        renderItem={({ item }) => (
          <Pressable style={styles.card} onPress={() => open(item)} accessibilityRole="button">
            <Text style={styles.name}>{item.name}</Text>
            <Text style={styles.meta}>{item.venueName}</Text>
            <Text style={styles.meta}>{new Date(item.startAt).toLocaleString()}</Text>
            {canInviteFor(staff, item) && (
              <View style={styles.actions}>
                {canCheckIn(staff) && (
                  <View style={styles.actionGhost}>
                    <Text style={styles.actionGhostText}>{can(staff, 'SCAN') ? 'Tap card to scan' : 'Tap card for guest list'}</Text>
                  </View>
                )}
                <Pressable
                  style={styles.action}
                  onPress={() => openInvitations(item)}
                  accessibilityRole="button"
                  accessibilityLabel={`Invitations for ${item.name}`}
                  hitSlop={6}>
                  <Text style={styles.actionText}>✉  Invitations</Text>
                </Pressable>
              </View>
            )}
          </Pressable>
        )}
      />

      <Pressable onPress={logout} style={styles.logout}>
        <Text style={styles.logoutText}>Sign out</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg, padding: 16 },
  hello: { color: colors.muted, fontSize: 15, marginBottom: 16 },
  offline: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderColor: colors.offline, borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 14 },
  offlineText: { color: colors.offline, fontSize: 14, fontWeight: '700', flex: 1 },
  offlineRetry: { color: colors.sky, fontSize: 14, fontWeight: '700', marginLeft: 12 },
  error: { color: colors.reject, fontSize: 16 },
  retry: { backgroundColor: colors.primary, borderRadius: 12, padding: 14, alignItems: 'center', marginTop: 12, marginBottom: 12 },
  retryText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  empty: { color: colors.muted, fontSize: 16, textAlign: 'center', marginTop: 40 },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 18 },
  name: { color: colors.text, fontSize: 20, fontWeight: '700', marginBottom: 6 },
  meta: { color: colors.muted, fontSize: 15 },
  waiting: { backgroundColor: colors.surface, borderColor: colors.primary, borderWidth: 1, borderRadius: 14, padding: 18, marginBottom: 14 },
  waitingTitle: { color: colors.text, fontSize: 18, fontWeight: '700', marginBottom: 6 },
  waitingText: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  actions: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, gap: 10 },
  actionGhost: { flex: 1 },
  actionGhostText: { color: colors.muted, fontSize: 13 },
  action: { backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 10, paddingHorizontal: 14 },
  actionText: { color: '#fff', fontSize: 15, fontWeight: '700' },
  logout: { padding: 16, alignItems: 'center' },
  logoutText: { color: colors.muted, fontSize: 16 },
});
