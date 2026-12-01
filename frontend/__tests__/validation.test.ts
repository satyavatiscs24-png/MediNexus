import {
  COUNTRIES,
  classifyIdentifier,
  findCountry,
  identifierToPhone,
  isEmail,
  isPasswordStrong,
  isValidFullName,
  isValidPhone,
  passwordRules,
  toE164,
} from '../utils/validation';

describe('email', () => {
  it('accepts normal addresses', () => {
    expect(isEmail('maya.patel@example.com')).toBe(true);
    expect(isEmail('  a@b.co  ')).toBe(true);
  });
  it('rejects incomplete addresses (the Figma error example)', () => {
    expect(isEmail('maya.patel@')).toBe(false);
    expect(isEmail('maya.patel')).toBe(false);
    expect(isEmail('a b@c.com')).toBe(false);
  });
});

describe('phone', () => {
  const india = findCountry('+91');
  it('checks length for the selected country', () => {
    expect(isValidPhone('98765 43210', india)).toBe(true);
    expect(isValidPhone('098765 43210', india)).toBe(true);
    expect(isValidPhone('12345', india)).toBe(false);
  });
  it('builds E.164 numbers', () => {
    expect(toE164('98765 43210', '+91')).toBe('+919876543210');
    expect(toE164('(202) 555-0148', '+1')).toBe('+12025550148');
  });
  it('falls back to the first country for an unknown code', () => {
    expect(findCountry('+999').dial).toBe(COUNTRIES[0].dial);
  });
});

describe('full name', () => {
  it('needs at least two characters including a letter', () => {
    expect(isValidFullName('Maya Patel')).toBe(true);
    expect(isValidFullName('ಮಾಯಾ')).toBe(true);
    expect(isValidFullName('M')).toBe(false);
    expect(isValidFullName('  12 ')).toBe(false);
  });
});

describe('password rules (Figma screen 09)', () => {
  it('reports each rule', () => {
    expect(passwordRules('abc')).toEqual({ length: false, letters: false, numberOrSymbol: false });
    expect(passwordRules('abcdefgh')).toEqual({ length: true, letters: false, numberOrSymbol: false });
    expect(passwordRules('Abcdefgh')).toEqual({ length: true, letters: true, numberOrSymbol: false });
    expect(passwordRules('Abcdefg1')).toEqual({ length: true, letters: true, numberOrSymbol: true });
  });
  it('is strong only when all three rules pass', () => {
    expect(isPasswordStrong('Abcdefg1')).toBe(true);
    expect(isPasswordStrong('Abcdefg!')).toBe(true);
    expect(isPasswordStrong('abcdefg1')).toBe(false);
    expect(isPasswordStrong('Ab1')).toBe(false);
  });
});

describe('login identifier', () => {
  it('tells email from mobile', () => {
    expect(classifyIdentifier('maya@example.com')).toBe('email');
    expect(classifyIdentifier('98765 43210')).toBe('phone');
    expect(classifyIdentifier('+1 202 555 0148')).toBe('phone');
    expect(classifyIdentifier('maya@')).toBe('invalid');
    expect(classifyIdentifier('12')).toBe('invalid');
    expect(classifyIdentifier('   ')).toBe('invalid');
  });
  it('normalises phone numbers', () => {
    expect(identifierToPhone('98765 43210', '+91')).toBe('+919876543210');
    expect(identifierToPhone('+1 (202) 555-0148', '+91')).toBe('+12025550148');
  });
});
