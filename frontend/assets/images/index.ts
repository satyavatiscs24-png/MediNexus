import type { ImageSourcePropType } from 'react-native';

/**
 * Figma raster illustrations.
 *
 * 1. In Figma, select "Emergency care illustration" (splash, node 2:49873) and
 *    "Connected care illustration" (welcome, node 2:49897). Export each as PNG at 3x.
 * 2. Save them in this folder as splash-illustration.png and welcome-illustration.png.
 * 3. Replace each `null` below with the require line shown in its comment.
 *
 * While a value is null, a drawn stand-in ambulance is shown instead.
 */
export const splashIllustration: ImageSourcePropType | null = null; // require('./splash-illustration.png')
export const welcomeIllustration: ImageSourcePropType | null = null; // require('./welcome-illustration.png')

/**
 * Editorial photos for the Home and Explore discovery cards (Figma nodes "Editorial image").
 * Keys are discovery item ids from `constants/sampleContent.ts` (h1-h4 on Home, e1-e6 on Explore).
 * Add `h1: require('./discovery-h1.png')` etc. after exporting from Figma. Missing keys use a drawn stand-in.
 */
export const discoveryImages: Record<string, ImageSourcePropType | null | undefined> = {};
