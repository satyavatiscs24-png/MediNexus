import { OpsError, mapOpsError } from '../services/opsErrors';

describe('mapOpsError', () => {
  it('maps database function codes', () => {
    expect(mapOpsError({ message: 'ls_taken' }).code).toBe('taken');
    expect(mapOpsError({ message: 'ls_conflict' }).code).toBe('conflict');
    expect(mapOpsError({ message: 'ls_bad_transition' }).code).toBe('bad_transition');
    expect(mapOpsError({ message: 'ls_busy' }).code).toBe('busy');
    expect(mapOpsError({ message: 'ls_no_hospital' }).code).toBe('no_hospital');
    expect(mapOpsError({ message: 'ls_not_driver' }).code).toBe('not_driver');
    expect(mapOpsError({ message: 'ls_duplicate_ambulance' }).code).toBe('duplicate_ambulance');
    expect(mapOpsError({ message: 'ls_forbidden' }).code).toBe('forbidden');
  });
  it('maps Postgres and network errors without leaking raw text', () => {
    expect(mapOpsError({ code: '42501', message: 'permission denied for table trips' }).message).toBe('You do not have permission to do that.');
    expect(mapOpsError({ code: '23505' }).code).toBe('duplicate');
    expect(mapOpsError({ code: 'PGRST202', message: 'Could not find the function public.driver_trips' }).code).toBe('not_migrated');
    expect(mapOpsError(new Error('Network request failed')).code).toBe('network');
    expect(mapOpsError({ message: 'weird internal table xyz' }).message).toBe('Something went wrong. Please try again.');
  });
  it('passes OpsError through', () => {
    const e = new OpsError('taken', 'x');
    expect(mapOpsError(e)).toBe(e);
  });
});
