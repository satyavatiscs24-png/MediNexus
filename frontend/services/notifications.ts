import { db, run } from './db';

export interface AppNotification {
  id: string;
  kind: string;
  title: string;
  body: string;
  request_id: string | null;
  trip_id: string | null;
  read_at: string | null;
  created_at: string;
}

/** Notifications are created by the database (triggers and functions). A person can only read and mark their own. */
export async function listNotifications(): Promise<AppNotification[]> {
  return (await run<AppNotification[]>(db().from('notifications').select('*').order('created_at', { ascending: false }).limit(50))) ?? [];
}

export async function markAllRead(): Promise<void> {
  await run(db().from('notifications').update({ read_at: new Date().toISOString() }).is('read_at', null));
}
export async function markRead(id: string): Promise<void> {
  await run(db().from('notifications').update({ read_at: new Date().toISOString() }).eq('id', id));
}
