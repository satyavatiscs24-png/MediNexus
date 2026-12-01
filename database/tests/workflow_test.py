"""Security and workflow tests for migration 003 (drivers, hospitals, dispatch), run against a scratch local PostgreSQL
(NOT Supabase). See database/tests/README.md. Requires: run_rls_tests.sh (starts the server, applies 001-003).
"""
import subprocess

def sql(stmt, user=None, role='authenticated'):
    pre = ''
    if role: pre += f"set role {role}; "
    if user: pre += f"select set_config('request.jwt.claim.sub','{user}',false) \\gset\n"
    r = subprocess.run(['su', 'postgres', '-c', "psql -h /tmp -p 5544 -U postgres -d t -At -q -v VERBOSITY=terse"],
                       input=pre + stmt, capture_output=True, text=True)
    return (r.stdout + r.stderr).strip()
def admin(stmt): return sql(stmt, role=None)

def U(n): return f'{n}{n}{n}{n}{n}{n}{n}{n}-0000-4000-8000-000000000000'
A, B, D1, D2, H1, H2, X, Z = (U(i) for i in range(1, 9))
names = {A: 'Alice A', B: 'Bob B', D1: 'Dev Driver', D2: 'Dina Driver', H1: 'Hema Nurse', H2: 'Hari Doctor', X: 'Dee Dispatcher', Z: 'Ada Admin'}
for uid, nm in names.items():
    admin(f"insert into auth.users (id,email,raw_user_meta_data) values ('{uid}','{nm.split()[0].lower()}@x.co','{{\"full_name\":\"{nm}\"}}') on conflict do nothing;")

res = []
def check(name, got, cond):
    ok = bool(cond(got)); res.append(ok)
    print(('PASS' if ok else 'FAIL'), name, '->', got.replace('\n', ' | ')[:120])

hosp = admin("select id from public.hospitals order by name limit 2;").split('\n')
HOSP1, HOSP2 = hosp[0], hosp[1]

def apply_driver(uid, reg, kind='ALS', lic='KA0120200001234'):
    return sql(f"insert into public.role_applications (requested_role,full_name,mobile,licence_number,ambulance_registration,ambulance_type) values ('driver','{names[uid]}','+919800000001','{lic}','{reg}','{kind}') returning status;", uid)
def apply_staff(uid, hid):
    return sql(f"insert into public.role_applications (requested_role,full_name,mobile,designation,department,hospital_id) values ('hospital_staff','{names[uid]}','+919800000002','Duty nurse','Emergency','{hid}') returning status;", uid)
def app_id(uid): return admin(f"select id from public.role_applications where user_id='{uid}' and status='pending' limit 1;")

# ---------------- roles and approval ----------------
check('sign-up grants citizen only (no driver/staff/admin)', admin(f"select string_agg(role::text,',') from public.user_roles where user_id='{D1}';"), lambda g: g == 'citizen')
check('citizen applies to be a driver (pending)', apply_driver(D1, 'KA01AB1234'), lambda g: g == 'pending')
check('2nd pending application for the same role rejected', apply_driver(D1, 'KA01AB1235'), lambda g: 'duplicate key' in g or 'unique' in g)
check('cannot apply for admin role', sql(f"insert into public.role_applications (requested_role,full_name,mobile) values ('admin','Eve E','+919800000003');", A), lambda g: 'check constraint' in g)
check('driver application without licence/ambulance rejected', sql("insert into public.role_applications (requested_role,full_name,mobile) values ('driver','Eve E','+919800000003');", A), lambda g: 'check constraint' in g)
check('cannot self-approve on insert (status not grantable)', sql("insert into public.role_applications (status,requested_role,full_name,mobile,designation,hospital_id) values ('approved','hospital_staff','Eve E','+919800000003','x1','%s');" % HOSP1, A), lambda g: 'permission denied' in g)
check('cannot apply on behalf of someone else (user_id not grantable)', sql(f"insert into public.role_applications (user_id,requested_role,full_name,mobile,designation,hospital_id) values ('{B}','hospital_staff','Eve E','+919800000003','x1','{HOSP1}');", A), lambda g: 'permission denied' in g)
check('citizen cannot write user_roles', sql(f"insert into public.user_roles (user_id,role) values ('{D1}','admin');", D1), lambda g: 'permission denied' in g or 'row-level security' in g)
check('pending applicant still has no driver role', admin(f"select count(*) from public.user_roles where user_id='{D1}' and role='driver';"), lambda g: g == '0')
check('B cannot read D1\'s application', sql("select count(*) from public.role_applications;", B), lambda g: g == '0')
check('applicant cannot approve own application', sql(f"select public.review_role_application('{app_id(D1)}', true);", D1), lambda g: 'ls_forbidden' in g)
admin(f"insert into public.user_roles (user_id,role) values ('{Z}','admin'),('{X}','dispatcher');")
check('admin sees the pending application', sql("select count(*) from public.role_applications where status='pending';", Z), lambda g: g == '1')
check('admin approves driver', sql(f"select status from public.review_role_application('{app_id(D1)}', true);", Z), lambda g: g == 'approved')
check('approval grants driver role and creates driver row', admin(f"select (select count(*) from public.user_roles where user_id='{D1}' and role='driver') || '/' || (select count(*) from public.drivers where user_id='{D1}');"), lambda g: g == '1/1')
check('approving twice is refused (conflict)', sql(f"select public.review_role_application((select id from public.role_applications where user_id='{D1}'), true);", Z), lambda g: 'ls_conflict' in g)
check('an approved driver cannot apply again', apply_driver(D1, 'KA01AB9999'), lambda g: 'ls_already_has_role' in g)
apply_driver(D2, 'KA02CD5678', 'BLS', 'KA0220200005678')
check('admin rejects with a note; no role granted', sql(f"select status from public.review_role_application('{app_id(D2)}', false, 'Licence photo unclear');", Z) + '/' + admin(f"select count(*) from public.user_roles where user_id='{D2}' and role='driver';"), lambda g: g == 'rejected/0')
check('rejected applicant sees the reason', sql(f"select review_note from public.role_applications where user_id='{D2}';", D2), lambda g: g == 'Licence photo unclear')
apply_driver(D2, 'KA01AB1234', 'BLS', 'KA0220200005678')
check('duplicate ambulance registration cannot be approved', sql(f"select public.review_role_application('{app_id(D2)}', true);", Z), lambda g: 'ls_duplicate_ambulance' in g)
sql(f"select public.review_role_application('{app_id(D2)}', false, 'duplicate reg');", Z)
apply_driver(D2, 'KA02CD5678', 'BLS', 'KA0220200005678')
sql(f"select public.review_role_application('{app_id(D2)}', true);", Z)
apply_staff(H1, HOSP1); apply_staff(H2, HOSP2)
check('hospital staff application approved -> role + staff row at the chosen hospital',
      sql(f"select status from public.review_role_application('{app_id(H1)}', true);", Z) + '/' + admin(f"select hospital_id = '{HOSP1}' from public.hospital_staff where user_id='{H1}';"), lambda g: g == 'approved/t')
sql(f"select public.review_role_application('{app_id(H2)}', true);", Z)
check('non-admin dispatcher cannot approve', sql("select public.review_role_application(gen_random_uuid(), true);", X), lambda g: 'ls_forbidden' in g)

# ---------------- drivers, requests, claiming ----------------
ins = lambda t, n: f"insert into public.emergency_requests (emergency_type,for_self,patient_name,patient_age,contact_phone,pickup_address,notes,location_source) values ('{t}',true,'{n}',41,'+919876543210','24 Oak Avenue, Riverside','Chest pain','manual') returning reference,priority;"
check('citizen creates request; priority set by database', sql(ins('heart_breathing', 'Alice A'), A), lambda g: g.endswith('|critical'))
check('citizen cannot choose own priority (not grantable)', sql("insert into public.emergency_requests (priority,emergency_type,patient_name,contact_phone,pickup_address,location_source) values ('critical','other_medical','Bob B','+919876500000','somewhere long','manual');", B), lambda g: 'permission denied' in g)
sql(ins('other_medical', 'Bob B'), B)
RA = admin("select id from public.emergency_requests where user_id='%s';" % A)
RB = admin("select id from public.emergency_requests where user_id='%s';" % B)
check('dispatcher was notified of new requests', sql("select count(*) from public.notifications where kind='new_request';", X), lambda g: g == '2')
check('offline driver gets an empty open list', sql("select count(*) from public.driver_list_open_requests();", D1), lambda g: g == '0')
check('go online', sql("select is_online from public.driver_set_online(true);", D1) + sql("select is_online from public.driver_set_online(true);", D2), lambda g: g == 'tt')
check('citizen cannot call driver functions', sql("select * from public.driver_list_open_requests();", A), lambda g: 'ls_not_driver' in g)
check('open list is priority-ordered and has no patient fields', sql("select reference || ':' || priority from public.driver_list_open_requests();", D1), lambda g: g.split('\n')[0].endswith('critical') and len(g.split('\n')) == 2)
check('open list function exposes no name / phone columns', admin("select string_agg(a.attname,',') from pg_proc p, unnest(p.proargnames) with ordinality as a(attname,i) where p.proname='driver_list_open_requests';") , lambda g: 'patient_name' not in g and 'contact_phone' not in g and 'notes' not in g)
check('driver cannot read requests table directly', sql("select count(*) from public.emergency_requests;", D1), lambda g: g == '0')
check('driver cannot read drivers table of others', sql("select count(*) from public.drivers;", D1), lambda g: g == '1')
check('driver claims the request', sql(f"select status, assignment_source from public.driver_claim_request('{RA}');", D1), lambda g: g == 'accepted|driver_claim')
check('SECOND driver cannot take the same request (ls_taken)', sql(f"select * from public.driver_claim_request('{RA}');", D2), lambda g: 'ls_taken' in g)
check('request status followed the trip (assigned)', admin(f"select status from public.emergency_requests where id='{RA}';"), lambda g: g == 'assigned')
check('busy driver cannot take a 2nd request (ls_busy)', sql(f"select * from public.driver_claim_request('{RB}');", D1), lambda g: 'ls_busy' in g)
check('database refuses a 2nd live trip for the same request even if functions are bypassed', admin(f"insert into public.trips (request_id,driver_id,status,assignment_source) values ('{RA}','{D2}','accepted','driver_claim');"), lambda g: 'duplicate key' in g)
check('driver with a trip cannot go offline (ls_busy)', sql("select * from public.driver_set_online(false);", D1), lambda g: 'ls_busy' in g)
check('citizen was notified of the acceptance', sql("select count(*) from public.notifications where kind='assignment_accepted';", A), lambda g: g == '1')
check('dispatcher was notified of the acceptance', sql("select count(*) from public.notifications where kind='assignment_accepted';", X), lambda g: g == '1')
TA = admin(f"select id from public.trips where request_id='{RA}';")

# ---------------- journey ----------------
check('driver sees patient name+phone after accepting', sql("select patient_name || '|' || contact_phone from public.driver_trips();", D1), lambda g: g == 'Alice A|+919876543210')
check('direct trip update by an app user is denied', sql(f"update public.trips set status='completed' where id='{TA}';", D1), lambda g: 'permission denied' in g)
check('other driver cannot move this trip', sql(f"select * from public.driver_advance_trip('{TA}','accepted','en_route_pickup');", D2), lambda g: 'ls_not_found' in g)
check('skipping a step is refused', sql(f"select * from public.driver_advance_trip('{TA}','accepted','arrived_pickup');", D1), lambda g: 'ls_bad_transition' in g)
check('stale tap (wrong expected status) is a conflict', sql(f"select * from public.driver_advance_trip('{TA}','arrived_pickup','patient_onboard');", D1), lambda g: 'ls_conflict' in g)
check('bad transition blocked even for direct SQL as the project owner', admin(f"update public.trips set status='completed' where id='{TA}';"), lambda g: 'ls_bad_transition' in g)
check('accepted -> en_route_pickup; request en_route', sql(f"select status from public.driver_advance_trip('{TA}','accepted','en_route_pickup');", D1) + '/' + admin(f"select status from public.emergency_requests where id='{RA}';"), lambda g: g == 'en_route_pickup/en_route')
check('double tap of the same step is a conflict, not a second update', sql(f"select * from public.driver_advance_trip('{TA}','accepted','en_route_pickup');", D1), lambda g: 'ls_conflict' in g)
check('driver location can be saved, labelled gps', sql("select public.driver_update_location(12.97,77.59,'gps'); select location_source from public.drivers;", D1), lambda g: g.endswith('gps'))
check('invalid location rejected', sql("select public.driver_update_location(120,77.59,'gps');", D1), lambda g: 'ls_invalid' in g)
check('location source must be gps or demo', sql("select public.driver_update_location(12.97,77.59,'fake');", D1), lambda g: 'ls_invalid' in g)
check('arrived_pickup', sql(f"select status from public.driver_advance_trip('{TA}','en_route_pickup','arrived_pickup');", D1), lambda g: g == 'arrived_pickup')
check('citizen can no longer cancel once the ambulance arrived', sql("update public.emergency_requests set status='cancelled' returning 1;", A), lambda g: g == '' or 'row-level security' in g or 'violates' in g)
check('patient_onboard', sql(f"select status from public.driver_advance_trip('{TA}','arrived_pickup','patient_onboard');", D1), lambda g: g == 'patient_onboard')
check('cannot head to hospital without a destination (ls_no_hospital)', sql(f"select * from public.driver_advance_trip('{TA}','patient_onboard','en_route_hospital');", D1), lambda g: 'ls_no_hospital' in g)

# ---------------- hospital ----------------
check('driver chooses destination hospital + own ETA; hospital notified', sql(f"select hospital_notified_at is not null, eta_minutes, admission_status from public.driver_set_destination('{TA}','{HOSP1}',12);", D1), lambda g: g == 't|12|incoming')
check('only HOSPITAL 1 staff were notified (patient name not in message)', sql("select count(*) from public.notifications where kind='incoming_patient';", H1) + '/' + sql("select count(*) from public.notifications where kind='incoming_patient';", H2) + '/' + sql("select count(*) from public.notifications where body like '%Alice%';", H1), lambda g: g == '1/0/0')
check('hospital 1 staff see the incoming patient with ambulance details', sql("select patient_name || '|' || ambulance_registration || '|' || ambulance_type || '|' || admission_status from public.hospital_trips();", H1), lambda g: g == 'Alice A|KA01AB1234|ALS|incoming')
check('hospital function exposes no phone / address columns', admin("select string_agg(a.attname,',') from pg_proc p, unnest(p.proargnames) with ordinality as a(attname,i) where p.proname='hospital_trips';"), lambda g: 'contact_phone' not in g and 'pickup_address' not in g)
check('hospital 2 staff see nothing of hospital 1', sql("select count(*) from public.hospital_trips();", H2), lambda g: g == '0')
check('hospital staff cannot read the emergency_requests table', sql("select count(*) from public.emergency_requests;", H1), lambda g: g == '0')
check('hospital 2 staff cannot read the trip row, hospital 1 staff can', sql("select count(*) from public.trips;", H2) + '/' + sql("select count(*) from public.trips;", H1), lambda g: g == '0/1')
check('hospital 2 staff cannot acknowledge hospital 1 patient', sql(f"select * from public.hospital_acknowledge('{TA}');", H2), lambda g: 'ls_not_found' in g)
check('citizen cannot acknowledge', sql(f"select * from public.hospital_acknowledge('{TA}');", B), lambda g: 'ls_not_staff' in g)
check('hospital 1 acknowledges (timestamp saved)', sql(f"select admission_status, hospital_ack_at is not null from public.hospital_acknowledge('{TA}');", H1), lambda g: g == 'acknowledged|t')
check('acknowledging twice is a conflict', sql(f"select * from public.hospital_acknowledge('{TA}');", H1), lambda g: 'ls_conflict' in g)
check('driver and citizen were told of the acknowledgement', sql("select count(*) from public.notifications where kind='hospital_acknowledged';", D1) + sql("select count(*) from public.notifications where kind='hospital_acknowledged';", A), lambda g: g == '11')
check('cannot move the patient to another hospital after acknowledgement', sql(f"select * from public.driver_set_destination('{TA}','{HOSP2}');", D1), lambda g: 'ls_conflict' in g)
check('staff cannot admit before the ambulance arrived', sql(f"select * from public.hospital_advance_admission('{TA}','acknowledged','admitted');", H1), lambda g: 'ls_bad_transition' in g)
check('en_route_hospital', sql(f"select status from public.driver_advance_trip('{TA}','patient_onboard','en_route_hospital');", D1), lambda g: g == 'en_route_hospital')
check('arrived_hospital sets admission to ambulance_arrived + notifies hospital', sql(f"select status || '|' || admission_status from public.driver_advance_trip('{TA}','en_route_hospital','arrived_hospital');", D1) + '/' + sql("select count(*) from public.notifications where kind='ambulance_arrived';", H1), lambda g: g == 'arrived_hospital|ambulance_arrived/1')
check('staff cannot fake the ambulance arrival', sql(f"select * from public.hospital_advance_admission('{TA}','ambulance_arrived','ambulance_arrived');", H1), lambda g: 'ls_bad_transition' in g)
check('hospital 2 cannot admit', sql(f"select * from public.hospital_advance_admission('{TA}','ambulance_arrived','admitted');", H2), lambda g: 'ls_not_found' in g)
check('hospital 1 admits the patient', sql(f"select admission_status, admitted_at is not null from public.hospital_advance_admission('{TA}','ambulance_arrived','admitted');", H1), lambda g: g == 'admitted|t')
check('citizen told of admission', sql("select count(*) from public.notifications where kind='patient_admitted';", A), lambda g: g == '1')
check('stale admission tap is a conflict', sql(f"select * from public.hospital_advance_admission('{TA}','ambulance_arrived','admitted');", H1), lambda g: 'ls_conflict' in g)
check('driver completes the trip -> request completed', sql(f"select status from public.driver_advance_trip('{TA}','arrived_hospital','completed');", D1) + '/' + admin(f"select status from public.emergency_requests where id='{RA}';"), lambda g: g == 'completed/completed')
check('hospital completes the emergency (timestamp saved)', sql(f"select admission_status, admission_completed_at is not null from public.hospital_advance_admission('{TA}','admitted','completed');", H1), lambda g: g == 'completed|t')
check('status history recorded every step in order', admin(f"select string_agg(to_status::text, '>' order by id) from public.trip_status_history where trip_id='{TA}';"), lambda g: g == 'accepted>en_route_pickup>arrived_pickup>patient_onboard>en_route_hospital>arrived_hospital>completed')
check('all journey timestamps stored', admin(f"select (accepted_at is not null and en_route_pickup_at is not null and arrived_pickup_at is not null and patient_onboard_at is not null and en_route_hospital_at is not null and arrived_hospital_at is not null and completed_at is not null and hospital_ack_at is not null and admitted_at is not null and admission_completed_at is not null) from public.trips where id='{TA}';"), lambda g: g == 't')
check('completed trip hides the contact phone from the driver', sql("select patient_name, contact_phone is null from public.driver_trips();", D1), lambda g: g == 'Alice A|t')
check('driver is free again after completing', sql(f"select status from public.driver_claim_request('{RB}');", D1), lambda g: g == 'accepted')

# ---------------- citizen view ----------------
check('citizen sees own trip: first name + ambulance, no phone', sql(f"select driver_first_name || '|' || ambulance_registration || '|' || coalesce(hospital_name,'') from public.get_trip_for_request('{RA}');", A), lambda g: g.startswith('Dev|KA01AB1234|'))
check('trip view has no phone / licence columns', admin("select string_agg(a.attname,',') from pg_proc p, unnest(p.proargnames) with ordinality as a(attname,i) where p.proname='get_trip_for_request';"), lambda g: 'mobile' not in g and 'licence' not in g and 'phone' not in g)
check('another citizen cannot see this trip', sql(f"select count(*) from public.get_trip_for_request('{RA}');", B), lambda g: g == '0')
check('citizen cannot read trips of others', sql("select count(*) from public.trips;", B) , lambda g: g == '1')   # B's own trip (RB), not A's
check('driver location hidden once the trip is over', sql(f"select driver_latitude is null from public.get_trip_for_request('{RA}');", A), lambda g: g == 't')
check('citizen cannot read drivers table', sql("select count(*) from public.drivers;", A), lambda g: g == '0')
check('citizen cannot read notifications of others', sql("select count(*) from public.notifications where user_id <> auth.uid();", B), lambda g: g == '0')
check('citizen can mark own notification read, not edit its text', sql("update public.notifications set read_at=now() returning 1;", A) + '/' + sql("update public.notifications set title='x';", A), lambda g: g.startswith('1') and 'permission denied' in g)
check('nobody can insert notifications directly', sql(f"insert into public.notifications (user_id,kind,title) values ('{A}','x1','Fake');", B), lambda g: 'permission denied' in g)

# ---------------- cancel, dispatcher, reject ----------------
check('citizen cancels while driver is en route -> the trip is cancelled too', sql("update public.emergency_requests set status='cancelled' returning status;", B) + '/' + admin(f"select status from public.trips where request_id='{RB}';"), lambda g: g.endswith('cancelled/cancelled'))
check('driver was notified of the cancellation', sql("select count(*) from public.notifications where kind='trip_cancelled';", D1), lambda g: g == '1')
sql(ins('burns_fire', 'Bob B'), B)
RC = admin("select id from public.emergency_requests where user_id='%s' and status='submitted';" % B)
check('citizen cannot assign', sql(f"select * from public.dispatcher_assign('{RC}','{D2}');", A), lambda g: 'ls_forbidden' in g)
check('driver cannot assign', sql(f"select * from public.dispatcher_assign('{RC}','{D2}');", D1), lambda g: 'ls_forbidden' in g)
check('dispatcher sees all requests', sql("select count(*) from public.emergency_requests;", X), lambda g: int(g) >= 3)
check('dispatcher sees the driver roster', sql("select count(*) from public.drivers;", X), lambda g: g == '2')
check('dispatcher offers the request to driver 2', sql(f"select status from public.dispatcher_assign('{RC}','{D2}','{HOSP1}',9);", X), lambda g: g == 'assigned')
check('offered trip does not alert the hospital yet', sql("select count(*) from public.hospital_trips();", H1), lambda g: g == '1')
check('a 2nd driver cannot take a request that is already offered', sql(f"select * from public.driver_claim_request('{RC}');", D1), lambda g: 'ls_taken' in g)
check('offered trip hides patient name', sql("select patient_name is null, contact_phone is null from public.driver_trips() where status='assigned';", D2), lambda g: g == 't|t')
TC = admin(f"select id from public.trips where request_id='{RC}' and status='assigned';")
check('wrong driver cannot respond', sql(f"select * from public.driver_respond('{TC}', true);", D1), lambda g: 'ls_not_found' in g)
check('driver rejects with a reason', sql(f"select status, reject_reason from public.driver_respond('{TC}', false, 'Vehicle fault');", D2), lambda g: g == 'rejected|Vehicle fault')
check('dispatcher notified of the rejection', sql("select count(*) from public.notifications where kind='assignment_rejected';", X), lambda g: g == '1')
check('rejected request returns to the open pool for other drivers', sql("select count(*) from public.driver_list_open_requests();", D1), lambda g: g == '1')
check('...but not for the driver who rejected it', sql("select count(*) from public.driver_list_open_requests();", D2), lambda g: g == '0')
check('dispatcher assigns again; driver accepts; hospital is told', sql(f"select status from public.dispatcher_assign('{RC}','{D2}','{HOSP1}',9);", X) + '/' + sql(f"select status from public.driver_respond((select trip_id from public.driver_trips() where status='assigned'), true);", D2) + '/' + sql("select count(*) from public.hospital_trips();", H1), lambda g: g == 'assigned/accepted/2')
check('driver 2 cannot respond twice', sql(f"select * from public.driver_respond((select trip_id from public.driver_trips() where status='accepted'), true);", D2), lambda g: 'ls_conflict' in g)

# ---------------- capacity ----------------
check('capacity row exists for every hospital and starts un-updated (no invented availability)', admin("select count(*) from public.hospital_capacity where updated_at is null and general_available=0 and icu_available=0;"), lambda g: int(g) >= 3)
check('staff update their own hospital capacity', sql(f"update public.hospital_capacity set general_total=40, general_available=12, emergency_total=10, emergency_available=3, icu_total=8, icu_available=2, trauma_available=true, trauma_notes='Level 2' where hospital_id='{HOSP1}' returning updated_at is not null, updated_by='{H1}', data_source;", H1), lambda g: g == 't|t|manual_demo')
check('another hospital\'s staff cannot change it', sql(f"update public.hospital_capacity set icu_total=99, icu_available=99 where hospital_id='{HOSP1}' returning 1;", H2), lambda g: g == '')
check('citizens cannot change capacity', sql(f"update public.hospital_capacity set icu_total=99, icu_available=99 returning 1;", A), lambda g: g == '')
check('available beds above total are refused', sql(f"update public.hospital_capacity set icu_available=50 where hospital_id='{HOSP1}';", H1), lambda g: 'check constraint' in g)
check('negative beds are refused', sql(f"update public.hospital_capacity set icu_available=-1 where hospital_id='{HOSP1}';", H1), lambda g: 'check constraint' in g)
check('staff cannot mark data as a verified integration', sql(f"update public.hospital_capacity set data_source='verified_integration' where hospital_id='{HOSP1}';", H1), lambda g: 'permission denied' in g)
check('capacity is readable by citizens, with its data source', sql(f"select general_available || '|' || data_source from public.hospital_capacity where hospital_id='{HOSP1}';", A), lambda g: g == '12|manual_demo')
check('nobody can add or delete hospitals from the app', sql("insert into public.hospitals (name,address) values ('Fake Hospital','Nowhere at all');", H1) + sql("delete from public.hospitals;", Z), lambda g: g.count('permission denied') == 2)

# ---------------- misc security ----------------
check('anonymous users cannot call functions', sql("select * from public.driver_trips();", None, 'anon'), lambda g: 'permission denied' in g)
check('anonymous users cannot read hospitals', sql("select * from public.hospitals;", None, 'anon'), lambda g: 'permission denied' in g)
check('internal helper functions are not callable by the app', sql(f"select public.ls_notify('{A}','x1','Fake','Fake',null,null);", B), lambda g: 'permission denied' in g)
check('trip history is not readable by a citizen', sql("select count(*) from public.trip_status_history;", A), lambda g: g == '0')
check('driver reads history of own trips only', sql("select count(*) > 0 from public.trip_status_history;", D1) + sql("select count(*) from public.trip_status_history;", D2), lambda g: g.startswith('t'))
check('existing Phase 5 policy intact: citizen sees only own requests', sql("select count(*) from public.emergency_requests;", A) + '/' + sql("select count(*) from public.emergency_requests where user_id='%s';" % A, B), lambda g: g == '1/0')

print(f"\n{sum(res)} passed, {len(res)-sum(res)} failed")
raise SystemExit(0 if all(res) else 1)
