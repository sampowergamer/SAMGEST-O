-- SAM GESTÃO 2.2.2. Aplicar após migration_v2_2_1_stripe.sql.
-- Acrescenta títulos editáveis sem alterar valores, prazos, pacotes ou pagamentos.
begin;
alter table public.sam22_platform_settings
 add column if not exists subscription_title text not null default 'SAM GESTÃO — Plano mensal';
alter table public.sam23_referral_settings
 add column if not exists title text not null default 'Indique e ganhe';
update public.sam22_platform_settings set release_version='2.2.2' where id;

create or replace function public.sam24_set_plan_title(p_title text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.sam22_owners where user_id=auth.uid()) then raise exception 'Acesso exclusivo do administrador.'; end if;
 if p_title is null or length(trim(p_title)) not between 1 and 80 then raise exception 'Informe um título de 1 a 80 caracteres.'; end if;
 update public.sam22_platform_settings set subscription_title=trim(p_title),updated_at=now() where id;
end $$;
create or replace function public.sam24_configure_referrals(p_enabled boolean,p_reward numeric,p_title text) returns void
language plpgsql security definer set search_path='' as $$
begin
 if not exists(select 1 from public.sam22_owners where user_id=auth.uid()) then raise exception 'Acesso exclusivo do administrador.'; end if;
 if p_title is null or length(trim(p_title)) not between 1 and 80 then raise exception 'Informe um título de 1 a 80 caracteres.'; end if;
 perform public.sam23_configure_referrals(p_enabled,p_reward);
 update public.sam23_referral_settings set title=trim(p_title) where id;
end $$;

create or replace function public.sam22_access_status() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare u uuid:=auth.uid();s public.sam22_platform_settings%rowtype;m public.sam22_memberships%rowtype;
begin
 if u is null then raise exception 'Autenticação necessária.'; end if;
 select * into s from public.sam22_platform_settings where id;
 select * into m from public.sam22_memberships where user_id=u;
 return jsonb_build_object('can_write',coalesce(public.sam22_can_write(u),false),
  'is_owner',exists(select 1 from public.sam22_owners where user_id=u),
  'billing_enabled',s.billing_enabled,'billing_provider','stripe','monthly_price',s.monthly_price,'subscription_title',s.subscription_title,
  'trial_started_at',m.trial_started_at,'trial_ends_at',m.trial_ends_at,
  'paid_until',greatest(m.paid_until,public.sam23_paid_until(u)),
  'server_now',now(),'release_version',s.release_version,
  'release_seen',exists(select 1 from public.sam22_release_receipts where user_id=u and version=s.release_version));
end $$;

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
 return jsonb_build_object('enabled',s.enabled,'reward',s.reward,'title',s.title,'code',v_code,'is_owner',v_owner,
  'invited_count',(select count(*) from public.sam23_referrals where inviter_id=u),
  'pending_total',coalesce((select sum(amount) from public.sam23_referral_rewards where inviter_id=u and status='pending'),0),
  'paid_total',coalesce((select sum(amount) from public.sam23_referral_rewards where inviter_id=u and status='paid'),0),
  'admin_rewards',v_rewards);
end $$;
revoke all on function public.sam24_set_plan_title(text),public.sam24_configure_referrals(boolean,numeric,text) from public,anon,authenticated;
grant execute on function public.sam24_set_plan_title(text),public.sam24_configure_referrals(boolean,numeric,text) to authenticated;
commit;
