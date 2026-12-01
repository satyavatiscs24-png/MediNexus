import { firstName, greetingFor, initials, resolveEmail, resolveFullName, resolvePhone, roleLabel } from '../utils/profile';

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
