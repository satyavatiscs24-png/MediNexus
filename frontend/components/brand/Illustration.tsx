import React from 'react';
import { Image } from 'react-native';
import Svg, { Circle, Ellipse, Rect } from 'react-native-svg';
import type { ImageSourcePropType } from 'react-native';
import { colors } from '@/theme';

/**
 * STAND-IN ambulance drawing.
 * The real illustrations are raster images in Figma (splash and welcome) that could not be
 * downloaded automatically. Export them as PNG, put them in assets/images, and set them in
 * assets/images/index.ts. They are then used automatically in place of this drawing.
 */
function AmbulanceDrawing({ width, height }: { width: number; height: number }) {
  return (
    <Svg width={width} height={height} viewBox="0 0 345 295" accessibilityLabel="Ambulance illustration">
      <Ellipse cx="172" cy="262" rx="150" ry="14" fill="#000000" opacity={0.18} />
      {/* body */}
      <Rect x="30" y="92" width="200" height="130" rx="20" fill="#FFFFFF" />
      {/* cab */}
      <Rect x="222" y="124" width="92" height="98" rx="18" fill="#E3EEFF" />
      <Rect x="238" y="138" width="56" height="34" rx="8" fill={colors.primary} opacity={0.65} />
      {/* stripe */}
      <Rect x="30" y="182" width="284" height="12" fill={colors.primary} />
      {/* medical cross */}
      <Rect x="112" y="112" width="20" height="58" rx="4" fill={colors.emergency} />
      <Rect x="93" y="131" width="58" height="20" rx="4" fill={colors.emergency} />
      {/* beacon */}
      <Rect x="108" y="74" width="62" height="16" rx="8" fill={colors.emergency} />
      {/* wheels */}
      <Circle cx="92" cy="224" r="30" fill={colors.navy} />
      <Circle cx="92" cy="224" r="12" fill={colors.splashCaption} />
      <Circle cx="268" cy="224" r="30" fill={colors.navy} />
      <Circle cx="268" cy="224" r="12" fill={colors.splashCaption} />
    </Svg>
  );
}

export interface IllustrationProps {
  /** A required PNG from assets/images. When null, the stand-in drawing is shown. */
  source: ImageSourcePropType | null;
  width: number;
  height: number;
}

export function Illustration({ source, width, height }: IllustrationProps) {
  if (source) {
    return <Image source={source} style={{ width, height }} resizeMode="cover" accessibilityIgnoresInvertColors />;
  }
  return <AmbulanceDrawing width={width} height={height} />;
}
