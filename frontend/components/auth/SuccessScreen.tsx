import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { ArrowRight } from 'lucide-react-native';
import { LifeSaverMark } from '@/components/brand/LifeSaverMark';
import { Button, Screen } from '@/components/ui';
import { AuthIntro, PrivacyNote, SuccessSeal } from './AuthParts';
import { colors, fonts } from '@/theme';

export interface SuccessScreenProps {
  icon: React.ReactNode;
  label: string;
  title: string;
  body: string;
  buttonTitle: string;
  onPress: () => void;
  note: string;
}

/** Shared layout of Figma screens 05 (Account verified) and 10 (Password reset success). */
export function SuccessScreen({ icon, label, title, body, buttonTitle, onPress, note }: SuccessScreenProps) {
  return (
    <Screen padded={false}>
      <View style={styles.page}>
        <LifeSaverMark size={40} />
        <View style={styles.center}>
          <SuccessSeal>{icon}</SuccessSeal>
          <Text style={styles.label}>{label}</Text>
          <AuthIntro title={title} subtitle={body} gap={12} />
        </View>
        <Button
          title={buttonTitle}
          onPress={onPress}
          icon={<ArrowRight size={20} color={colors.surface} />}
        />
        <PrivacyNote text={note} />
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, padding: 24, gap: 28, alignItems: 'center' },
  center: { flexGrow: 1, alignSelf: 'stretch', alignItems: 'center', justifyContent: 'center', gap: 28 },
  label: { fontFamily: fonts.bold, fontSize: 11, letterSpacing: 1.5, color: colors.success },
});
