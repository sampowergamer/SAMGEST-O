-- SAM GESTÃO 2.2.1: aplicar DEPOIS de migration_v2_2.sql.
-- Preserva lançamentos, prazos gratuitos e pagamentos anteriores.
begin;
alter table public.sam22_platform_settings
  add column if not exists billing_provider text not null default 'stripe',
  add column if not exists stripe_product_id text,
  add column if not exists stripe_price_id text,
  add column if not exists stripe_livemode boolean not null default false;
update public.sam22_platform_settings set billing_provider='stripe',release_version='2.2.1' where id;

create table if not exists public.sam23_stripe_customers (
 user_id uuid not null references auth.users(id) on delete cascade,
 livemode boolean not null,
 customer_id text not null unique check(customer_id ~ '^cus_[A-Za-z0-9]+$'),
 primary key(user_id,livemode)
);
create table if not exists public.sam23_stripe_checkouts (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references auth.users(id) on delete cascade,
 customer_id text not null,
 livemode boolean not null,
 price_id text not null,
 amount numeric(12,2) not null check(amount>0),
 session_id text unique,
 subscription_id text unique,
 checkout_url text,
 request_params jsonb,
 status text not null default 'creating',
 cancel_at_period_end boolean not null default false,
 consent_version text not null default 'monthly-stripe-2.2.1',
 consented_at timestamptz not null default now(),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create unique index if not exists sam23_one_open_checkout on public.sam23_stripe_checkouts(user_id,livemode)
 where status in ('creating','open','complete','trialing','active','past_due','unpaid','incomplete','paused');
create table if not exists public.sam23_stripe_invoices (
 invoice_id text primary key check(invoice_id ~ '^in_[A-Za-z0-9]+$'),
 checkout_id uuid not null references public.sam23_stripe_checkouts(id),
 user_id uuid not null references auth.users(id) on delete cascade,
 status text not null,
 amount numeric(12,2) not null,
 currency text not null,
 period_end timestamptz,
 updated_at timestamptz not null default now()
);
create index if not exists sam23_invoice_user on public.sam23_stripe_invoices(user_id,period_end);
create table if not exists public.sam23_stripe_risks (
 invoice_id text primary key,
 user_id uuid not null references auth.users(id) on delete cascade,
 reason text not null,
 event_id text not null,
 created_at timestamptz not null default now()
);
create table if not exists public.sam23_stripe_events (
 event_id text primary key,
 event_type text not null,
 processed_at timestamptz not null default now()
);

create or replace function public.sam23_paid_until(p_user uuid) returns timestamptz
language sql stable security definer set search_path='' as $$
 select max(i.period_end) from public.sam23_stripe_invoices i
 join public.sam23_stripe_checkouts c on c.id=i.checkout_id
 join public.sam22_platform_settings s on s.id and s.stripe_livemode=c.livemode
 where i.user_id=p_user and i.status='paid' and i.amount>0 and i.currency='brl'
 and not exists(select 1 from public.sam23_stripe_risks r where r.invoice_id=i.invoice_id);
$$;
create or replace function public.sam22_can_write(p_user uuid) returns boolean
language sql stable security definer set search_path='' as $$
 select p_user is not null and (
   not coalesce((select billing_enabled from public.sam22_platform_settings where id),false)
   or exists(select 1 from public.sam22_owners where user_id=p_user)
   or exists(select 1 from public.sam22_memberships where user_id=p_user and (trial_ends_at>now() or paid_until>now()))
   or coalesce(public.sam23_paid_until(p_user)>now(),false)
 );
$$;
create or replace function public.sam22_access_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid();s public.sam22_platform_settings%rowtype;m public.sam22_memberships%rowtype;
begin
 if u is null then raise exception 'Autenticação necessária.'; end if;
 select * into s from public.sam22_platform_settings where id;
 select * into m from public.sam22_memberships where user_id=u;
 return jsonb_build_object('can_write',coalesce(public.sam22_can_write(u),false),
   'is_owner',exists(select 1 from public.sam22_owners where user_id=u),
   'billing_enabled',s.billing_enabled,'billing_provider','stripe','monthly_price',s.monthly_price,
   'trial_started_at',m.trial_started_at,'trial_ends_at',m.trial_ends_at,
   'paid_until',greatest(m.paid_until,public.sam23_paid_until(u)),
   'server_now',now(),'release_version',s.release_version,
   'release_seen',exists(select 1 from public.sam22_release_receipts where user_id=u and version=s.release_version));
end $$;

create or replace function public.sam23_configure_stripe(p_price numeric,p_product text,p_price_id text,p_enabled boolean,p_live boolean)
returns void language plpgsql security definer set search_path='' as $$
begin
 if p_product is null or p_product!~'^prod_[A-Za-z0-9]+$' or p_price_id is null or p_price_id!~'^price_[A-Za-z0-9]+$' then
   raise exception 'Catálogo Stripe inválido.';
 end if;
 perform public.sam22_configure_billing(p_price,p_enabled);
 update public.sam22_platform_settings set stripe_product_id=p_product,stripe_price_id=p_price_id,stripe_livemode=p_live,billing_provider='stripe' where id;
end $$;

create or replace function public.sam23_reserve_checkout(p_user uuid,p_customer text,p_price text,p_amount numeric,p_live boolean)
returns jsonb language plpgsql security definer set search_path='' as $$
declare c public.sam23_stripe_checkouts%rowtype;
begin
 perform 1 from public.sam22_memberships where user_id=p_user for update;
 if not found then raise exception 'Conta não localizada.'; end if;
 if not exists(select 1 from public.sam23_stripe_customers where user_id=p_user and customer_id=p_customer and livemode=p_live) then raise exception 'Cliente divergente.'; end if;
 select * into c from public.sam23_stripe_checkouts where user_id=p_user and livemode=p_live
  and status in ('creating','open','complete','trialing','active','past_due','unpaid','incomplete','paused') order by created_at desc limit 1;
 if found then
  if c.status='creating' and c.updated_at>now()-interval '60 seconds' then
   return jsonb_build_object('checkout',to_jsonb(c),'busy',true);
  end if;
  if c.status='creating' then update public.sam23_stripe_checkouts set updated_at=now() where id=c.id; end if;
  return jsonb_build_object('checkout',to_jsonb(c),'busy',false);
 end if;
 insert into public.sam23_stripe_checkouts(user_id,customer_id,price_id,amount,livemode) values(p_user,p_customer,p_price,p_amount,p_live) returning * into c;
 return jsonb_build_object('checkout',to_jsonb(c),'busy',false);
end $$;

create or replace function public.sam23_record_invoice(p_checkout uuid,p_invoice text,p_status text,p_amount numeric,p_currency text,p_end timestamptz)
returns void language plpgsql security definer set search_path='' as $$
declare c public.sam23_stripe_checkouts%rowtype;
begin
 select * into c from public.sam23_stripe_checkouts where id=p_checkout for update;
 if not found then raise exception 'Assinatura não localizada.'; end if;
 if p_invoice is null or p_invoice!~'^in_[A-Za-z0-9]+$' or p_currency<>'brl' or p_amount<>c.amount then raise exception 'Fatura divergente.'; end if;
 if p_status='paid' and (p_end is null or p_end>now()+interval '2 months') then raise exception 'Período de fatura inválido.'; end if;
 if exists(select 1 from public.sam23_stripe_invoices where invoice_id=p_invoice and checkout_id<>c.id) then raise exception 'Fatura já vinculada.'; end if;
 insert into public.sam23_stripe_invoices(invoice_id,checkout_id,user_id,status,amount,currency,period_end)
 values(p_invoice,c.id,c.user_id,p_status,p_amount,p_currency,p_end)
 on conflict(invoice_id) do update set status=excluded.status,period_end=excluded.period_end,updated_at=now();
 -- Riscos são registrados à parte: um webhook atrasado de fatura paga nunca remove um estorno/disputa.
end $$;

do $$ declare t text; begin
 foreach t in array array['sam23_stripe_customers','sam23_stripe_checkouts','sam23_stripe_invoices','sam23_stripe_risks','sam23_stripe_events'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
  if t<>'sam23_stripe_events' then
   execute format('grant select on public.%I to authenticated',t);
   execute format('drop policy if exists sam23_own_read on public.%I',t);
   execute format('create policy sam23_own_read on public.%I for select to authenticated using(user_id=auth.uid())',t);
  end if;
 end loop;
end $$;
revoke all on function public.sam23_paid_until(uuid),public.sam23_configure_stripe(numeric,text,text,boolean,boolean),
 public.sam23_reserve_checkout(uuid,text,text,numeric,boolean),public.sam23_record_invoice(uuid,text,text,numeric,text,timestamptz) from public,anon,authenticated;
grant execute on function public.sam23_paid_until(uuid),public.sam23_configure_stripe(numeric,text,text,boolean,boolean),
 public.sam23_reserve_checkout(uuid,text,text,numeric,boolean),public.sam23_record_invoice(uuid,text,text,numeric,text,timestamptz) to service_role;
-- Administração e indicação. O administrador conserva os próprios lançamentos e a isenção.
create table if not exists public.sam23_referral_settings (
 id boolean primary key default true check(id),enabled boolean not null default false,
 reward numeric(12,2) not null default 0 check(reward>=0),created_at timestamptz not null default now()
);
insert into public.sam23_referral_settings(id) values(true) on conflict do nothing;
create table if not exists public.sam23_referral_codes (
 user_id uuid primary key references auth.users(id) on delete cascade,
 code text unique not null default substr(replace(gen_random_uuid()::text,'-',''),1,16)
);
create table if not exists public.sam23_referrals (
 invitee_id uuid primary key references auth.users(id) on delete cascade,
 inviter_id uuid not null references auth.users(id) on delete cascade,
 reward_snapshot numeric(12,2) not null check(reward_snapshot>0),
 created_at timestamptz not null default now(),check(invitee_id<>inviter_id)
);
create table if not exists public.sam23_referral_rewards (
 id uuid primary key default gen_random_uuid(),
 invitee_id uuid unique not null references auth.users(id) on delete cascade,
 inviter_id uuid not null references auth.users(id) on delete cascade,
 invoice_id text not null unique,
 amount numeric(12,2) not null check(amount>0),
 status text not null default 'pending' check(status in ('pending','paid','void','review')),
 created_at timestamptz not null default now(),paid_at timestamptz,paid_by uuid
);
create or replace function public.sam23_claim_referral(p_code text) returns boolean
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();v_inviter uuid;s public.sam23_referral_settings%rowtype;
begin
 if u is null then raise exception 'Autenticação necessária.'; end if;
 if exists(select 1 from public.sam23_referrals where invitee_id=u) then return false; end if;
 select * into s from public.sam23_referral_settings where id;
 if not s.enabled or s.reward<=0 then return false; end if;
 if not exists(select 1 from auth.users where id=u and created_at>=s.created_at) then return false; end if;
 if exists(select 1 from public.sam23_stripe_invoices where user_id=u and status='paid') then return false; end if;
 select user_id into v_inviter from public.sam23_referral_codes where code=lower(trim(p_code));
 if v_inviter is null or v_inviter=u then return false; end if;
 insert into public.sam23_referrals(invitee_id,inviter_id,reward_snapshot) values(u,v_inviter,s.reward) on conflict do nothing;
 return true;
end $$;
create or replace function public.sam23_award_referral(p_invoice text) returns void
language plpgsql security definer set search_path='' as $$
declare i public.sam23_stripe_invoices%rowtype;r public.sam23_referrals%rowtype;
begin
 select * into i from public.sam23_stripe_invoices where invoice_id=p_invoice and status='paid' and amount>0;
 if not found or exists(select 1 from public.sam23_stripe_risks where invoice_id=p_invoice) then return; end if;
 select * into r from public.sam23_referrals where invitee_id=i.user_id;
 if not found then return; end if;
 insert into public.sam23_referral_rewards(invitee_id,inviter_id,invoice_id,amount)
 values(r.invitee_id,r.inviter_id,i.invoice_id,r.reward_snapshot) on conflict do nothing;
end $$;
create or replace function public.sam23_referral_risk() returns trigger
language plpgsql security definer set search_path='' as $$
begin
 update public.sam23_referral_rewards set status=case when status in ('paid','review') then 'review' else 'void' end
 where invoice_id=new.invoice_id;
 return new;
end $$;
drop trigger if exists sam23_referral_risk_trigger on public.sam23_stripe_risks;
create trigger sam23_referral_risk_trigger after insert or update on public.sam23_stripe_risks
 for each row execute function public.sam23_referral_risk();
create or replace function public.sam23_referral_overview() returns jsonb
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();v_code text;v_owner boolean;s public.sam23_referral_settings%rowtype;v_rewards jsonb;
begin
 if u is null then raise exception 'Autenticação necessária.'; end if;
 insert into public.sam23_referral_codes(user_id) values(u) on conflict do nothing;
 select code into v_code from public.sam23_referral_codes where user_id=u;
 select * into s from public.sam23_referral_settings where id;
 select exists(select 1 from public.sam22_owners where user_id=u) into v_owner;
 if v_owner then
  select coalesce(jsonb_agg(x),'[]') into v_rewards from (
   select r.id,r.amount,r.status,r.created_at,r.paid_at,a.email as inviter_email,b.email as invitee_email
   from public.sam23_referral_rewards r join auth.users a on a.id=r.inviter_id join auth.users b on b.id=r.invitee_id
   order by r.created_at desc limit 200
  )x;
 end if;
 return jsonb_build_object('enabled',s.enabled,'reward',s.reward,'code',v_code,'is_owner',v_owner,
   'invited_count',(select count(*) from public.sam23_referrals where inviter_id=u),
   'pending_total',coalesce((select sum(amount) from public.sam23_referral_rewards where inviter_id=u and status='pending'),0),
   'paid_total',coalesce((select sum(amount) from public.sam23_referral_rewards where inviter_id=u and status='paid'),0),
   'admin_rewards',v_rewards);
end $$;
create or replace function public.sam23_configure_referrals(p_enabled boolean,p_reward numeric) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.sam22_owners where user_id=auth.uid()) then raise exception 'Acesso exclusivo do administrador.'; end if;
 if p_enabled is null or p_reward is null or p_reward<0 or p_reward>99999 or (p_enabled and p_reward<0.01) then raise exception 'Informe a recompensa antes de ativar.'; end if;
 update public.sam23_referral_settings set enabled=p_enabled,reward=round(p_reward,2) where id;
end $$;
create or replace function public.sam23_mark_referral_paid(p_reward uuid) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.sam22_owners where user_id=auth.uid()) then raise exception 'Acesso exclusivo do administrador.'; end if;
 update public.sam23_referral_rewards set status='paid',paid_at=now(),paid_by=auth.uid() where id=p_reward and status='pending';
 if not found then raise exception 'Recompensa pendente não localizada.'; end if;
 -- Registro de um pagamento externo já realizado. Esta função não transfere dinheiro.
end $$;
create or replace function public.sam23_admin_users(p_search text default '',p_offset integer default 0) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare rows jsonb;v_count bigint;
begin
 if not exists(select 1 from public.sam22_owners where user_id=auth.uid()) then raise exception 'Acesso exclusivo do administrador.'; end if;
 if p_offset<0 or p_offset>100000 then raise exception 'Página inválida.'; end if;
 select count(*) into v_count from auth.users u where coalesce(u.email,'') ilike '%'||left(coalesce(p_search,''),150)||'%';
 select coalesce(jsonb_agg(x),'[]') into rows from (
  select u.id,u.email,coalesce(p.full_name,u.raw_user_meta_data->>'full_name',u.raw_user_meta_data->>'name','Usuário') as full_name,
   u.created_at,m.trial_ends_at,greatest(m.paid_until,public.sam23_paid_until(u.id)) as paid_until,
   exists(select 1 from public.sam22_owners where user_id=u.id) as is_owner,
   coalesce(public.sam22_can_write(u.id),false) as can_write,
   (select status from public.sam23_stripe_checkouts where user_id=u.id order by created_at desc limit 1) as subscription_status
  from auth.users u left join public.profiles p on p.id=u.id left join public.sam22_memberships m on m.user_id=u.id
  where coalesce(u.email,'') ilike '%'||left(coalesce(p_search,''),150)||'%' order by u.created_at desc,u.id limit 50 offset p_offset
 )x;
 return jsonb_build_object('users',rows,'total',v_count,'offset',p_offset);
end $$;
do $$ declare t text;begin
 foreach t in array array['sam23_referral_settings','sam23_referral_codes','sam23_referrals','sam23_referral_rewards'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,anon,authenticated',t);
  execute format('grant all on public.%I to service_role',t);
 end loop;
end $$;
revoke all on function public.sam23_claim_referral(text),public.sam23_award_referral(text),public.sam23_referral_risk(),
 public.sam23_referral_overview(),public.sam23_configure_referrals(boolean,numeric),public.sam23_mark_referral_paid(uuid),public.sam23_admin_users(text,integer)
 from public,anon,authenticated;
grant execute on function public.sam23_award_referral(text),public.sam23_referral_risk() to service_role;
grant execute on function public.sam23_claim_referral(text),public.sam23_referral_overview(),public.sam23_configure_referrals(boolean,numeric),
 public.sam23_mark_referral_paid(uuid),public.sam23_admin_users(text,integer) to authenticated,service_role;
commit;
