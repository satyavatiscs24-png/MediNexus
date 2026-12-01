import type { Router } from 'expo-router';
import type { DiscoveryItem } from '@/constants/sampleContent';

/** Opens the screen behind a discovery card. Hospital cards go to Nearby hospitals (built in Phase 9). */
export function openDiscovery(router: Router, item: DiscoveryItem): void {
  if (item.kind === 'hospitals') {
    router.push('/explore/hospitals');
    return;
  }
  router.push({ pathname: '/explore/safety-guide', params: { id: item.articleId ?? '' } });
}
