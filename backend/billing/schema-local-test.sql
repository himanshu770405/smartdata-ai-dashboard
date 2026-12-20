-- Run ONLY against a disposable local Supabase database after schema.sql.
-- Requires the local database administrator and two synthetic auth.users fixtures.
-- Transaction always rolls back. Do not run against the production project.
begin;
insert into auth.users(id,email,email_confirmed_at,aud,role)
values ('00000000-0000-4000-8000-000000010701','ledger-test-a@example.invalid',now(),'authenticated','authenticated'),
       ('00000000-0000-4000-8000-000000010702','ledger-test-b@example.invalid',now(),'authenticated','authenticated');
set local role service_role;
do $$
declare a uuid:='00000000-0000-4000-8000-000000010701'; b uuid:='00000000-0000-4000-8000-000000010702';
 j uuid:='00000000-0000-4000-8000-000000010711'; k uuid:='00000000-0000-4000-8000-000000010712'; l uuid:='00000000-0000-4000-8000-000000010713'; m uuid:='00000000-0000-4000-8000-000000010714'; n uuid:='00000000-0000-4000-8000-000000010715';
begin
 perform public.sd_launch_record_order(a,'order_fixture','combo-basic',79900);
 if not public.sd_launch_allocate(a,'order_fixture','pay_fixture',79900) then raise exception 'first allocation failed'; end if;
 if public.sd_launch_allocate(a,'order_fixture','pay_fixture',79900) then raise exception 'duplicate allocation'; end if;
 if (select sum(units) from public.sd_launch_grants where order_id='order_fixture')<>6 then raise exception 'combo credit total'; end if;
 perform public.sd_launch_record_order(b,'order_fixture_b','combo-basic',79900);
 begin
  perform public.sd_launch_allocate(b,'order_fixture_b','pay_fixture',79900);
  raise exception 'duplicate payment accepted';
 exception when unique_violation then null; end;
 perform public.sd_launch_reserve(a,j,'cleaning',0,false,3,5000);
 perform public.sd_launch_reserve(a,k,'cleaning',0,false,3,5000);
 -- Third reservation blocked before either reserved credit is deducted.
 begin
  perform public.sd_launch_reserve(a,l,'cleaning',0,false,1,1);
  raise exception 'third reservation unexpectedly accepted';
 exception when raise_exception then if sqlerrm<>'No available credit for this service and tier' then raise; end if; end;
 if not public.sd_launch_fail(a,k) then raise exception 'failure release failed'; end if;
 if not public.sd_launch_finish(a,j,'private/a/j',repeat('a',64),0,0) then raise exception 'successful deduction failed'; end if;
 if public.sd_launch_finish(a,j,'private/a/j',repeat('a',64),0,0) then raise exception 'duplicate deduction'; end if;
 if public.sd_launch_receipt(b,j) is not null then raise exception 'cross-account receipt exposed'; end if;
 if public.sd_launch_receipt(a,j)->>'sha256'<>repeat('a',64) then raise exception 'receipt not found'; end if;
 if (select (x->>'remaining')::int from jsonb_array_elements(public.sd_launch_balance(a)->'balances') x where x->>'service'='cleaning')<>1 then raise exception 'failed job deducted'; end if;
 perform public.sd_launch_reserve(a,l,'pdf',null,true,1,100);
 perform public.sd_launch_fail(a,l);
 perform public.sd_launch_reserve(a,m,'analytics',null,true,1,100);
 perform public.sd_launch_finish(a,m,'private/a/m',repeat('b',64),0,3);
 begin
  perform public.sd_launch_reserve(a,n,'pdf',null,true,1,1);
  raise exception 'second demo unexpectedly accepted';
 exception when raise_exception then if sqlerrm<>'Demo already reserved or used' then raise; end if; end;
 if (public.sd_launch_balance(a)->>'demo')<>'used' then raise exception 'demo not marked used'; end if;
end $$;
reset role;
set local role authenticated;
do $$begin
 if has_table_privilege(current_user,'public.sd_launch_orders','SELECT') then raise exception 'authenticated has direct ledger read'; end if;
 if has_function_privilege(current_user,'public.sd_launch_allocate(uuid,text,text,integer)','EXECUTE') then raise exception 'authenticated can allocate'; end if;
end $$;
rollback;
