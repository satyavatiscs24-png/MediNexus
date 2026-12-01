import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Card, ListRow, Screen, ScreenHeader, StatusPill } from '@/components/ui';
import { SCREENS } from '@/constants/screens';
import { colors, fonts, fontSizes } from '@/theme';

/** Development index: jump to any of the 25 Figma screens. Remove or hide before release. */
export default function DevIndex() {
  const router = useRouter();
  return (
    <Screen>
      <ScreenHeader title="Dev · all 25 screens" showBack />
      <Text style={styles.hint}>
        Every Figma screen, in design order. Screens 24 and 25 are layout variants of screen 11.
      </Text>
      <Card>
        {SCREENS.map((s, i) => (
          <View key={s.number} style={i > 0 && styles.divider}>
            <ListRow
              testID={`dev-screen-${s.number}`}
              title={`${String(s.number).padStart(2, '0')} · ${s.name}`}
              subtitle={`${s.route} · Phase ${s.phase}`}
              onPress={() => router.push(s.route)}
            />
            {s.status === 'placeholder' ? <StatusPill label="Placeholder" tone="warning" /> : null}
          </View>
        ))}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  hint: { fontFamily: fonts.regular, fontSize: fontSizes.label, color: colors.textMuted, marginBottom: 12 },
  divider: { borderTopWidth: 1, borderTopColor: colors.border },
});
