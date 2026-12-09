import { firstName, greetingFor, initials, resolveEmail, resolveFullName, resolvePhone, roleLabel, validatePersonalProfile } from '../utils/profile';

describe('profile helpers', () => {
  it('prefers the profile row, then sign-up metadata', () => {
    expect(resolveFullName({ full_name: ' Maya Patel ' }, null)).toBe('Maya Patel');
    expect(resolveFullName(null, { user_metadata: { full_name: 'Ravi K' } })).toBe('Ravi K');
    expect(resolveFullName({ full_name: '' }, { user_metadata: { full_name: 'Ravi K' } })).toBe('Ravi K');
    expect(resolveFullName(null, null)).toBe('');
  });
  it('resolves email and phone', () => {
    expect(resolveEmail({ email: 'a@b.co' }, { email: 'x@y.co' })).toBe('a@b.co');
    expect(resolveEmail(null, { email: 'x@y.co' })).toBe('x@y.co');
    expect(resolvePhone(null, { user_metadata: { phone: '+919876543210' } })).toBe('+919876543210');
    expect(resolvePhone(null, null)).toBe('');
  });
  it('builds initials', () => {
    expect(initials('Maya Patel')).toBe('MP');
    expect(initials('maya')).toBe('M');
    expect(initials('A B C')).toBe('AC');
    expect(initials('', 'zed@x.co')).toBe('Z');
    expect(initials('')).toBe('?');
  });
  it('greets by first name and falls back to the Figma copy', () => {
    expect(firstName('  Maya   Patel')).toBe('Maya');
    expect(greetingFor('Maya Patel')).toBe('Hello, Maya!');
    expect(greetingFor('')).toBe('Hello, Welcome to LifeSaver!');
  });
  it('labels roles', () => {
    expect(roleLabel('citizen')).toBe('Citizen');
    expect(roleLabel('hospital_staff')).toBe('Hospital staff');
    expect(roleLabel('some_new_role')).toBe('some new role');
  });
});

import { maskedPhone } from '../utils/profile';
describe('maskedPhone', () => {
  it('masks all but the last four digits and keeps the dial code', () => {
    expect(maskedPhone('+919876543210')).toBe('+91 ••• ••• 3210');
    expect(maskedPhone('+12025550148')).toBe('+1 ••• ••• 0148');
    expect(maskedPhone('+971501234567')).toBe('+971 ••• ••• 4567');
  });
  it('handles missing numbers', () => {
    expect(maskedPhone('')).toBe('No mobile number');
    expect(maskedPhone('12')).toBe('No mobile number');
  });
});

describe('validatePersonalProfile', () => {
  it('validates and normalizes full name, phone, address, city, state, and pin_code', () => {
    const ok = validatePersonalProfile({
      fullName: '  Maya Patel ',
      phone: '9876543210',
      homeAddress: '14 Residency Cross',
      city: 'Bengaluru',
      state: 'Karnataka',
      pinCode: '560025',
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.value.full_name).toBe('Maya Patel');
      expect(ok.value.phone).toBe('+919876543210');
      expect(ok.value.home_address).toBe('14 Residency Cross');
      expect(ok.value.pin_code).toBe('560025');
    }

    const bad = validatePersonalProfile({
      fullName: 'A',
      phone: '12',
      homeAddress: '',
      city: '',
      state: '',
      pinCode: '12',
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) {
      expect(bad.errors.fullName).toBeTruthy();
      expect(bad.errors.phone).toBeTruthy();
      expect(bad.errors.pinCode).toBeTruthy();
    }
  });
});
