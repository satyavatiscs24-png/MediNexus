import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { ContactRound, Phone, Plus, Trash2, UserRound } from 'lucide-react-native';
import { Button, EmptyState, Input, Screen } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { useToast } from '@/context/ToastContext';
import { useProfile } from '@/hooks/useProfile';
import {
  AccountExtrasError,
  addEmergencyContact,
  deleteEmergencyContact,
  listEmergencyContacts,
} from '@/services/accountExtras';
import { config } from '@/services/config';
import { colors, fonts, radius, sizes } from '@/theme';
import { validateEmergencyContact, type ContactDraftErrors, type EmergencyContact } from '@/utils/accountExtras';

/**
 * In-Case-of-Emergency (ICE) Contacts (reached from Profile > Emergency contact).
 * Saves contacts directly to Supabase public.emergency_contacts under the signed-in user.
 */
export default function EmergencyContacts() {
  const toast = useToast();
  const { userId } = useProfile();
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState('');
  const [phone, setPhone] = useState('');
  const [errors, setErrors] = useState<ContactDraftErrors>({});

  const load = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      setContacts(await listEmergencyContacts(userId));
    } catch (e) {
      toast.show(e instanceof AccountExtrasError ? e.message : 'Could not load emergency contacts.', 'error');
    } finally {
      setLoading(false);
    }
  }, [userId, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleAdd = async () => {
    if (!userId || saving) return;
    const check = validateEmergencyContact(name, phone, relationship, config.defaultDialCode);
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      const created = await addEmergencyContact(userId, check.value);
      setContacts((prev) => [...prev, created]);
      setName('');
      setRelationship('');
      setPhone('');
      toast.show('Emergency contact saved.', 'success');
    } catch (e) {
      toast.show(e instanceof AccountExtrasError ? e.message : 'Could not save contact.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = (item: EmergencyContact) => {
    if (!userId) return;
    Alert.alert('Remove contact?', `Remove ${item.name} from your emergency contacts?`, [
      { text: 'Keep', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await deleteEmergencyContact(userId, item.id);
            setContacts((prev) => prev.filter((c) => c.id !== item.id));
            toast.show('Contact removed.', 'info');
          } catch (e) {
            toast.show(e instanceof AccountExtrasError ? e.message : 'Could not remove contact.', 'error');
          }
        },
      },
    ]);
  };

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar title="Emergency contacts" backFallback="/profile" />
        <View style={styles.body}>
          {loading ? (
            <View style={styles.center}>
              <ActivityIndicator size="large" color={colors.primary} />
            </View>
          ) : contacts.length === 0 ? (
            <EmptyState
              icon={<ContactRound size={38} color={colors.primary} />}
              title="No emergency contacts yet"
              message="Add a family member or trusted contact below so your care details are easy to find."
            />
          ) : (
            <View style={styles.list}>
              {contacts.map((c) => (
                <View key={c.id} style={styles.card}>
                  <View style={styles.cardInfo}>
                    <Text style={styles.name}>{c.name}</Text>
                    <Text style={styles.meta}>
                      {c.relationship} · {c.phone}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => confirmDelete(c)}
                    accessibilityRole="button"
                    accessibilityLabel={`Remove ${c.name}`}
                    hitSlop={10}
                    style={styles.deleteBtn}
                  >
                    <Trash2 size={18} color={colors.emergency} />
                  </Pressable>
                </View>
              ))}
            </View>
          )}

          <View style={styles.formCard}>
            <Text style={styles.formTitle}>Add ICE Contact</Text>
            <Input
              label="Full name"
              value={name}
              onChangeText={setName}
              error={errors.name}
              placeholder="e.g. Ananya Sharma"
              leftIcon={<UserRound size={sizes.inputIcon} color={colors.placeholder} />}
            />
            <Input
              label="Relationship"
              value={relationship}
              onChangeText={setRelationship}
              placeholder="e.g. Mother, Spouse, Friend"
              leftIcon={<ContactRound size={sizes.inputIcon} color={colors.placeholder} />}
            />
            <Input
              label="Mobile number"
              value={phone}
              onChangeText={setPhone}
              error={errors.phone}
              keyboardType="phone-pad"
              placeholder="+91 98765 43210"
              leftIcon={<Phone size={sizes.inputIcon} color={colors.placeholder} />}
            />
            <Button
              title="Save Emergency Contact"
              loading={saving}
              disabled={!userId}
              icon={<Plus size={18} color={colors.surface} />}
              onPress={() => void handleAdd()}
            />
          </View>

          <Text style={styles.note}>
            Saved in Supabase for your account only. In a real emergency, always dial 112 or your local emergency number directly.
          </Text>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1 },
  body: { width: '100%', maxWidth: 560, alignSelf: 'center', paddingHorizontal: sizes.screenPadding, paddingBottom: 28, gap: 14 },
  center: { paddingVertical: 40, alignItems: 'center' },
  list: { gap: 10 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    padding: 14,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  cardInfo: { flex: 1, gap: 3 },
  name: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  meta: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  deleteBtn: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.emergencyTint, alignItems: 'center', justifyContent: 'center' },
  formCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.sosCard,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  formTitle: { fontFamily: fonts.bold, fontSize: 15, color: colors.navy },
  note: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted, textAlign: 'center' },
});
