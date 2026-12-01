import { SCREENS } from '@/constants/screens';
import { DEFAULT_NOTIFICATION_PREFS, LANGUAGE_OPTIONS, validateEmergencyContact } from '@/utils/accountExtras';

describe('Phase 11 privacy, contacts & notification helpers', () => {
  it('marks all 25 Figma screens as implemented', () => {
    expect(SCREENS.every((s) => s.status === 'implemented')).toBe(true);
  });

  it('validates emergency contact inputs and normalizes phone', () => {
    const ok = validateEmergencyContact('Ananya Sharma', '9876543210', 'Sister', '+91');
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.name).toBe('Ananya Sharma');
      expect(ok.value.relationship).toBe('Sister');
      expect(ok.value.phone).toBe('+919876543210');
    }

    const bad = validateEmergencyContact('A', '123', '', '+91');
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.name).toBeTruthy();
      expect(bad.errors.phone).toBeTruthy();
    }
  });

  it('exposes safe default notification flags and 3 supported languages', () => {
    expect(DEFAULT_NOTIFICATION_PREFS.trip_updates).toBe(true);
    expect(DEFAULT_NOTIFICATION_PREFS.sms_fallback).toBe(false);
    expect(LANGUAGE_OPTIONS.map((l) => l.code)).toEqual(['en', 'hi', 'kn']);
  });
});
