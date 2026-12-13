-- SAM GESTÃO 2.2. Execute após a migração 2.1 no mesmo Supabase.
-- Migração aditiva e transacional; não reinicia testes em uma segunda execução.
begin;

create table if not exists public.sam22_platform_settings (
  id boolean primary key default true check (id),
  monthly_price numeric(12,2) check (monthly_price > 0),
  billing_enabled boolean not null default false,
  launch_at timestamptz,
  release_version text not null default '2.2',
  updated_at timestamptz not null default now()
);
insert into public.sam22_platform_settings(id) values(true) on conflict do nothing;

create table if not exists public.sam22_owners (
  user_id uuid primary key references auth.users(id) on delete cascade
);
-- Usa a mesma conta proprietária do projeto recebido, com e-mail confirmado.
insert into public.sam22_owners(user_id)
select id from auth.users where lower(email)='ssamcat12@gmail.com' and email_confirmed_at is not null
on conflict do nothing;

create table if not exists public.sam22_memberships (
  user_id uuid primary key references auth.users(id) on delete cascade,
  trial_started_at timestamptz,
  trial_ends_at timestamptz,
  paid_until timestamptz,
  updated_at timestamptz not null default now()
);
insert into public.sam22_memberships(user_id) select id from auth.users on conflict do nothing;

create or replace function public.sam22_new_member() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_launch timestamptz;
begin
  select launch_at into v_launch from public.sam22_platform_settings where id;
  insert into public.sam22_memberships(user_id,trial_started_at,trial_ends_at)
  values(new.id,case when v_launch is not null then now() end,
    case when v_launch is not null then now()+interval '30 days' end) on conflict do nothing;
  return new;
end $$;
drop trigger if exists sam22_new_member_trigger on auth.users;
create trigger sam22_new_member_trigger after insert on auth.users
for each row execute function public.sam22_new_member();

create table if not exists public.sam22_release_receipts (
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null,
  seen_at timestamptz not null default now(),
  primary key(user_id,version)
);
create table if not exists public.sam22_checkouts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  amount numeric(12,2) not null check(amount>0),
  mp_preapproval_id text unique,
  checkout_url text,
  status text not null default 'creating',
  consent_version text not null default 'monthly-2.2',
  consented_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists sam22_one_open_checkout on public.sam22_checkouts(user_id)
where status in ('creating','pending','authorized','paused');
create table if not exists public.sam22_subscription_payments (
  mp_payment_id text primary key,
  checkout_id uuid not null references public.sam22_checkouts(id),
  user_id uuid not null references auth.users(id) on delete cascade,
  amount numeric(12,2) not null,
  currency text not null,
  status text not null,
  approved_at timestamptz,
  period_end timestamptz,
  provider_updated_at timestamptz not null,
  updated_at timestamptz not null default now()
);
create index if not exists sam22_payments_user on public.sam22_subscription_payments(user_id,period_end);

create or replace function public.sam22_can_write(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
  select p_user is not null and (
    not coalesce((select billing_enabled from public.sam22_platform_settings where id),false)
    or exists(select 1 from public.sam22_owners where user_id=p_user)
    or exists(select 1 from public.sam22_memberships where user_id=p_user
      and (trial_ends_at>now() or paid_until>now()))
  );
$$;
-- Guarda aplicada também às funções 2.1. Alterar o JavaScript não libera gravações.
create or replace function public.sam22_guard_write() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_role text:=coalesce(nullif(current_setting('request.jwt.claim.role',true),''),
  nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role','');
begin
  if v_uid is null and (v_role='service_role' or
    (session_user in ('postgres','supabase_admin','supabase_auth_admin') and current_setting('role',true) in ('none','postgres','supabase_admin','supabase_auth_admin'))) then
    if tg_op='DELETE' then return old; else return new; end if;
  end if;
  if v_uid is null or not public.sam22_can_write(v_uid) then
    raise exception 'Seu período de acesso terminou. Abra Configurações > Assinatura para continuar os lançamentos. Seu histórico continua disponível.';
  end if;
  if tg_op='DELETE' then return old; else return new; end if;
end $$;

create or replace function public.sam22_access_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); s public.sam22_platform_settings%rowtype; m public.sam22_memberships%rowtype;
begin
  if v_uid is null then raise exception 'Autenticação necessária.'; end if;
  select * into s from public.sam22_platform_settings where id;
  select * into m from public.sam22_memberships where user_id=v_uid;
  return jsonb_build_object('can_write',public.sam22_can_write(v_uid),
    'is_owner',exists(select 1 from public.sam22_owners where user_id=v_uid),
    'billing_enabled',s.billing_enabled,'monthly_price',s.monthly_price,
    'trial_started_at',m.trial_started_at,'trial_ends_at',m.trial_ends_at,'paid_until',m.paid_until,
    'server_now',now(),'release_version',s.release_version,
    'release_seen',exists(select 1 from public.sam22_release_receipts where user_id=v_uid and version=s.release_version));
end $$;
create or replace function public.sam22_mark_release_seen() returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null then raise exception 'Autenticação necessária.'; end if;
  insert into public.sam22_release_receipts(user_id,version)
  select auth.uid(),release_version from public.sam22_platform_settings where id on conflict do nothing;
end $$;

-- Somente a função no servidor pode alterar preço, ativar a cobrança e iniciar o teste.
-- A primeira ativação concede 30 dias a TODAS as contas existentes. Reativar não reinicia testes.
create or replace function public.sam22_configure_billing(p_price numeric,p_enabled boolean) returns void
language plpgsql security definer set search_path='' as $$
declare v_launch timestamptz;
begin
  if p_price is null or p_price<=0 or p_price>99999 or p_enabled is null then raise exception 'Preço inválido.'; end if;
  perform 1 from public.sam22_platform_settings where id for update;
  update public.sam22_platform_settings set monthly_price=round(p_price,2),billing_enabled=p_enabled,
    launch_at=case when p_enabled then coalesce(launch_at,now()) else launch_at end,updated_at=now() where id
    returning launch_at into v_launch;
  if p_enabled then
    update public.sam22_memberships set trial_started_at=coalesce(trial_started_at,greatest(v_launch,now())),
      trial_ends_at=coalesce(trial_ends_at,greatest(v_launch,now())+interval '30 days'),updated_at=now()
      where trial_ends_at is null;
  end if;
end $$;

-- Idempotência no pagamento: o mesmo ID nunca acrescenta um segundo mês.
-- O servidor valida assinatura, conta recebedora, valor, moeda e vínculo à fatura antes desta chamada.
create or replace function public.sam22_record_subscription_payment(
  p_checkout uuid,p_payment_id text,p_amount numeric,p_currency text,p_status text,p_approved_at timestamptz,p_updated_at timestamptz
) returns void language plpgsql security definer set search_path='' as $$
declare c public.sam22_checkouts%rowtype; v_end timestamptz; v_trial timestamptz;
begin
  select * into c from public.sam22_checkouts where id=p_checkout for update;
  if not found then raise exception 'Assinatura não localizada.'; end if;
  perform 1 from public.sam22_memberships where user_id=c.user_id for update;
  if p_payment_id is null or p_payment_id!~'^[0-9]{1,30}$' then raise exception 'Pagamento inválido.'; end if;
  if p_currency<>'BRL' or p_amount<>c.amount then raise exception 'Valor ou moeda divergentes.'; end if;
  if p_updated_at is null then raise exception 'Atualização do pagamento sem data.'; end if;
  if exists(select 1 from public.sam22_subscription_payments where mp_payment_id=p_payment_id and checkout_id<>c.id) then
    raise exception 'Pagamento já vinculado a outra assinatura.';
  end if;
  select trial_ends_at into v_trial from public.sam22_memberships where user_id=c.user_id;
  if p_status='approved' then
    if p_approved_at is null or p_approved_at>now()+interval '5 minutes' then raise exception 'Data de pagamento inválida.'; end if;
    v_end:=greatest(p_approved_at,coalesce(v_trial,p_approved_at))+interval '1 month';
  end if;
  insert into public.sam22_subscription_payments(mp_payment_id,checkout_id,user_id,amount,currency,status,approved_at,period_end,provider_updated_at)
  values(p_payment_id,c.id,c.user_id,p_amount,p_currency,p_status,p_approved_at,v_end,p_updated_at)
  on conflict(mp_payment_id) do update set status=excluded.status,amount=excluded.amount,
    period_end=case when excluded.status='approved' then coalesce(public.sam22_subscription_payments.period_end,excluded.period_end)
      else public.sam22_subscription_payments.period_end end,provider_updated_at=excluded.provider_updated_at,updated_at=now()
    where excluded.provider_updated_at>=public.sam22_subscription_payments.provider_updated_at;
  update public.sam22_memberships set paid_until=(select max(period_end) from public.sam22_subscription_payments
    where user_id=c.user_id and status='approved'),updated_at=now() where user_id=c.user_id;
end $$;

create or replace function public.sam22_reserve_checkout(p_user uuid,p_amount numeric) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.sam22_checkouts%rowtype;
begin
  perform 1 from public.sam22_memberships where user_id=p_user for update;
  if not found then raise exception 'Conta não localizada.'; end if;
  select * into c from public.sam22_checkouts where user_id=p_user and status in ('creating','pending','authorized','paused')
    order by created_at desc limit 1;
  if found then
    if c.status='creating' and c.updated_at>now()-interval '60 seconds' then
      return jsonb_build_object('checkout',to_jsonb(c),'busy',true);
    end if;
    if c.status='creating' then
      update public.sam22_checkouts set updated_at=now() where id=c.id;
    end if;
    return jsonb_build_object('checkout',to_jsonb(c),'busy',false);
  end if;
  insert into public.sam22_checkouts(user_id,amount) values(p_user,p_amount) returning * into c;
  return jsonb_build_object('checkout',to_jsonb(c),'busy',false);
end $$;

-- Gestão adicional: produção por turno, vales e despesas de combustível.
create table if not exists public.sam22_additional_settings (
  user_id uuid primary key references auth.users(id) on delete cascade,
  enabled boolean not null default false,
  morning_rate numeric(12,2) not null default 4 check(morning_rate>=0),
  afternoon_rate numeric(12,2) not null default 4 check(afternoon_rate>=0),
  morning_mode text not null default 'per_package' check(morning_mode in ('per_package','fixed')),
  afternoon_mode text not null default 'per_package' check(afternoon_mode in ('per_package','fixed'))
);
create table if not exists public.sam22_shift_loads (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  work_date date not null,
  shift text not null check(shift in ('morning','afternoon')),
  received integer not null check(received>0),
  delivered integer not null check(delivered>=0 and delivered<=received),
  pricing_mode text not null check(pricing_mode in ('per_package','fixed')),
  rate numeric(12,2) not null check(rate>=0),
  amount numeric(14,2) not null check(amount>=0),
  notes text not null default '' check(length(notes)<=500),
  request_key uuid not null,
  created_at timestamptz not null default now(),
  unique(user_id,request_key)
);
create index if not exists sam22_loads_date on public.sam22_shift_loads(user_id,work_date);
create table if not exists public.sam22_fuel_entries (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_date date not null,
  kind text not null check(kind in ('voucher','expense')),
  amount numeric(12,2) not null check(amount>0),
  notes text not null default '' check(length(notes)<=500),
  request_key uuid not null,
  created_at timestamptz not null default now(),
  unique(user_id,request_key)
);
create index if not exists sam22_fuel_date on public.sam22_fuel_entries(user_id,entry_date);
create table if not exists public.sam22_additional_closings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  start_date date not null,
  end_date date not null check(end_date>=start_date and end_date-start_date<=31),
  summary jsonb not null,
  status text not null default 'closed' check(status in ('closed','reopened')),
  created_at timestamptz not null default now(),
  reopened_at timestamptz
);
create index if not exists sam22_additional_closing_dates on public.sam22_additional_closings(user_id,start_date,end_date);

create or replace function public.sam22_assert_open_date(p_date date) returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.sam22_can_write(auth.uid()) then raise exception 'Acesso para lançamentos indisponível. Confira sua assinatura.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(auth.uid()::text));
  if p_date is null then raise exception 'Informe a data.'; end if;
  if exists(select 1 from public.sam22_additional_closings where user_id=auth.uid() and status='closed' and p_date between start_date and end_date) then
    raise exception 'Esta data pertence a um período fechado. Reabra o fechamento antes de corrigir.';
  end if;
end $$;
create or replace function public.sam22_save_load(p_date date,p_shift text,p_received integer,p_delivered integer,
  p_rate numeric,p_mode text,p_notes text,p_request_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_id uuid; v_amount numeric;
begin
  perform public.sam22_assert_open_date(p_date);
  if not exists(select 1 from public.sam22_additional_settings where user_id=auth.uid() and enabled) then raise exception 'Ative a Gestão adicional nas configurações.'; end if;
  select id into v_id from public.sam22_shift_loads where user_id=auth.uid() and request_key=p_request_key;
  if found then return v_id; end if;
  if p_received is null or p_received<=0 or p_received>1000000 or p_delivered is null or p_delivered<0 or p_delivered>p_received
    or p_rate is null or p_rate<0 or p_rate>99999 or p_mode is null or p_mode not in ('per_package','fixed') then raise exception 'Quantidade ou valor inválido.'; end if;
  v_amount:=case when p_mode='fixed' then round(p_rate,2) else p_delivered*round(p_rate,2) end;
  insert into public.sam22_shift_loads(user_id,work_date,shift,received,delivered,pricing_mode,rate,amount,notes,request_key)
  values(auth.uid(),p_date,p_shift,p_received,p_delivered,p_mode,round(p_rate,2),v_amount,coalesce(trim(p_notes),''),p_request_key)
  returning id into v_id;
  return v_id;
end $$;
create or replace function public.sam22_save_fuel(p_date date,p_kind text,p_amount numeric,p_notes text,p_request_key uuid) returns uuid
language plpgsql security definer set search_path='' as $$
declare v_id uuid;
begin
  perform public.sam22_assert_open_date(p_date);
  if not exists(select 1 from public.sam22_additional_settings where user_id=auth.uid() and enabled) then raise exception 'Ative a Gestão adicional nas configurações.'; end if;
  select id into v_id from public.sam22_fuel_entries where user_id=auth.uid() and request_key=p_request_key;
  if found then return v_id; end if;
  if p_amount is null or p_amount<0.01 or p_amount>99999999 then raise exception 'Informe um valor maior que zero.'; end if;
  insert into public.sam22_fuel_entries(user_id,entry_date,kind,amount,notes,request_key)
  values(auth.uid(),p_date,p_kind,round(p_amount,2),coalesce(trim(p_notes),''),p_request_key) returning id into v_id;
  return v_id;
end $$;
create or replace function public.sam22_delete_additional(p_kind text,p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
declare v_date date;
begin
  if p_kind='load' then select work_date into v_date from public.sam22_shift_loads where id=p_id and user_id=auth.uid();
  elsif p_kind='fuel' then select entry_date into v_date from public.sam22_fuel_entries where id=p_id and user_id=auth.uid();
  else raise exception 'Registro inválido.'; end if;
  if v_date is null then raise exception 'Registro não encontrado.'; end if;
  perform public.sam22_assert_open_date(v_date);
  if p_kind='load' then delete from public.sam22_shift_loads where id=p_id and user_id=auth.uid();
  else delete from public.sam22_fuel_entries where id=p_id and user_id=auth.uid(); end if;
end $$;
create or replace function public.sam22_additional_summary(p_start date,p_end date) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare v_morning numeric;v_afternoon numeric;v_voucher numeric;v_expense numeric;v_received bigint;v_delivered bigint;
begin
  if auth.uid() is null then raise exception 'Autenticação necessária.'; end if;
  if p_start is null or p_end is null or p_end<p_start or p_end-p_start>31 then raise exception 'Selecione um período de até 32 dias.'; end if;
  select coalesce(sum(amount) filter(where shift='morning'),0),coalesce(sum(amount) filter(where shift='afternoon'),0),
    coalesce(sum(received),0),coalesce(sum(delivered),0) into v_morning,v_afternoon,v_received,v_delivered
    from public.sam22_shift_loads where user_id=auth.uid() and work_date between p_start and p_end;
  select coalesce(sum(amount) filter(where kind='voucher'),0),coalesce(sum(amount) filter(where kind='expense'),0)
    into v_voucher,v_expense from public.sam22_fuel_entries where user_id=auth.uid() and entry_date between p_start and p_end;
  return jsonb_build_object('morning',v_morning,'afternoon',v_afternoon,'production',v_morning+v_afternoon,
    'voucher',v_voucher,'expense',v_expense,'fuel_balance',v_voucher-v_expense,
    'balance',v_morning+v_afternoon+v_voucher-v_expense,'received',v_received,'delivered',v_delivered);
end $$;
create or replace function public.sam22_close_additional(p_start date,p_end date) returns jsonb
language plpgsql security definer set search_path='' as $$
declare v_summary jsonb;
begin
  perform public.sam22_assert_open_date(p_start);
  if exists(select 1 from public.sam22_additional_closings where user_id=auth.uid() and status='closed'
    and start_date<=p_end and end_date>=p_start) then raise exception 'Já existe fechamento neste período.'; end if;
  v_summary:=public.sam22_additional_summary(p_start,p_end);
  insert into public.sam22_additional_closings(user_id,start_date,end_date,summary) values(auth.uid(),p_start,p_end,v_summary);
  return v_summary;
end $$;
create or replace function public.sam22_reopen_additional(p_id uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
  if auth.uid() is null or not public.sam22_can_write(auth.uid()) then raise exception 'Confira sua assinatura para alterar registros.'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(auth.uid()::text));
  update public.sam22_additional_closings set status='reopened',reopened_at=now() where id=p_id and user_id=auth.uid() and status='closed';
  if not found then raise exception 'Fechamento não encontrado.'; end if;
end $$;

-- RLS e privilégios explícitos: o navegador não pode liberar planos ou inventar pagamentos.
do $$
declare t text;
begin
  foreach t in array array['sam22_platform_settings','sam22_owners','sam22_memberships','sam22_release_receipts',
    'sam22_checkouts','sam22_subscription_payments','sam22_additional_settings','sam22_shift_loads','sam22_fuel_entries','sam22_additional_closings'] loop
    execute format('alter table public.%I enable row level security',t);
    execute format('revoke all on public.%I from anon, authenticated',t);
    execute format('grant all on public.%I to service_role',t);
    execute format('grant select on public.%I to authenticated',t);
    execute format('drop policy if exists sam22_own_read on public.%I',t);
    if t='sam22_platform_settings' then
      execute format('create policy sam22_own_read on public.%I for select to authenticated using(true)',t);
    else
      execute format('create policy sam22_own_read on public.%I for select to authenticated using(user_id=auth.uid())',t);
    end if;
  end loop;
  foreach t in array array['daily_closings','financial_adjustments','received_payments','frozen_returns','user_rates',
    'sam21_delivery_lots','sam21_delivery_attempts','sam22_additional_settings','sam22_shift_loads','sam22_fuel_entries','sam22_additional_closings'] loop
    if to_regclass('public.'||t) is null then raise exception 'Tabela necessária ausente: %. Confira as migrações anteriores.',t; end if;
    execute format('drop trigger if exists sam22_guard on public.%I',t);
    execute format('create trigger sam22_guard before insert or update or delete on public.%I for each row execute function public.sam22_guard_write()',t);
  end loop;
end $$;
grant insert,update on public.sam22_additional_settings to authenticated;
drop policy if exists sam22_settings_insert on public.sam22_additional_settings;
drop policy if exists sam22_settings_update on public.sam22_additional_settings;
create policy sam22_settings_insert on public.sam22_additional_settings for insert to authenticated with check(user_id=auth.uid());
create policy sam22_settings_update on public.sam22_additional_settings for update to authenticated using(user_id=auth.uid()) with check(user_id=auth.uid());

-- Revoga EXECUTE público inclusive de auxiliares SECURITY DEFINER.
do $$
declare f record;
begin
  for f in select oid::regprocedure as signature from pg_proc where pronamespace='public'::regnamespace and proname like 'sam22\_%' escape '\' loop
    execute format('revoke all on function %s from public, anon, authenticated',f.signature);
    execute format('grant execute on function %s to service_role',f.signature);
  end loop;
end $$;
grant execute on function public.sam22_access_status(),public.sam22_mark_release_seen(),
 public.sam22_save_load(date,text,integer,integer,numeric,text,text,uuid),
 public.sam22_save_fuel(date,text,numeric,text,uuid),public.sam22_delete_additional(text,uuid),
 public.sam22_additional_summary(date,date),public.sam22_close_additional(date,date),public.sam22_reopen_additional(uuid)
 to authenticated;
commit;
