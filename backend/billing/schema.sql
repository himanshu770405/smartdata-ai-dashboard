-- STAGING ONLY. Apply to an isolated Supabase/Postgres test database, never automatically.
-- Existing workspace tables, storage objects, and Auth settings are not changed.
begin;
create table public.sd_launch_plans (
  sku text primary key,
  service text not null check (service in ('pdf','cleaning','analytics','combo')),
  tier integer not null check (tier between 0 and 2),
  amount_paise integer not null check (amount_paise>0),
  unique(service,tier)
);
insert into public.sd_launch_plans values
  ('pdf-basic','pdf',0,32300),('pdf-advanced','pdf',1,59900),('pdf-pro','pdf',2,99900),
  ('cleaning-basic','cleaning',0,32300),('cleaning-advanced','cleaning',1,64900),('cleaning-pro','cleaning',2,119900),
  ('analytics-basic','analytics',0,32300),('analytics-advanced','analytics',1,79900),('analytics-pro','analytics',2,149900),
  ('combo-basic','combo',0,79900),('combo-advanced','combo',1,159900),('combo-pro','combo',2,279900);
create table public.sd_launch_orders (
  order_id text primary key,
  user_id uuid not null referencing auth.users(id),
  sku text not null references public.sd_launch_plans(sku),
  amount_paise integer not null check (amount_paise>0),
  payment_id text unique,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  check ((payment_id is null)=(paid_at is null))
);
create table public.sd_launch_grants (
  order_id text not null references public.sd_launch_orders(order_id),
  service text not null check (service in ('pdf','cleaning','analytics')),
  tier integer not null check (tier between 0 and 2),
  units integer not null default 2 check (units=2),
  primary key(order_id,service)
);
create table public.sd_launch_jobs (
  job_id uuid primary key,
  user_id uuid not null references auth.users(id),
  service text not null check(service in ('pdf','cleaning','analytics')),
  tier integer check(tier between 0 and 2),
  grant_order_id text,
  demo boolean not null,
  state text not null default 'reserved' check(state in ('reserved','completed','failed')),
  input_files integer not null check(input_files>0),
  input_rows bigint not null check(input_rows>0),
  result_ref text,
  result_sha256 text,
  output_pages integer,
  output_charts integer,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  foreign key(grant_order_id,service) references public.sd_launch_grants(order_id,service),
  check ((demo and grant_order_id is null and tier is null) or (not demo and grant_order_id is not null and tier is not null)),
  check (state<>'completed' or (result_ref is not null and length(result_ref)>0 and result_sha256 is not null and result_sha256 ~ '^[0-9a-f]{64}$' and output_pages is not null and output_pages>=0 and output_charts is not null and output_charts>=0))
);
create unique index sd_launch_one_demo on public.sd_launch_jobs(user_id) where demo and state in ('reserved','completed');
create index sd_launch_jobs_by_grant on public.sd_launch_jobs(grant_order_id,service,state);
create index sd_launch_orders_by_user on public.sd_launch_orders(user_id);
create index sd_launch_jobs_by_user on public.sd_launch_jobs(user_id,state);
alter table public.sd_launch_plans enable row level security;
alter table public.sd_launch_orders enable row level security;
alter table public.sd_launch_grants enable row level security;
alter table public.sd_launch_jobs enable row level security;
-- Only the trusted backend may read/write this ledger. User reads go through validated Auth
-- and a backend-scoped balance endpoint. No user-supplied role or browser payment flags.
revoke all on public.sd_launch_plans, public.sd_launch_orders, public.sd_launch_grants, public.sd_launch_jobs from public,anon,authenticated;
grant select on public.sd_launch_plans to service_role;
grant select,insert,update on public.sd_launch_orders,public.sd_launch_grants,public.sd_launch_jobs to service_role;

-- Called only after the provider creates an order from the backend's catalog.
create function public.sd_launch_record_order(p_user uuid,p_order text,p_sku text,p_amount integer)
returns void language plpgsql security invoker set search_path='' as $$
begin
  if p_user is null or p_order is null or not exists(select 1 from public.sd_launch_plans where sku=p_sku and amount_paise=p_amount) then raise exception 'Invalid order'; end if;
  insert into public.sd_launch_orders(order_id,user_id,sku,amount_paise) values(p_order,p_user,p_sku,p_amount);
end $$;

-- Atomically allocate exactly two credits per purchased service. Both a retried
-- callback and a replayed payment are safe; order identity is obtained from DB.
-- Payment provider capture/signature verification MUST happen before this RPC.
create function public.sd_launch_allocate(p_user uuid,p_order text,p_payment text,p_amount integer)
returns boolean language plpgsql security invoker set search_path='' as $$
declare o public.sd_launch_orders%rowtype; p public.sd_launch_plans%rowtype;
begin
  if p_user is null or p_payment is null or length(p_payment)=0 then raise exception 'Invalid payment'; end if;
  select * into o from public.sd_launch_orders where order_id=p_order and user_id=p_user for update;
  if not found or o.amount_paise<>p_amount then raise exception 'Order not found or amount mismatch'; end if;
  if o.payment_id is not null then
    if o.payment_id<>p_payment then raise exception 'Order already settled'; end if;
    return false;
  end if;
  select * into strict p from public.sd_launch_plans where sku=o.sku;
  update public.sd_launch_orders set payment_id=p_payment,paid_at=now() where order_id=p_order;
  insert into public.sd_launch_grants(order_id,service,tier)
    select p_order,s,p.tier from unnest(array['pdf','cleaning','analytics']) as s where p.service='combo' or p.service=s;
  return true;
end $$;

-- Reservation is not a deduction. File counts and raw input rows must come from
-- the server parser (including archive contents and all worksheets), never the browser.
create function public.sd_launch_reserve(p_user uuid,p_job uuid,p_service text,p_tier integer,p_demo boolean,p_files integer,p_rows bigint)
returns uuid language plpgsql security invoker set search_path='' as $$
declare existing public.sd_launch_jobs%rowtype; chosen text; max_files integer; max_rows bigint;
begin
  if p_user is null or p_job is null or p_service is null or p_service not in ('pdf','cleaning','analytics') or p_demo is null or p_files is null or p_rows is null or p_files<=0 or p_rows<=0 then raise exception 'Invalid job'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_user::text,0));
  select * into existing from public.sd_launch_jobs where job_id=p_job;
  if found then
    if existing.user_id=p_user and existing.service=p_service and existing.demo=p_demo and existing.tier is not distinct from p_tier and existing.input_files=p_files and existing.input_rows=p_rows and existing.state<>'failed' then return p_job; end if;
    raise exception 'Job identifier already used';
  end if;
  if p_demo then
    if p_tier is not null or p_files>1 or p_rows>100 then raise exception 'Demo allowance exceeded'; end if;
    if exists(select 1 from public.sd_launch_jobs where user_id=p_user and demo and state in ('reserved','completed')) then raise exception 'Demo already reserved or used'; end if;
  else
    if p_tier is null or p_tier not between 0 and 2 then raise exception 'Invalid tier'; end if;
    max_files=(array[3,10,25])[p_tier+1]; max_rows=(array[5000,25000,100000])[p_tier+1];
    if p_files>max_files or (p_service<>'pdf' and p_rows>max_rows) then raise exception 'Plan allowance exceeded'; end if;
    select g.order_id into chosen from public.sd_launch_grants g join public.sd_launch_orders o on o.order_id=g.order_id
    where o.user_id=p_user and o.paid_at is not null and g.service=p_service and g.tier=p_tier
      and (select count(*) from public.sd_launch_jobs j where j.grant_order_id=g.order_id and j.service=g.service and j.state in ('reserved','completed')) < g.units
    order by o.created_at,g.order_id limit 1;
    if not found then raise exception 'No available credit for this service and tier'; end if;
  end if;
  insert into public.sd_launch_jobs(job_id,user_id,service,tier,grant_order_id,demo,input_files,input_rows)
    values(p_job,p_user,p_service,p_tier,chosen,p_demo,p_files,p_rows);
  return p_job;
end $$;

-- The worker must durably persist and validate the generated artifact BEFORE
-- calling this function. No public endpoint accepts a browser's success claim.
create function public.sd_launch_finish(p_user uuid,p_job uuid,p_result text,p_sha text,p_pages integer,p_charts integer)
returns boolean language plpgsql security invoker set search_path='' as $$
declare j public.sd_launch_jobs%rowtype; page_cap integer; chart_cap integer;
begin
  select * into j from public.sd_launch_jobs where job_id=p_job and user_id=p_user for update;
  if not found then raise exception 'Job not found'; end if;
  if j.state='completed' then
    if j.result_ref=p_result and j.result_sha256=p_sha and j.output_pages=p_pages and j.output_charts=p_charts then return false; end if;
    raise exception 'Completed output is immutable';
  end if;
  if j.state<>'reserved' or p_result is null or length(p_result)=0 or p_sha is null or p_sha !~ '^[0-9a-f]{64}$'
     or p_pages is null or p_charts is null or p_pages<0 or p_charts<0 then raise exception 'Valid stored output required'; end if;
  page_cap=case when j.demo then 5 else (array[100,500,1000])[j.tier+1] end;
  chart_cap=case when j.demo then 3 else (array[5,15,30])[j.tier+1] end;
  if (j.service='pdf' and (p_pages=0 or p_pages>page_cap or p_charts<>0))
     or (j.service='analytics' and (p_charts=0 or p_charts>chart_cap or (j.demo and p_pages>5)))
     or (j.service='cleaning' and (p_pages<>0 or p_charts<>0)) then raise exception 'Output allowance exceeded'; end if;
  update public.sd_launch_jobs set state='completed',result_ref=p_result,result_sha256=p_sha,output_pages=p_pages,output_charts=p_charts,updated_at=now() where job_id=p_job;
  return true;
end $$;
create function public.sd_launch_fail(p_user uuid,p_job uuid)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  update public.sd_launch_jobs set state='failed',updated_at=now() where user_id=p_user and job_id=p_job and state='reserved';
  return found;
end $$;
-- Internal receipt lookup for a future authenticated private-download handler.
create function public.sd_launch_receipt(p_user uuid,p_job uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('ref',result_ref,'sha256',result_sha256,'pages',output_pages,'charts',output_charts)
  from public.sd_launch_jobs where user_id=p_user and job_id=p_job and state='completed';
$$;
-- Re-download reads an existing completed receipt, never calls reserve/finish.
create function public.sd_launch_balance(p_user uuid)
returns jsonb language sql stable security invoker set search_path='' as $$
  select jsonb_build_object('balances',(
    select jsonb_agg(jsonb_build_object('service',s.service,
      'remaining',coalesce((select sum(g.units) from public.sd_launch_grants g join public.sd_launch_orders o using(order_id) where o.user_id=p_user and g.service=s.service),0)
        -(select count(*) from public.sd_launch_jobs j where j.user_id=p_user and j.service=s.service and not j.demo and j.state='completed'),
      'reserved',(select count(*) from public.sd_launch_jobs j where j.user_id=p_user and j.service=s.service and not j.demo and j.state='reserved')) order by s.service)
    from unnest(array['pdf','cleaning','analytics']) as s(service)),
    'demo',case when exists(select 1 from public.sd_launch_jobs where user_id=p_user and demo and state='completed') then 'used'
      when exists(select 1 from public.sd_launch_jobs where user_id=p_user and demo and state='reserved') then 'reserved' else 'available' end);
$$;

revoke all on function public.sd_launch_record_order(uuid,text,text,integer), public.sd_launch_allocate(uuid,text,text,integer),
 public.sd_launch_reserve(uuid,uuid,text,integer,boolean,integer,bigint),public.sd_launch_finish(uuid,uuid,text,text,integer,integer),
 public.sd_launch_fail(uuid,uuid),public.sd_launch_receipt(uuid,uuid),public.sd_launch_balance(uuid) from public,anon,authenticated;
grant execute on function public.sd_launch_record_order(uuid,text,text,integer), public.sd_launch_allocate(uuid,text,text,integer),
 public.sd_launch_reserve(uuid,uuid,text,integer,boolean,integer,bigint),public.sd_launch_finish(uuid,uuid,text,text,integer,integer),
 public.sd_launch_fail(uuid,uuid),public.sd_launch_receipt(uuid,uuid),public.sd_launch_balance(uuid) to service_role;
commit;
