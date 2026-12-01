import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Button, Card, Screen, StatusPill } from '@/components/ui';
import { getScreen, SCREENS } from '@/constants/screens';
import { colors, fonts, fontSizes } from '@/theme';

/**
 * Phase 2 stand-in for a Figma screen. It proves the route exists, shows which Figma frame
 * it will reproduce, and lets you step through all 25 screens in design order.
 * Each real screen replaces this component in its own phase.
 */
export function PlaceholderScreen({ number }: { number: number }) {
  const router = useRouter();
  const spec = getScreen(number);
  const prev = SCREENS.find((s) => s.number === number - 1);
  const next = SCREENS.find((s) => s.number === number + 1);

  return (
    <Screen>
      <View style={styles.stack}>
        <StatusPill label="PLACEHOLDER · UI NOT BUILT YET" tone="warning" />
        <Text style={styles.number}>Screen {String(spec.number).padStart(2, '0')}</Text>
        <Text style={styles.title}>{spec.name}</Text>

        <Card>
          <Row k="Figma frame" v={`${String(spec.number).padStart(2, '0')} ${spec.name}`} />
          <Row k="Figma node" v={spec.figmaNodeId} />
          <Row k="Frame size" v={spec.size} />
          <Row k="Route" v={spec.route} />
          <Row k="Tab bar in Figma" v={spec.tabBar ? 'Yes' : 'No'} />
          <Row k="Built in" v={`Phase ${spec.phase}`} />
          {spec.note ? <Text style={styles.note}>{spec.note}</Text> : null}
        </Card>

        <View style={styles.nav}>
          {prev ? (
            <Button
              title={`← ${String(prev.number).padStart(2, '0')} ${prev.name}`}
              variant="secondary"
              onPress={() => router.push(prev.route)}
            />
          ) : null}
          {next ? (
            <Button
              title={`${String(next.number).padStart(2, '0')} ${next.name} →`}
              onPress={() => router.push(next.route)}
            />
          ) : null}
          <Button title="Dev: all 25 screens" variant="secondary" onPress={() => router.push('/dev')} />
        </View>
      </View>
    </Screen>
  );
}

function Row({ k, v }: { k: string; v: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.key}>{k}</Text>
      <Text style={styles.val}>{v}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 14 },
  number: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.primary },
  title: { fontFamily: fonts.bold, fontSize: fontSizes.title, color: colors.navy },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 5 },
  key: { fontFamily: fonts.regular, fontSize: fontSizes.label, color: colors.textMuted },
  val: { fontFamily: fonts.semibold, fontSize: fontSizes.label, color: colors.text, flexShrink: 1, textAlign: 'right' },
  note: { fontFamily: fonts.regular, fontSize: fontSizes.caption, color: colors.textMuted, marginTop: 8 },
  nav: { gap: 10, marginTop: 6 },
});
