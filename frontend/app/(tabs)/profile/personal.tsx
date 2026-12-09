import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Home, Mail, MapPin, Phone, UserRound } from 'lucide-react-native';
import { Button, Input, Screen } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { useToast } from '@/context/ToastContext';
import { useProfile } from '@/hooks/useProfile';
import { config } from '@/services/config';
import { ProfileError, updatePersonalProfile } from '@/services/profile';
import { colors, fonts, sizes } from '@/theme';
import { validatePersonalProfile, type PersonalProfileErrors } from '@/utils/profile';

/**
 * Personal information (Profile > Personal information).
 * Allows editing name, mobile number, home address, city, state, and PIN code.
 */
export default function PersonalInformation() {
  const router = useRouter();
  const toast = useToast();
  const { userId, fullName, email, phone, homeAddress, city, state, pinCode, status, refresh } = useProfile();

  const [nameDraft, setNameDraft] = useState('');
  const [phoneDraft, setPhoneDraft] = useState('');
  const [addressDraft, setAddressDraft] = useState('');
  const [cityDraft, setCityDraft] = useState('');
  const [stateDraft, setStateDraft] = useState('');
  const [pinDraft, setPinDraft] = useState('');
  const [initialized, setInitialized] = useState(false);
  const [errors, setErrors] = useState<PersonalProfileErrors>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (status === 'ready' && !initialized) {
      setNameDraft(fullName);
      setPhoneDraft(phone);
      setAddressDraft(homeAddress);
      setCityDraft(city);
      setStateDraft(state);
      setPinDraft(pinCode);
      setInitialized(true);
    }
  }, [status, initialized, fullName, phone, homeAddress, city, state, pinCode]);

  const changed =
    nameDraft.trim() !== fullName.trim() ||
    phoneDraft.trim() !== phone.trim() ||
    addressDraft.trim() !== homeAddress.trim() ||
    cityDraft.trim() !== city.trim() ||
    stateDraft.trim() !== state.trim() ||
    pinDraft.trim() !== pinCode.trim();

  const save = async () => {
    if (!userId || saving) return;
    const check = validatePersonalProfile(
      {
        fullName: nameDraft,
        phone: phoneDraft,
        homeAddress: addressDraft,
        city: cityDraft,
        state: stateDraft,
        pinCode: pinDraft,
      },
      config.defaultDialCode,
    );
    if (!check.ok) {
      setErrors(check.errors);
      return;
    }
    setErrors({});
    setSaving(true);
    try {
      await updatePersonalProfile(userId, check.value);
      refresh();
      toast.show('Personal details updated.', 'success');
      router.back();
    } catch (e) {
      toast.show(e instanceof ProfileError ? e.message : 'Could not save your changes. Please try again.', 'error');
      setSaving(false);
    }
  };

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar title="Personal information" backFallback="/profile" />
        <View style={styles.content}>
          <View style={styles.card}>
            <Input
              label="Full name"
              value={nameDraft}
              onChangeText={setNameDraft}
              error={errors.fullName}
              autoCapitalize="words"
              autoComplete="name"
              textContentType="name"
              editable={!saving && status !== 'loading'}
              leftIcon={<UserRound size={sizes.inputIcon} color={colors.placeholder} />}
            />
            <Input
              label="Mobile number"
              value={phoneDraft}
              onChangeText={setPhoneDraft}
              error={errors.phone}
              keyboardType="phone-pad"
              autoComplete="tel"
              placeholder="+91 98765 43210"
              editable={!saving && status !== 'loading'}
              leftIcon={<Phone size={sizes.inputIcon} color={colors.placeholder} />}
            />
            <Input
              label="Email"
              value={email}
              editable={false}
              leftIcon={<Mail size={sizes.inputIcon} color={colors.placeholder} />}
            />
            <Input
              label="Home address"
              value={addressDraft}
              onChangeText={setAddressDraft}
              error={errors.homeAddress}
              placeholder="House / street / locality"
              multiline
              maxLength={300}
              editable={!saving && status !== 'loading'}
              leftIcon={<Home size={sizes.inputIcon} color={colors.placeholder} />}
            />
            <Input
              label="City"
              value={cityDraft}
              onChangeText={setCityDraft}
              error={errors.city}
              placeholder="e.g. Bengaluru"
              autoCapitalize="words"
              editable={!saving && status !== 'loading'}
              leftIcon={<MapPin size={sizes.inputIcon} color={colors.placeholder} />}
            />
            <Input
              label="State"
              value={stateDraft}
              onChangeText={setStateDraft}
              error={errors.state}
              placeholder="e.g. Karnataka"
              autoCapitalize="words"
              editable={!saving && status !== 'loading'}
            />
            <Input
              label="PIN code"
              value={pinDraft}
              onChangeText={(v) => setPinDraft(v.replace(/\D/g, '').slice(0, 10))}
              error={errors.pinCode}
              keyboardType="number-pad"
              placeholder="e.g. 560001"
              editable={!saving && status !== 'loading'}
            />
            <Text style={styles.hint}>Email cannot be changed here without re-verification.</Text>
          </View>
          <Button title="Save changes" loading={saving} disabled={!changed} onPress={() => void save()} />
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  content: { paddingHorizontal: sizes.screenPadding, paddingTop: 12, paddingBottom: 24, gap: 18 },
  card: { backgroundColor: colors.surface, borderRadius: 20, padding: 18, gap: 16 },
  hint: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16, color: colors.textMuted },
});
