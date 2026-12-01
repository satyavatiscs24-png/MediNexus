"""RLS and constraint tests for migrations 001 + 002, run against a scratch local PostgreSQL (NOT Supabase).
See database/tests/README.md. Requires: run_rls_tests.sh
"""
import subprocess, re
def sql(stmt, user=None, role='authenticated'):
    pre = ''
    if role: pre += f"set role {role}; "
    if user: pre += f"select set_config('request.jwt.claim.sub','{user}',false) \\gset\n"
    full = pre + stmt
    r = subprocess.run(['su','postgres','-c',f"psql -h /tmp -p 5544 -U postgres -d t -At -q -v VERBOSITY=terse"], input=full, capture_output=True, text=True)
    return (r.stdout + r.stderr).strip()
def admin(stmt): return sql(stmt, role=None)

A='11111111-1111-1111-1111-111111111111'; B='22222222-2222-2222-2222-222222222222'
admin(f"insert into auth.users (id,email,raw_user_meta_data) values ('{A}','a@x.co','{{\"full_name\":\"Alice A\",\"phone\":\"+919876543210\"}}'),('{B}','b@x.co','{{\"full_name\":\"Bob B\",\"phone\":\"+919876500000\"}}') on conflict do nothing;")
ins = "insert into public.emergency_requests (emergency_type,for_self,patient_name,contact_phone,pickup_address,location_source) values ('accident_injury',true,'Alice A','+919876543210','24 Oak Avenue, Riverside','manual') returning reference,status;"
res=[]
def check(name, got, cond):
    ok = cond(got); res.append(ok); print(('PASS' if ok else 'FAIL'), name, '->', got.replace('\n',' | ')[:110])

check('A creates a request (reference + default status)', sql(ins,A), lambda g: g.startswith('LS-1001|submitted'))
check('A cannot create a 2nd active request', sql(ins,A), lambda g: 'duplicate key' in g or 'unique' in g)
check('A sees own request', sql("select count(*) from public.emergency_requests;",A), lambda g: g=='1')
check('B sees none of A\'s requests', sql("select count(*) from public.emergency_requests;",B), lambda g: g=='0')
check('B cannot insert for A (user_id not grantable)', sql(f"insert into public.emergency_requests (user_id,emergency_type,patient_name,contact_phone,pickup_address,location_source) values ('{A}','pregnancy','Bob B','+919876500000','somewhere long','manual');",B), lambda g: 'permission denied' in g)
check('B cannot set reference/status on insert', sql("insert into public.emergency_requests (reference,status,emergency_type,patient_name,contact_phone,pickup_address,location_source) values ('LS-1','completed','pregnancy','Bob B','+919876500000','somewhere long','manual');",B), lambda g: 'permission denied' in g)
check('A cannot edit the address', sql("update public.emergency_requests set pickup_address='hacked address' returning 1;",A), lambda g: 'permission denied' in g)
check('A cannot mark own request completed (RLS check)', sql("update public.emergency_requests set status='completed' returning 1;",A), lambda g: 'row-level security' in g or 'violates' in g)
check('B cannot cancel A\'s request (0 rows)', sql("update public.emergency_requests set status='cancelled' returning 1;",B), lambda g: g=='' )
check('Nobody can delete', sql("delete from public.emergency_requests;",A), lambda g: 'permission denied' in g)
check('anon cannot read', sql("select * from public.emergency_requests;",None,'anon'), lambda g: 'permission denied' in g)
check('anon cannot insert', sql(ins,None,'anon'), lambda g: 'permission denied' in g)
check('A cancels own request', sql("update public.emergency_requests set status='cancelled' returning status, cancelled_at is not null;",A), lambda g: g.startswith('cancelled|t'))
check('A cannot reopen a cancelled request', sql("update public.emergency_requests set status='submitted' returning 1;",A), lambda g: g=='' or 'violates' in g)
check('A can create a new request after cancelling', sql(ins,A), lambda g: g.startswith('LS-') and g.endswith('|submitted'))
check('bad phone rejected', sql(ins.replace('+919876543210','12345'),B), lambda g: 'check constraint' in g)
check('gps without coordinates rejected', sql(ins.replace("'manual'","'gps'"),B), lambda g: 'check constraint' in g)
check('half a coordinate pair rejected', sql(ins.replace("location_source)","location_source,latitude)").replace("'manual')","'manual',12.9)"),B), lambda g: 'check constraint' in g)
check('valid gps request for B works', sql(ins.replace("location_source)","location_source,latitude,longitude)").replace("'manual')","'gps',12.97,77.59)"),B), lambda g: g.startswith('LS-') and g.endswith('|submitted'))
check('A sees 2 own requests, B sees 1', sql("select count(*) from public.emergency_requests;",A)+'/'+sql("select count(*) from public.emergency_requests;",B), lambda g: g=='2/1')
print(f"\n{sum(res)} passed, {len(res)-sum(res)} failed")
