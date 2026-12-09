import React, { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ambulance, FileCheck2, LogOut } from 'lucide-react-native';
import type { AmbulanceType } from '@lifesaver/shared-types';
import { DriverHeader } from '@/components/DriverHeader';
import { FormInput } from '@/components/FormInput';
import { PrimaryButton } from '@/components/PrimaryButton';
import { useDriverAuth } from '@/context/DriverAuthContext';
import { DRIVER_ROUTES } from '@/navigation/routes';
import { driverConfig } from '@/services/config';
import { RegistrationError, submitDriverRegistration } from '@/services/driverRegistration';
import {
  COUNTRIES,
  findCountry,
  isFutureIsoDate,
  isValidFullName,
  isValidLicenceNumber,
  isValidPhone,
  isValidVehicleRegistration,
  toE164,
} from '@/services/validation';
import { colors, fonts, fontSizes, radius, spacing } from '@/theme/tokens';

export default function DriverApplyScreen() {
  const router = useRouter();
  const { user, snapshot, refreshDriverStatus, signOut } = useDriverAuth();

  const metaName = typeof user?.user_metadata?.full_name === 'string' ? user.user_metadata.full_name : '';
  const [fullName, setFullName] = useState(metaName);
  const [mobileNational, setMobileNational] = useState('');
  const [licenceNumber, setLicenceNumber] = useState('');
  const [licenceExpiry, setLicenceExpiry] = useState('');
  const [ambulanceRegistration, setAmbulanceRegistration] = useState('');
  const [ambulanceType, setAmbulanceType] = useState<AmbulanceType>('ALS');
  const [vehicleModel, setVehicleModel] = useState('');
  const [fitnessExpiry, setFitnessExpiry] = useState('');
  const [insuranceExpiry, setInsuranceExpiry] = useState('');
  const [licenceDocRef, setLicenceDocRef] = useState('');
  const [rcFitnessDocRef, setRcFitnessDocRef] = useState('');
  const [insuranceDocRef, setInsuranceDocRef] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const country = findCountry(driverConfig.defaultDialCode);

  useEffect(() => {
    if (snapshot?.latestApplication?.status === 'pending' || snapshot?.eligibility === 'pending') {
      router.replace(DRIVER_ROUTES.verificationStatus);
    }
  }, [router, snapshot]);

  const onSubmit = async () => {
    setErrorMsg(null);
    if (!user) {
      router.replace(DRIVER_ROUTES.login);
      return;
    }
    if (!isValidFullName(fullName)) {
      setErrorMsg('Enter your full legal name.');
      return;
    }
    if (!isValidPhone(mobileNational, country)) {
      setErrorMsg(`Enter a valid ${country.minDigits}-digit contact phone number.`);
      return;
    }
    if (!isValidLicenceNumber(licenceNumber)) {
      setErrorMsg('Enter a valid driving licence number (5–30 characters).');
      return;
    }
    if (!isFutureIsoDate(licenceExpiry)) {
      setErrorMsg('Enter driving licence expiry in YYYY-MM-DD format (future date).');
      return;
    }
    if (!isValidVehicleRegistration(ambulanceRegistration)) {
      setErrorMsg('Enter a valid ambulance registration number (e.g. KA-01-LS-108).');
      return;
    }
    if (vehicleModel.trim().length < 2) {
      setErrorMsg('Enter ambulance make / model.');
      return;
    }
    if (!isFutureIsoDate(fitnessExpiry) || !isFutureIsoDate(insuranceExpiry)) {
      setErrorMsg('Enter future fitness & insurance expiry dates (YYYY-MM-DD).');
      return;
    }
    if (!licenceDocRef.trim() || !rcFitnessDocRef.trim() || !insuranceDocRef.trim()) {
      setErrorMsg('Provide all three verification document references/IDs before submitting.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitDriverRegistration(user.id, {
        fullName,
        mobile: toE164(mobileNational, country.dial),
        licenceNumber,
        licenceExpiry,
        ambulanceRegistration,
        ambulanceType,
        vehicleModel,
        fitnessExpiry,
        insuranceExpiry,
        licenceDocRef,
        rcFitnessDocRef,
        insuranceDocRef,
      });
      await refreshDriverStatus();
      router.replace({
        pathname: DRIVER_ROUTES.verificationStatus,
        params: res.verificationWarning ? { warn: res.verificationWarning } : undefined,
      });
    } catch (err) {
      const e = err instanceof RegistrationError ? err : null;
      setErrorMsg(e ? e.message : 'Unable to submit registration.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom']}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
          <DriverHeader title="Driver Onboarding" subtitle="Step 2 of 2 · Credentials & Verification" />

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>1. Driver Details</Text>
            <FormInput label="Full Legal Name" value={fullName} onChangeText={setFullName} autoCapitalize="words" placeholder="Rohit Kumar" />
            <FormInput
              label={`Mobile Phone (${country.dial})`}
              value={mobileNational}
              onChangeText={setMobileNational}
              keyboardType="phone-pad"
              placeholder={country.example}
              helper={`Normalized to E.164 ${COUNTRIES[0].dial}...`}
            />
            <FormInput label="Driving Licence Number" value={licenceNumber} onChangeText={setLicenceNumber} autoCapitalize="characters" placeholder="KA012021000111" />
            <FormInput label="Licence Expiry Date" value={licenceExpiry} onChangeText={setLicenceExpiry} placeholder="2030-05-01" helper="Format: YYYY-MM-DD" />
          </View>

          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <Ambulance size={18} color={colors.navy} />
              <Text style={styles.sectionTitle}>2. Ambulance & Vehicle Details</Text>
            </View>
            <FormInput label="Ambulance Registration" value={ambulanceRegistration} onChangeText={setAmbulanceRegistration} autoCapitalize="characters" placeholder="KA-01-LS-108" />

            <View style={styles.typeBlock}>
              <Text style={styles.fieldLabel}>Ambulance Class</Text>
              <View style={styles.typeRow}>
                {(['ALS', 'BLS'] as const).map((t) => (
                  <Pressable
                    key={t}
                    onPress={() => setAmbulanceType(t)}
                    style={[styles.typeChip, ambulanceType === t && styles.typeChipActive]}
                  >
                    <Text style={[styles.typeChipText, ambulanceType === t && styles.typeChipTextActive]}>
                      {t === 'ALS' ? 'ALS · Advanced Life Support' : 'BLS · Basic Life Support'}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>

            <FormInput label="Vehicle Make & Model" value={vehicleModel} onChangeText={setVehicleModel} autoCapitalize="words" placeholder="Force Traveller Ambulance" />
            <FormInput label="Vehicle Fitness Expiry" value={fitnessExpiry} onChangeText={setFitnessExpiry} placeholder="2028-12-31" helper="Format: YYYY-MM-DD" />
            <FormInput label="Commercial Insurance Expiry" value={insuranceExpiry} onChangeText={setInsuranceExpiry} placeholder="2028-06-30" helper="Format: YYYY-MM-DD" />
          </View>

          <View style={styles.card}>
            <View style={styles.sectionHeader}>
              <FileCheck2 size={18} color={colors.primary} />
              <Text style={styles.sectionTitle}>3. Verification Documents</Text>
            </View>
            <Text style={styles.helperNote}>
              Submitted securely via `/api/v1/verification/submit` (`verification_records`) linked to your driver application. Admin approval is required before going online.
            </Text>
            <FormInput label="Driving Licence Certificate ID / Ref" value={licenceDocRef} onChangeText={setLicenceDocRef} placeholder="DL-DOC-KA01-2026" />
            <FormInput label="RC & Fitness Certificate Ref" value={rcFitnessDocRef} onChangeText={setRcFitnessDocRef} placeholder="RC-FIT-KA01LS108" />
            <FormInput label="Vehicle Insurance Policy Ref" value={insuranceDocRef} onChangeText={setInsuranceDocRef} placeholder="INS-POL-889912" />
          </View>

          {errorMsg ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{errorMsg}</Text>
            </View>
          ) : null}

          <PrimaryButton
            label="Submit Driver Application & Verification"
            variant="emergency"
            loading={submitting}
            onPress={onSubmit}
          />

          <Pressable
            onPress={async () => {
              await signOut();
              router.replace(DRIVER_ROUTES.login);
            }}
            style={styles.logoutRow}
          >
            <LogOut size={15} color={colors.textMuted} />
            <Text style={styles.logoutText}>Sign Out</Text>
          </Pressable>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.background },
  scroll: { padding: spacing.xl, gap: spacing.lg, paddingBottom: 40 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.card,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  sectionTitle: { fontFamily: fonts.bold, fontSize: fontSizes.cardTitle, color: colors.navy },
  fieldLabel: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.text },
  typeBlock: { gap: 6 },
  typeRow: { flexDirection: 'row', gap: spacing.sm },
  typeChip: {
    flex: 1,
    borderWidth: 1.5,
    borderColor: colors.border,
    borderRadius: radius.input,
    paddingVertical: 12,
    paddingHorizontal: 10,
    alignItems: 'center',
  },
  typeChipActive: { borderColor: colors.navy, backgroundColor: colors.lightBlue },
  typeChipText: { fontFamily: fonts.semibold, fontSize: fontSizes.caption, color: colors.textMuted, textAlign: 'center' },
  typeChipTextActive: { color: colors.navy },
  helperNote: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted, lineHeight: 17 },
  errorBox: {
    backgroundColor: colors.emergencyTint,
    borderWidth: 1,
    borderColor: colors.emergencyBorder,
    borderRadius: radius.input,
    padding: spacing.md,
  },
  errorText: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.emergency },
  logoutRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', gap: 6, paddingVertical: spacing.sm },
  logoutText: { fontFamily: fonts.semibold, fontSize: fontSizes.body, color: colors.textMuted },
});
