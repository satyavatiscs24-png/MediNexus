import React, { useRef } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';

export interface GradientStop {
  offset: number; // 0 to 1
  color: string;
}

export interface GradientBackgroundProps {
  stops: readonly GradientStop[];
  /** Default is top to bottom. */
  direction?: 'vertical' | 'horizontal';
  radius?: number;
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
}

let counter = 0;

/** A gradient fill built with react-native-svg (already installed), so no extra dependency is needed. */
export function GradientBackground({
  stops,
  direction = 'vertical',
  radius = 0,
  style,
  children,
}: GradientBackgroundProps) {
  const id = useRef(`ls-grad-${(counter += 1)}`).current;
  const x2 = direction === 'horizontal' ? 1 : 0;
  const y2 = direction === 'vertical' ? 1 : 0;

  return (
    <View style={[{ overflow: 'hidden', borderRadius: radius }, style]}>
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" preserveAspectRatio="none">
        <Defs>
          <LinearGradient id={id} x1="0" y1="0" x2={String(x2)} y2={String(y2)}>
            {stops.map((s) => (
              <Stop key={s.offset} offset={String(s.offset)} stopColor={s.color} />
            ))}
          </LinearGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
      {children}
    </View>
  );
}
