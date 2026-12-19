// Guest invitations for one event, from the phone. Same limit and guest list as the website console:
// the server checks the shared limit and emails each guest their QR code, so this needs a connection.
// Only for app admins a super admin allowed, at events they are assigned to (super admins: any event).
import { useLocalSearchParams, useNavigation } from 'expo-router';
import { useCallback, useEffect, useLayoutEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  RefreshControl,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';

import { api, Invitation, InvitationGroup, InvitationList, NetworkError, SignedOutError } from '@/api';
import { can } from '@/lib/access';
import { useSession } from '@/lib/session';
import { colors } from '@/lib/theme';

const GROUP_LABEL: Record<InvitationGroup, string> = { FAMILY: 'Family', FRIENDS: 'Friends' };
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const OFFLINE = 'No connection. Invitations need the internet, because the server checks the limit and sends the email.';

const messageOf = (e: unknown) => (e instanceof NetworkError ? OFFLINE : e instanceof Error ? e.message : String(e));

const shortDate = (iso: string) =>
  new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

export default function InvitationsScreen() {
  const { eventId, name } = useLocalSearchParams<{ eventId: string; name?: string }>();
  const navigation = useNavigation();
  const { token, staff } = useSession();
  const [data, setData] = useState<InvitationList | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [guestName, setGuestName] = useState('');
  const [email, setEmail] = useState('');
  const [group, setGroup] = useState<InvitationGroup>('FAMILY');
  const [sending, setSending] = useState(false);
  const [resendingId, setResendingId] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  const canSend = can(staff, 'SEND_INVITATIONS');
  const canResend = can(staff, 'RESEND_INVITATIONS');

  useLayoutEffect(() => {
    if (name) navigation.setOptions({ title: name });
  }, [navigation, name]);

  const load = useCallback(async () => {
    if (!token || !eventId) return;
    try {
      setData(await api.getInvitations(token, eventId));
      setError(null);
    } catch (e) {
      if (e instanceof SignedOutError) return;
      setError(messageOf(e));
    }
  }, [token, eventId]);

  // First load: the state is set when the answer arrives, not during the effect itself
  useEffect(() => {
    if (!token || !eventId) return;
    let live = true;
    api
      .getInvitations(token, eventId)
      .then((list) => {
        if (live) setData(list);
      })
      .catch((e) => {
        if (live && !(e instanceof SignedOutError)) setError(messageOf(e));
      });
    return () => {
      live = false;
    };
  }, [token, eventId]);

  async function refresh() {
    setRefreshing(true);
    await load();
    setRefreshing(false);
  }

  const problem = useMemo(() => {
    if (guestName.trim().length < 2) return "Enter the guest's full name";
    if (!EMAIL.test(email.trim())) return 'Enter a valid email address';
    return null;
  }, [guestName, email]);

  async function send() {
    setTouched(true);
    if (!token || !eventId || problem || sending) return;
    setSending(true);
    try {
      const next = await api.sendInvitations(token, eventId, [{ name: guestName.trim(), email: email.trim(), group }]);
      setData(next);
      setError(null);
      const sent = next.invitations.find((i) => i.guestEmail === email.trim().toLowerCase());
      Alert.alert(
        sent?.emailError && !sent.emailedAt ? 'Invitation saved, email not delivered' : 'Invitation sent',
        sent?.emailError && !sent.emailedAt
          ? `${guestName.trim()} is on the list, but the email bounced. Check the address and resend.`
          : `${guestName.trim()} will get their QR code at ${email.trim().toLowerCase()}.`,
      );
      setGuestName('');
      setEmail('');
      setTouched(false);
    } catch (e) {
      if (e instanceof SignedOutError) return;
      Alert.alert('Not sent', messageOf(e));
    } finally {
      setSending(false);
    }
  }

  async function resend(inv: Invitation) {
    if (!token || resendingId) return;
    setResendingId(inv.id);
    try {
      setData(await api.resendInvitation(token, inv.id));
      Alert.alert('Sent again', `The same QR code went to ${inv.guestEmail}.`);
    } catch (e) {
      if (e instanceof SignedOutError) return;
      Alert.alert('Not sent', messageOf(e));
    } finally {
      setResendingId(null);
    }
  }

  if (!data && !error) return <ActivityIndicator color={colors.text} style={{ marginTop: 40 }} />;

  const full = data ? data.remaining <= 0 : false;
  const header = (
    <View>
      {error && (
        <View style={[styles.banner, error === OFFLINE && { borderColor: colors.offline }]}>
          <Text style={[styles.bannerText, error === OFFLINE && { color: colors.offline }]}>{error}</Text>
          <Pressable onPress={refresh} hitSlop={8}>
            <Text style={styles.bannerRetry}>Retry</Text>
          </Pressable>
        </View>
      )}

      {data && (
        <View style={styles.stats}>
          <Stat label="Limit" value={data.quota} />
          <Stat label="Sent" value={data.sent} />
          <Stat label="Left" value={data.remaining} accent />
          <Stat label="Checked in" value={data.checkedIn} />
        </View>
      )}

      {data && canSend && (
        <View style={styles.card}>
          <Text style={styles.cardTitle}>Invite a guest</Text>
          {data.quota === 0 ? (
            <Text style={styles.muted}>No invitation limit is set for this event yet. A website admin sets it in the console.</Text>
          ) : full ? (
            <Text style={styles.muted}>All {data.quota} invitations have been sent. A website admin can raise the limit.</Text>
          ) : (
            <>
              <TextInput
                style={styles.input}
                placeholder="Full name"
                placeholderTextColor={colors.muted}
                value={guestName}
                onChangeText={setGuestName}
                autoCapitalize="words"
                textContentType="name"
                returnKeyType="next"
                accessibilityLabel="Guest full name"
              />
              <TextInput
                style={styles.input}
                placeholder="Email address"
                placeholderTextColor={colors.muted}
                value={email}
                onChangeText={setEmail}
                autoCapitalize="none"
                autoCorrect={false}
                keyboardType="email-address"
                textContentType="emailAddress"
                returnKeyType="send"
                onSubmitEditing={send}
                accessibilityLabel="Guest email address"
              />
              <View style={styles.seg} accessibilityRole="radiogroup">
                {(['FAMILY', 'FRIENDS'] as const).map((g) => (
                  <Pressable
                    key={g}
                    style={[styles.segItem, group === g && styles.segOn]}
                    onPress={() => setGroup(g)}
                    accessibilityRole="radio"
                    accessibilityState={{ checked: group === g }}>
                    <Text style={[styles.segText, group === g && styles.segTextOn]}>{GROUP_LABEL[g]}</Text>
                  </Pressable>
                ))}
              </View>
              {touched && problem && <Text style={styles.problem}>{problem}</Text>}
              <Pressable style={[styles.send, (sending || !!error) && { opacity: 0.6 }]} onPress={send} disabled={sending} accessibilityRole="button">
                {sending ? <ActivityIndicator color="#fff" /> : <Text style={styles.sendText}>Send invitation</Text>}
              </Pressable>
              <Text style={styles.hint}>
                {data.remaining} of {data.quota} left · shared with the website · admits one person
              </Text>
            </>
          )}
        </View>
      )}

      {data && <Text style={styles.section}>Guest list · {data.invitations.length}</Text>}
    </View>
  );

  return (
    <KeyboardAvoidingView style={styles.container} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <FlatList
        data={data?.invitations ?? []}
        keyExtractor={(i) => i.id}
        ListHeaderComponent={header}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ padding: 16, paddingBottom: 40, gap: 10 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.text} />}
        ListEmptyComponent={data ? <Text style={styles.empty}>No invitations yet.</Text> : undefined}
        renderItem={({ item }) => (
          <View style={[styles.row, item.status === 'CANCELLED' && { opacity: 0.55 }]}>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>{item.guestName}</Text>
              <Text style={styles.meta} numberOfLines={1}>{item.guestEmail}</Text>
              <Text style={styles.meta}>
                {GROUP_LABEL[item.group]} · {item.sentFrom === 'APP' ? 'from the app' : 'from the website'}
                {item.emailError && !item.emailedAt ? ' · email not delivered' : ''}
              </Text>
            </View>
            {item.status === 'USED' ? (
              <Text style={styles.inside}>{item.usedAt ? `In · ${shortDate(item.usedAt)}` : 'Inside'}</Text>
            ) : item.status === 'CANCELLED' ? (
              <Text style={styles.cancelled}>Cancelled</Text>
            ) : canResend ? (
              <Pressable
                style={[styles.resend, resendingId !== null && { opacity: 0.6 }]}
                onPress={() => resend(item)}
                disabled={resendingId !== null}
                accessibilityRole="button"
                accessibilityLabel={`Resend invitation to ${item.guestName}`}>
                {resendingId === item.id ? <ActivityIndicator color={colors.sky} /> : <Text style={styles.resendText}>Resend</Text>}
              </Pressable>
            ) : (
              <Text style={styles.invited}>Invited</Text>
            )}
          </View>
        )}
      />
    </KeyboardAvoidingView>
  );
}

function Stat({ label, value, accent }: { label: string; value: number; accent?: boolean }) {
  return (
    <View style={[styles.stat, accent && { borderColor: colors.primary }]}>
      <Text style={[styles.statValue, accent && { color: colors.sky }]}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bg },
  banner: { flexDirection: 'row', alignItems: 'center', borderColor: colors.reject, borderWidth: 1, borderRadius: 12, padding: 12, marginBottom: 14, gap: 12 },
  bannerText: { color: colors.reject, fontSize: 14, fontWeight: '700', flex: 1 },
  bannerRetry: { color: colors.sky, fontSize: 14, fontWeight: '700' },
  stats: { flexDirection: 'row', gap: 8, marginBottom: 14 },
  stat: { flex: 1, backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 12, paddingVertical: 12, alignItems: 'center' },
  statValue: { color: colors.text, fontSize: 22, fontWeight: '800' },
  statLabel: { color: colors.muted, fontSize: 12, marginTop: 2 },
  card: { backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 16, marginBottom: 18, gap: 10 },
  cardTitle: { color: colors.text, fontSize: 18, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: 15, lineHeight: 21 },
  input: { backgroundColor: colors.bg, borderColor: colors.border, borderWidth: 1, borderRadius: 10, color: colors.text, fontSize: 16, paddingHorizontal: 14, paddingVertical: 12 },
  seg: { flexDirection: 'row', backgroundColor: colors.bg, borderColor: colors.border, borderWidth: 1, borderRadius: 10, padding: 3, gap: 3 },
  segItem: { flex: 1, borderRadius: 8, paddingVertical: 10, alignItems: 'center' },
  segOn: { backgroundColor: colors.primary },
  segText: { color: colors.muted, fontSize: 15, fontWeight: '700' },
  segTextOn: { color: '#fff' },
  problem: { color: colors.reject, fontSize: 14, fontWeight: '600' },
  send: { backgroundColor: colors.primary, borderRadius: 12, paddingVertical: 14, alignItems: 'center', marginTop: 2 },
  sendText: { color: '#fff', fontSize: 16, fontWeight: '700' },
  hint: { color: colors.muted, fontSize: 13, textAlign: 'center' },
  section: { color: colors.muted, fontSize: 13, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 1, marginBottom: 4 },
  empty: { color: colors.muted, fontSize: 15, textAlign: 'center', marginTop: 12 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: colors.surface, borderColor: colors.border, borderWidth: 1, borderRadius: 12, padding: 14, gap: 12 },
  name: { color: colors.text, fontSize: 16, fontWeight: '700' },
  meta: { color: colors.muted, fontSize: 13, marginTop: 2 },
  inside: { color: colors.accept, fontSize: 14, fontWeight: '700' },
  cancelled: { color: colors.muted, fontSize: 14, fontWeight: '700' },
  invited: { color: colors.sky, fontSize: 14, fontWeight: '700' },
  resend: { borderColor: colors.primary, borderWidth: 1, borderRadius: 10, paddingVertical: 8, paddingHorizontal: 12, minWidth: 80, alignItems: 'center' },
  resendText: { color: colors.sky, fontSize: 14, fontWeight: '700' },
});
