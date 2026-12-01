import fs from 'fs';
import path from 'path';
import { SCREENS } from '@/constants/screens';

describe('Figma screen registry', () => {
  it('lists all 25 screens in design order', () => {
    expect(SCREENS).toHaveLength(25);
    SCREENS.forEach((s, i) => expect(s.number).toBe(i + 1));
  });

  it('has a unique Figma node id for each screen', () => {
    const ids = SCREENS.map((s) => s.figmaNodeId);
    expect(new Set(ids).size).toBe(25);
  });

  it('has a route file on disk for every screen', () => {
    const appDir = path.join(__dirname, '..', 'app');
    SCREENS.forEach((s) => {
      expect(fs.existsSync(path.join(appDir, s.file))).toBe(true);
    });
  });
});
