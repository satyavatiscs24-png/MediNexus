import React, { useCallback, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import { Search, SearchX, SlidersHorizontal, X } from 'lucide-react-native';
import { EmptyState, Screen } from '@/components/ui';
import { AppBar } from '@/components/home/AppBar';
import { DiscoveryMasonry } from '@/components/home/DiscoveryMasonry';
import { openDiscovery } from '@/components/home/openDiscovery';
import { EXPLORE_FILTERS, EXPLORE_ITEMS, filterDiscovery, type ExploreFilter } from '@/constants/sampleContent';
import { colors, fonts, radius, sizes } from '@/theme';

/** Figma 18 · Explore. Search and the three category chips filter the sample guides on the device. */
export default function Explore() {
  const router = useRouter();
  const { focus } = useLocalSearchParams<{ focus?: string }>();
  const inputRef = useRef<TextInput>(null);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState<ExploreFilter>('for-you');

  // Home's search bar opens this screen with ?focus=1: raise the keyboard once, then clear the flag.
  useFocusEffect(
    useCallback(() => {
      if (focus === '1') {
        // No cleanup on purpose: clearing the param re-runs this effect, which must not cancel the timer.
        setTimeout(() => inputRef.current?.focus(), 250);
        router.setParams({ focus: undefined });
      }
    }, [focus, router]),
  );

  const items = useMemo(() => filterDiscovery(EXPLORE_ITEMS, filter, query), [filter, query]);
  const filtering = filter !== 'for-you' || query.trim().length > 0;
  const clearAll = () => {
    setQuery('');
    setFilter('for-you');
  };

  return (
    <Screen padded={false} background={colors.background}>
      <View style={styles.wrap}>
        <AppBar
          title="A little more prepared."
          right={
            <Pressable
              onPress={clearAll}
              disabled={!filtering}
              accessibilityRole="button"
              accessibilityLabel="Clear search and filters"
              accessibilityState={{ disabled: !filtering }}
              style={[styles.action, !filtering && { opacity: 0.4 }]}
            >
              <SlidersHorizontal size={22} color={colors.navy} />
            </Pressable>
          }
        />
        <View style={styles.body}>
          <Text style={styles.subtitle}>Helpful knowledge for life’s unexpected moments.</Text>

          <View style={styles.search}>
            <Search size={20} color={colors.textMuted} />
            <TextInput
              ref={inputRef}
              value={query}
              onChangeText={setQuery}
              placeholder="Search care & safety guides"
              placeholderTextColor={colors.textMuted}
              returnKeyType="search"
              autoCorrect={false}
              accessibilityLabel="Search care and safety guides"
              style={styles.searchInput}
            />
            {query.length > 0 ? (
              <Pressable onPress={() => setQuery('')} hitSlop={10} accessibilityRole="button" accessibilityLabel="Clear search">
                <X size={18} color={colors.textMuted} />
              </Pressable>
            ) : null}
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
            {EXPLORE_FILTERS.map((f) => {
              const active = f.id === filter;
              return (
                <Pressable
                  key={f.id}
                  onPress={() => setFilter(f.id)}
                  accessibilityRole="button"
                  accessibilityState={{ selected: active }}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text style={[styles.chipText, active && styles.chipTextActive]}>{f.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <Text style={styles.heading} accessibilityRole="header">
            Ready for the everyday
          </Text>

          {items.length === 0 ? (
            <EmptyState
              icon={<SearchX size={36} color={colors.textMuted} />}
              title="No guides match"
              message="Try a different word, or clear the search and filters."
              actionLabel="Clear search and filters"
              onAction={clearAll}
            />
          ) : (
            <DiscoveryMasonry
              items={items}
              keepFigmaColumns={!filtering}
              columnGap={14}
              onOpen={(item) => openDiscovery(router, item)}
            />
          )}
          <Text style={styles.note}>Sample content for demonstration. Guides are not medical advice.</Text>
        </View>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  wrap: { width: '100%', maxWidth: 560, alignSelf: 'center' },
  action: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  body: { paddingHorizontal: sizes.screenPadding, paddingTop: 8, paddingBottom: 24, gap: 18 },
  subtitle: { fontFamily: fonts.regular, fontSize: 13, lineHeight: 19.5, color: colors.textMuted },
  search: {
    height: sizes.searchHeight,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: 14,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: 1,
    borderRadius: radius.input,
  },
  searchInput: { flex: 1, fontFamily: fonts.regular, fontSize: 12, color: colors.navy, paddingVertical: 0 },
  chips: { gap: 8 },
  chip: {
    height: 40,
    paddingHorizontal: 14,
    borderRadius: 12,
    backgroundColor: colors.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chipActive: { backgroundColor: colors.primary },
  chipText: { fontFamily: fonts.regular, fontSize: 11, color: colors.textMuted },
  chipTextActive: { color: colors.surface },
  heading: { fontFamily: fonts.regular, fontSize: 17, color: colors.navy },
  note: { fontFamily: fonts.regular, fontSize: 10, lineHeight: 15, color: colors.textMuted, textAlign: 'center' },
});
