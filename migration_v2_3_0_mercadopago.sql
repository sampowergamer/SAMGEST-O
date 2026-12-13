-- SAM Gestão 2.3.0. Aplicar após 2.2.2. Não apaga lançamentos ou autorizações.
begin;
alter table public.sam22_platform_settings
 add column if not exists mp_initialized boolean not null default false,
 add column if not exists mp_last_webhook_at timestamptz,
 add column if not exists mp_last_simulation_at timestamptz;
update public.sam22_platform_settings set monthly_price=14.90,mp_initialized=true,
 subscription_title=case when subscription_title='SAM GESTÃO — Plano mensal'
 then 'SAM Gestão • Plano de 30 dias' else subscription_title end
 where id and not mp_initialized;
update public.sam22_platform_settings set billing_provider='mercadopago',release_version='2.3.0' where id;
-- Não confundir uma fatura de teste da Stripe com um pagamento em produção.
create or replace function public.sam23_paid_until(p_user uuid) returns timestamptz
language sql stable security definer set search_path='' as $$
 select max(i.period_end) from public.sam23_stripe_invoices i
 join public.sam23_stripe_checkouts c on c.id=i.checkout_id and c.livemode
 where i.user_id=p_user and i.status='paid' and i.amount>0 and i.currency='brl'
 and not exists(select 1 from public.sam23_stripe_risks r where r.invoice_id=i.invoice_id);
$$;

-- Só o servidor pode iniciar a venda após validar a conta recebedora.
create or replace function public.sam25_configure_mp(p_owner uuid,p_price numeric,p_enabled boolean,p_title text)
returns void language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.sam22_owners where user_id=p_owner)
 then raise exception 'Acesso exclusivo do administrador.'; end if;
 if p_title is null or length(trim(p_title)) not between 1 and 60 or p_price is null or
 p_price<1 or p_price>99999 or round(p_price,2)<>p_price or p_enabled is null then raise exception 'Plano inválido.'; end if;
 perform public.sam22_configure_billing(p_price,p_enabled);
 update public.sam22_platform_settings set billing_provider='mercadopago',subscription_title=trim(p_title) where id;
end $$;
revoke all on function public.sam25_configure_mp(uuid,numeric,boolean,text) from public,anon,authenticated;
grant execute on function public.sam25_configure_mp(uuid,numeric,boolean,text) to service_role;

create or replace function public.sam22_access_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid();s public.sam22_platform_settings%rowtype;m public.sam22_memberships%rowtype;
begin
 if u is null then raise exception 'Autenticação necessária.'; end if;
 select * into s from public.sam22_platform_settings where id;
 select * into m from public.sam22_memberships where user_id=u;
 return jsonb_build_object('can_write',coalesce(public.sam22_can_write(u),false),
  'is_owner',exists(select 1 from public.sam22_owners where user_id=u),
  'billing_enabled',s.billing_enabled,'billing_provider',s.billing_provider,'cycle_days',30,'trial_days',30,'monthly_price',s.monthly_price,'subscription_title',s.subscription_title,
  'trial_started_at',m.trial_started_at,'trial_ends_at',m.trial_ends_at,
  'paid_until',greatest(m.paid_until,public.sam23_paid_until(u)),
  'server_now',now(),'release_version',s.release_version,
  'release_seen',exists(select 1 from public.sam22_release_receipts where user_id=u and version=s.release_version));
end $$;

create or replace function public.sam22_new_member() returns trigger
language plpgsql security definer set search_path='' as $$
declare v_launch timestamptz;
begin
  select launch_at into v_launch from public.sam22_platform_settings where id and billing_enabled;
  insert into public.sam22_memberships(user_id,trial_started_at,trial_ends_at)
  values(new.id,case when v_launch is not null then now() end,
    case when v_launch is not null then now()+interval '30 days' end) on conflict do nothing;
  return new;
end $$;

create or replace function public.sam22_reserve_checkout(p_user uuid,p_amount numeric) returns jsonb
language plpgsql security definer set search_path='' as $$
declare c public.sam22_checkouts%rowtype;
begin
  perform 1 from public.sam22_memberships where user_id=p_user for update;
  if not found then raise exception 'Conta não localizada.'; end if;
  if exists(select 1 from public.sam22_owners where user_id=p_user) then raise exception 'ADM isento.'; end if;
  if exists(select 1 from public.sam23_stripe_checkouts where user_id=p_user and livemode
      and status in ('creating','open','complete','trialing','active','past_due','unpaid','incomplete','paused'))
      then raise exception 'Existe outra assinatura.'; end if;
  if not exists(select 1 from public.sam22_platform_settings where id and billing_enabled and billing_provider='mercadopago')
      then raise exception 'Plano indisponível.'; end if;
  select * into c from public.sam22_checkouts where user_id=p_user and status in ('creating','pending','authorized','paused')
    order by created_at desc limit 1;
  if found then
    if p_amount is distinct from c.amount then raise exception 'Atualize o preço.'; end if;
    if c.status='creating' and c.updated_at>now()-interval '60 seconds' then
      return jsonb_build_object('checkout',to_jsonb(c),'busy',true);
    end if;
    if c.status='creating' then
      update public.sam22_checkouts set updated_at=now() where id=c.id;
    end if;
    return jsonb_build_object('checkout',to_jsonb(c),'busy',false);
  end if;
  if not exists(select 1 from public.sam22_platform_settings where id and monthly_price=p_amount and billing_enabled for share)
    then raise exception 'Atualize o preço.'; end if;
  insert into public.sam22_checkouts(user_id,amount,consent_version) values(p_user,p_amount,'mp-30d-v1') returning * into c;
  return jsonb_build_object('checkout',to_jsonb(c),'busy',false);
end $$;

create or replace function public.sam22_record_subscription_payment(
  p_checkout uuid,p_payment_id text,p_amount numeric,p_currency text,p_status text,p_approved_at timestamptz,p_updated_at timestamptz
) returns void language plpgsql security definer set search_path='' as $$
declare c public.sam22_checkouts%rowtype; v_end timestamptz; v_trial timestamptz;
begin
  select * into c from public.sam22_checkouts where id=p_checkout for update;
  if not found then raise exception 'Assinatura não localizada.'; end if;
  perform 1 from public.sam22_memberships where user_id=c.user_id for update;
  if p_payment_id is null or p_payment_id!~'^[0-9]{1,30}$' then raise exception 'Pagamento inválido.'; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_payment_id,230));
  if p_currency is distinct from 'BRL' or p_amount is distinct from c.amount then raise exception 'Valor ou moeda divergentes.'; end if;
  if p_updated_at is null then raise exception 'Atualização do pagamento sem data.'; end if;
  if exists(select 1 from public.sam22_subscription_payments where mp_payment_id=p_payment_id and checkout_id<>c.id) then
    raise exception 'Pagamento já vinculado a outra assinatura.';
  end if;
  if exists(select 1 from public.sam22_subscription_payments where mp_payment_id=p_payment_id and
       (provider_updated_at>p_updated_at or (status in ('refunded','charged_back') and p_status='approved'))) then return; end if;
  select trial_ends_at into v_trial from public.sam22_memberships where user_id=c.user_id;
  if p_status='approved' then
    if p_approved_at is null or p_approved_at>now()+interval '5 minutes' then raise exception 'Data de pagamento inválida.'; end if;
    v_end:=greatest(p_approved_at,coalesce(v_trial,p_approved_at))+
      case when c.consent_version='mp-30d-v1' then interval '720 hours' else interval '1 month' end;
  end if;
  insert into public.sam22_subscription_payments(mp_payment_id,checkout_id,user_id,amount,currency,status,approved_at,period_end,provider_updated_at)
  values(p_payment_id,c.id,c.user_id,p_amount,p_currency,p_status,p_approved_at,v_end,p_updated_at)
  on conflict(mp_payment_id) do update set status=excluded.status,amount=excluded.amount,
    approved_at=coalesce(public.sam22_subscription_payments.approved_at,excluded.approved_at),
    period_end=case when excluded.status='approved' then coalesce(public.sam22_subscription_payments.period_end,excluded.period_end)
      else public.sam22_subscription_payments.period_end end,provider_updated_at=excluded.provider_updated_at,updated_at=now()
    where excluded.provider_updated_at>=public.sam22_subscription_payments.provider_updated_at;
  update public.sam22_memberships set paid_until=(select max(period_end) from public.sam22_subscription_payments
    where user_id=c.user_id and status='approved'),updated_at=now() where user_id=c.user_id;
  if p_status='approved' then
    insert into public.sam23_referral_rewards(invitee_id,inviter_id,invoice_id,amount)
     select invitee_id,inviter_id,'mp:'||p_payment_id,reward_snapshot
     from public.sam23_referrals where invitee_id=c.user_id and created_at<=p_approved_at on conflict do nothing;
  elsif p_status in ('refunded','charged_back','cancelled','in_mediation') then
    update public.sam23_referral_rewards set status=case when status in ('paid','review') then 'review' else 'void' end
    where invoice_id='mp:'||p_payment_id;
  end if;
end $$;

create or replace function public.sam23_claim_referral(p_code text) returns boolean
language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid();v_inviter uuid;s public.sam23_referral_settings%rowtype;
begin
 if u is null then raise exception 'Autenticação necessária.'; end if;
 if exists(select 1 from public.sam23_referrals where invitee_id=u) then return false; end if;
 select * into s from public.sam23_referral_settings where id;
 if not s.enabled or s.reward<=0 then return false; end if;
 if not exists(select 1 from auth.users where id=u and created_at>=s.created_at) then return false; end if;
 if exists(select 1 from public.sam22_subscription_payments where user_id=u and approved_at is not null) then return false; end if;
 if exists(select 1 from public.sam23_stripe_invoices where user_id=u and status='paid') then return false; end if;
 select user_id into v_inviter from public.sam23_referral_codes where code=lower(trim(p_code));
 if v_inviter is null or v_inviter=u then return false; end if;
 insert into public.sam23_referrals(invitee_id,inviter_id,reward_snapshot) values(u,v_inviter,s.reward) on conflict do nothing;
 return true;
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
   (select status from (select status,created_at from public.sam22_checkouts where user_id=u.id
     union all select status,created_at from public.sam23_stripe_checkouts where user_id=u.id and livemode) as s
     order by created_at desc limit 1) as subscription_status
  from auth.users u left join public.profiles p on p.id=u.id left join public.sam22_memberships m on m.user_id=u.id
  where coalesce(u.email,'') ilike '%'||left(coalesce(p_search,''),150)||'%' order by u.created_at desc,u.id limit 50 offset p_offset
 )x;
 return jsonb_build_object('users',rows,'total',v_count,'offset',p_offset);
end $$;

notify pgrst, 'reload schema';
commit;
