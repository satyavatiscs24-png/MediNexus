import React, { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { ContactRound, Pencil, Phone, Plus, Trash2, UserRound } from 'lucide-react-native';
import { Button, EmptyState, Input, Screen, StatusPill } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { useToast } from '@/context/ToastContext';
import { useProfile } from '@/hooks/useProfile';
import {
  AccountExtrasError,
  addEmergencyContact,
  deleteEmergencyContact,
  listEmergencyContacts,
  updateEmergencyContact,
} from '@/services/accountExtras';
import { config } from '@/services/config';
import { colors, fonts, radius, sizes } from '@/theme';
import {
  formatContactPriorityLabel,
  sortContactsByPriority,
  validateEmergencyContact,
  type ContactDraftErrors,
  type EmergencyContact,
} from '@/utils/accountExtras';

/**
 * In-Case-of-Emergency (ICE) Contacts (Profile > Emergency contact).
 * Supports adding, editing, removing, and prioritizing Primary (1), Secondary (2), Third (3), or #4+.
 */
export default function EmergencyContacts() {
  const toast = useToast();
  const { userId } = useProfile();
  const [contacts, setContacts] = useState<EmergencyContact[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [name, setName] = useState('');
  const [relationship, setRelationship] = useState('');
  const [phone, setPhone] = useState('');
  const [priorityText, setPriorityText] = useState('1');
  const [errors, setErrors] = useState<ContactDraftErrors>({});

  const load = useCallback(async () => {
    if (!userId) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const loaded = await listEmergencyContacts(userId);
      setContacts(loaded);
      setPriorityText(String(Math.min(20, loaded.length + 1)));
    } catch (e) {
      toast.show(e instanceof AccountExtrasError ? e.message : 'Could not load emergency contacts.', 'error');
    } finally {
      setLoading(false);
    }
  }, [userId, toast]);

  useEffect(() => {
    void load();
  }, [load]);

  const resetForm = (nextOrder = contacts.length + 1) => {
    setEditingId(null);
    setName('');
    setRelationship('');
    setPhone('');
    setPriorityText(String(Math.max(1, Math.min(20, nextOrder))));
    setErrors({});
  };

  const startEdit = (item: EmergencyContact) => {
    setEditingId(item.id);
    setName(item.name);
    setRelationship(item.relationship);
    setPhone(item.phone);
    setPriorityText(String(item.priority_order || 1));
    setErrors({});
  };

  const handleSave = async () => {
    if (!userId || saving) return;
    const check = validateEmergencyContact(name, phone, relationship, config.defaultDialCode, priorityText);
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      if (editingId) {
        const updated = await updateEmergencyContact(userId, editingId, check.value);
        setContacts((prev) => sortContactsByPriority(prev.map((c) => (c.id === editingId ? updated : c))));
        resetForm(contacts.length + 1);
        toast.show('Emergency contact updated.', 'success');
      } else {
        const created = await addEmergencyContact(userId, check.value);
        const nextList = sortContactsByPriority([...contacts, created]);
        setContacts(nextList);
        resetForm(nextList.length + 1);
        toast.show('Emergency contact saved.', 'success');
      }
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
            const nextList = contacts.filter((c) => c.id !== item.id);
            setContacts(nextList);
            if (editingId === item.id) resetForm(nextList.length + 1);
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
              message="Add Primary (1), Secondary (2), and additional contacts so authorized hospitals see them in priority order."
            />
          ) : (
            <View style={styles.list}>
              {contacts.map((c) => (
                <View key={c.id} style={styles.card}>
                  <View style={styles.cardInfo}>
                    <View style={styles.cardTitleRow}>
                      <StatusPill label={formatContactPriorityLabel(c.priority_order)} tone={c.priority_order === 1 ? 'emergency' : 'info'} />
                      <Text style={styles.name}>{c.name}</Text>
                    </View>
                    <Text style={styles.meta}>
                      {c.relationship} · {c.phone}
                    </Text>
                  </View>
                  <Pressable
                    onPress={() => startEdit(c)}
                    accessibilityRole="button"
                    accessibilityLabel={`Edit ${c.name}`}
                    hitSlop={10}
                    style={styles.editBtn}
                  >
                    <Pencil size={16} color={colors.primary} />
                  </Pressable>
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
            <View style={styles.formHead}>
              <Text style={styles.formTitle}>{editingId ? 'Edit ICE Contact' : 'Add ICE Contact'}</Text>
              {editingId ? (
                <Pressable onPress={() => resetForm()} hitSlop={8}>
                  <Text style={styles.cancelEdit}>Cancel edit</Text>
                </Pressable>
              ) : null}
            </View>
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
            <View style={styles.prioSection}>
              <Text style={styles.prioLabel}>Priority order</Text>
              <View style={styles.prioChips}>
                {[1, 2, 3].map((p) => {
                  const active = priorityText === String(p);
                  return (
                    <Pressable
                      key={p}
                      onPress={() => setPriorityText(String(p))}
                      style={[styles.prioChip, active && styles.prioChipActive]}
                    >
                      <Text style={[styles.prioChipText, active && styles.prioChipTextActive]}>
                        {formatContactPriorityLabel(p)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <Input
                label="Or custom priority (1–20)"
                value={priorityText}
                onChangeText={(v) => setPriorityText(v.replace(/\D/g, '').slice(0, 2))}
                error={errors.priorityOrder}
                keyboardType="number-pad"
                placeholder="1"
              />
            </View>
            <Button
              title={editingId ? 'Update Emergency Contact' : 'Save Emergency Contact'}
              loading={saving}
              disabled={!userId}
              icon={editingId ? <Pencil size={16} color={colors.surface} /> : <Plus size={18} color={colors.surface} />}
              onPress={() => void handleSave()}
            />
          </View>

          <Text style={styles.note}>
            Protected by Row Level Security: private to your account and shared only with the authorized hospital caring for your active emergency.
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
    gap: 10,
  },
  cardInfo: { flex: 1, gap: 4 },
  cardTitleRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' },
  name: { fontFamily: fonts.bold, fontSize: 14, color: colors.navy },
  meta: { fontFamily: fonts.regular, fontSize: 12, color: colors.textMuted },
  editBtn: { width: 36, height: 36, borderRadius: 10, backgroundColor: '#EEF4FF', alignItems: 'center', justifyContent: 'center' },
  deleteBtn: { width: 36, height: 36, borderRadius: 10, backgroundColor: colors.emergencyTint, alignItems: 'center', justifyContent: 'center' },
  formCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.sosCard,
    padding: 16,
    borderWidth: 1,
    borderColor: colors.border,
    gap: 12,
  },
  formHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  formTitle: { fontFamily: fonts.bold, fontSize: 15, color: colors.navy },
  cancelEdit: { fontFamily: fonts.semibold, fontSize: 12, color: colors.primary },
  prioSection: { gap: 8 },
  prioLabel: { fontFamily: fonts.semibold, fontSize: 12, color: colors.navy },
  prioChips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  prioChip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 12, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.background },
  prioChipActive: { borderColor: colors.primary, backgroundColor: '#EEF4FF' },
  prioChipText: { fontFamily: fonts.semibold, fontSize: 11, color: colors.textMuted },
  prioChipTextActive: { color: colors.primary, fontFamily: fonts.bold },
  note: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted, textAlign: 'center' },
});
