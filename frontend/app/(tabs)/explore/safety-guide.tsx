import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { CircleCheck, FileQuestion, Hospital, Info } from 'lucide-react-native';
import { Button, EmptyState, Screen } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { ImageStandIn } from '@/components/home/ImageStandIn';
import { getArticle } from '@/constants/sampleContent';
import { discoveryImages } from '@/assets/images';
import { colors, fonts } from '@/theme';

const DEFAULT_ARTICLE = 'while-help-is-on-the-way';

/** Figma 19 · Emergency safety guide. Opened from Home and Explore cards (?id=...). */
export default function SafetyGuide() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const article = getArticle(id ? id : DEFAULT_ARTICLE);

  return (
    <Screen padded={false} background={colors.surface}>
      <View style={styles.wrap}>
        <AppBar title="Safety guide" backFallback="/explore" />
        {article ? (
          <View style={styles.content}>
            <View style={styles.image}>
              <ImageStandIn id="guide" category="PREPAREDNESS" height={126} source={discoveryImages.guide} />
            </View>
            <View style={styles.heading}>
              <Text style={styles.kicker}>{article.kicker}</Text>
              <Text style={styles.title} accessibilityRole="header">
                {article.title}
              </Text>
            </View>
            <View style={styles.steps}>
              {article.steps.map((s) => (
                <View key={s.title} style={styles.step}>
                  <CircleCheck size={19} color={colors.success} />
                  <View style={styles.stepText}>
                    <Text style={styles.stepTitle}>{s.title}</Text>
                    <Text style={styles.stepBody}>{s.body}</Text>
                  </View>
                </View>
              ))}
            </View>
            <View style={styles.reminder}>
              <Info size={17} color={colors.primary} />
              <Text style={styles.reminderText}>{article.reminder}</Text>
            </View>
            <Button
              title="Find Nearby Care"
              variant="secondary"
              icon={<Hospital size={20} color={colors.primary} />}
              onPress={() => router.push('/explore/hospitals')}
            />
          </View>
        ) : (
          <View style={styles.content}>
            <EmptyState
              icon={<FileQuestion size={40} color={colors.textMuted} />}
              title="This guide is not available yet"
              message="Only “While help is on the way” has been written so far. More guides will be added later."
              actionLabel="Open the available guide"
              onAction={() => router.replace({ pathname: '/explore/safety-guide', params: { id: DEFAULT_ARTICLE } })}
            />
          </View>
        )}
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  content: { paddingHorizontal: 24, paddingTop: 4, paddingBottom: 24, gap: 16 },
  image: { borderRadius: 20, overflow: 'hidden' },
  heading: { gap: 8 },
  kicker: { fontFamily: fonts.bold, fontSize: 11, letterSpacing: 1.3, color: colors.primary },
  title: { fontFamily: fonts.bold, fontSize: 22, lineHeight: 26, letterSpacing: -0.8, color: colors.navy },
  steps: { gap: 17 },
  step: { flexDirection: 'row', gap: 10, alignItems: 'flex-start' },
  stepText: { flex: 1, gap: 5 },
  stepTitle: { fontFamily: fonts.bold, fontSize: 13, color: colors.navy },
  stepBody: { fontFamily: fonts.regular, fontSize: 11, lineHeight: 16.5, color: colors.textMuted },
  reminder: {
    flexDirection: 'row',
    gap: 9,
    alignItems: 'flex-start',
    backgroundColor: colors.lightBlue,
    borderRadius: 14,
    padding: 13,
  },
  reminderText: { flex: 1, fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.text },
});
