import { db, rpc, run } from './db';
import type { AppStatus } from '@/utils/applications';
import type { AmbulanceType } from '@/utils/trip';

/** Driver / hospital-staff applications. Applying never grants a role; an admin approval does (review_role_application). */

export interface Application {
  id: string;
  user_id: string;
  requested_role: 'driver' | 'hospital_staff';
  status: AppStatus;
  full_name: string;
  mobile: string;
  licence_number: string | null;
  ambulance_registration: string | null;
  ambulance_type: AmbulanceType | null;
  designation: string | null;
  department: string | null;
  hospital_id: string | null;
  review_note: string | null;
  reviewed_at: string | null;
  created_at: string;
}

export type NewApplication =
  | { requested_role: 'driver'; full_name: string; mobile: string; licence_number: string; ambulance_registration: string; ambulance_type: AmbulanceType }
  | { requested_role: 'hospital_staff'; full_name: string; mobile: string; designation: string; department: string | null; hospital_id: string };

export async function listMyApplications(userId: string): Promise<Application[]> {
  return (await run<Application[]>(db().from('role_applications').select('*').eq('user_id', userId).order('created_at', { ascending: false }))) ?? [];
}

export async function submitApplication(a: NewApplication): Promise<Application> {
  const query = a.requested_role === 'driver'
    ? db().from('role_applications').insert(a)
    : db().from('role_applications').insert(a);
  const row = await run<Application>(query.select('*').single());
  return row as Application;
}

/** Admin only (RLS shows every application to admins; everyone else sees only their own). */
export async function listPendingApplications(): Promise<Application[]> {
  return (await run<Application[]>(db().from('role_applications').select('*').eq('status', 'pending').order('created_at'))) ?? [];
}

export const reviewApplication = (id: string, approve: boolean, note?: string) =>
  rpc<Application>('review_role_application', { p_id: id, p_approve: approve, p_note: note ?? null });
