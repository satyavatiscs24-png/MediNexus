import { appStatusInfo, isValidLicence, isValidRegistration, normalizeRegistration, validateDriverForm, validateStaffForm } from '../utils/applications';

const driver = { fullName: 'Dev Driver', mobile: '98765 43210', licence: 'KA01 20200001234', registration: 'ka 01 ab 1234', type: 'ALS' as const };
const staff = { fullName: 'Hema Nurse', mobile: '9876543210', designation: 'Duty nurse', department: 'Emergency', hospitalId: 'h1' };

describe('driver application', () => {
  it('normalises phone, registration and builds the payload', () => {
    const r = validateDriverForm(driver, '+91');
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.payload).toEqual({
        requested_role: 'driver', full_name: 'Dev Driver', mobile: '+919876543210',
        licence_number: 'KA01 20200001234', ambulance_registration: 'KA01AB1234', ambulance_type: 'ALS',
      });
    }
  });
  it('requires ALS or BLS', () => {
    const r = validateDriverForm({ ...driver, type: '' }, '+91');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.errors.type).toBe('Choose ALS or BLS.');
  });
  it('rejects bad licence, registration, phone and name', () => {
    const r = validateDriverForm({ fullName: 'A', mobile: '12', licence: '!!', registration: 'X', type: 'BLS' }, '+91');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(Object.keys(r.errors).sort()).toEqual(['fullName', 'licence', 'mobile', 'registration']);
  });
  it('registration and licence helpers', () => {
    expect(normalizeRegistration('ka-01 ab/1234')).toBe('KA01AB1234');
    expect(isValidRegistration('MH12DE1433')).toBe(true);
    expect(isValidRegistration('1234')).toBe(false);
    expect(isValidLicence('DL-0420110149646')).toBe(true);
    expect(isValidLicence('ab')).toBe(false);
  });
});

describe('hospital staff application', () => {
  it('builds the payload', () => {
    const r = validateStaffForm(staff, '+91');
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.payload).toEqual({ requested_role: 'hospital_staff', full_name: 'Hema Nurse', mobile: '+919876543210', designation: 'Duty nurse', department: 'Emergency', hospital_id: 'h1' });
  });
  it('department is optional, hospital and designation are not', () => {
    const r = validateStaffForm({ ...staff, department: '' }, '+91');
    expect(r.ok && r.payload.department).toBe(null);
    const bad = validateStaffForm({ ...staff, designation: '', hospitalId: '' }, '+91');
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(Object.keys(bad.errors).sort()).toEqual(['designation', 'hospitalId']);
  });
});

describe('application status', () => {
  it('describes each status', () => {
    expect(appStatusInfo('pending').label).toBe('Pending approval');
    expect(appStatusInfo('approved').tone).toBe('success');
    expect(appStatusInfo('rejected').tone).toBe('emergency');
  });
});
