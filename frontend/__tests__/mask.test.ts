import { formatCountdown, maskContact, maskEmail, maskPhone } from '../utils/mask';

describe('masking (matches the Figma copy)', () => {
  it('masks emails', () => {
    expect(maskEmail('anita@example.com')).toBe('a••••@example.com');
    expect(maskEmail('not-an-email')).toBe('not-an-email');
  });
  it('masks phone numbers', () => {
    expect(maskPhone('+12025550148', '+1')).toBe('+1 ••• ••• 0148');
    expect(maskPhone('+919876543210', '+91')).toBe('+91 ••• ••• 3210');
  });
  it('picks the right mask for either contact', () => {
    expect(maskContact('anita@example.com')).toBe('a••••@example.com');
    expect(maskContact('+919876543210', '+91')).toBe('+91 ••• ••• 3210');
  });
});

describe('countdown label', () => {
  it('formats mm:ss like "Resend code in 00:42"', () => {
    expect(formatCountdown(42)).toBe('00:42');
    expect(formatCountdown(60)).toBe('01:00');
    expect(formatCountdown(0)).toBe('00:00');
    expect(formatCountdown(-5)).toBe('00:00');
  });
});
