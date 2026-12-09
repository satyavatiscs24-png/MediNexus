import { SCREENS } from '@/constants/screens';
import {
  DEFAULT_NOTIFICATION_PREFS,
  LANGUAGE_OPTIONS,
  formatContactPriorityLabel,
  sortContactsByPriority,
  validateEmergencyContact,
  validateMedicalProfile,
} from '@/utils/accountExtras';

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

  it('sorts emergency contacts by priority order and formats labels cleanly', () => {
    expect(formatContactPriorityLabel(1)).toBe('Primary (1)');
    expect(formatContactPriorityLabel(2)).toBe('Secondary (2)');
    expect(formatContactPriorityLabel(3)).toBe('Third (3)');
    expect(formatContactPriorityLabel(5)).toBe('Priority #5');

    const sorted = sortContactsByPriority([
      { id: 'c3', user_id: 'u1', name: 'Friend', relationship: 'Friend', phone: '+919000000003', priority_order: 3 },
      { id: 'c1', user_id: 'u1', name: 'Father', relationship: 'Father', phone: '+919000000001', priority_order: 1 },
      { id: 'c2', user_id: 'u1', name: 'Mother', relationship: 'Mother', phone: '+919000000002', priority_order: 2 },
    ]);
    expect(sorted.map((c) => c.priority_order)).toEqual([1, 2, 3]);
  });

  it('validates optional medical profile vitals and bounds cleanly', () => {
    const ok = validateMedicalProfile({
      bloodGroup: 'o+',
      heightCm: '170.5',
      weightKg: '65',
      restingHeartRate: '74',
      allergies: 'None',
      chronicConditions: 'Asthma',
      medicalNotes: 'Inhaler in bag',
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.blood_group).toBe('O+');
      expect(ok.value.height_cm).toBe(170.5);
      expect(ok.value.resting_heart_rate).toBe(74);
    }

    const bad = validateMedicalProfile({
      bloodGroup: 'Z+',
      heightCm: '10',
      weightKg: '500',
      restingHeartRate: '300',
      allergies: '',
      chronicConditions: '',
      medicalNotes: '',
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.blood_group).toBeTruthy();
      expect(bad.errors.height_cm).toBeTruthy();
      expect(bad.errors.weight_kg).toBeTruthy();
      expect(bad.errors.resting_heart_rate).toBeTruthy();
    }
  });
});
