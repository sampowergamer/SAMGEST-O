-- SAM GESTÃO 2.1 | MIGRAÇÃO ADITIVA E SEGURA
-- Executar UMA vez no SQL Editor do MESMO projeto Supabase usado pela versão 2.0.
-- Não apaga nem recria tabelas existentes. Não altera profiles, user_rates ou credenciais.
-- Backup do banco antes da execução é obrigatório.

begin;

create table if not exists public.sam21_delivery_lots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  category text not null check (category in ('regular','frozen')),
  source_date date not null,
  received_date date not null default current_date,
  original_quantity integer not null check (original_quantity > 0),
  pending_quantity integer not null check (pending_quantity >= 0 and pending_quantity <= original_quantity),
  unit_rate_snapshot numeric(12,2) not null check (unit_rate_snapshot >= 0),
  notes text,
  status text not null default 'pending' check (status in ('pending','completed')),
  idempotency_key uuid,
  legacy_source_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sam21_lot_status_consistency check (
    (pending_quantity = 0 and status = 'completed') or
    (pending_quantity > 0 and status = 'pending')
  )
);

create unique index if not exists sam21_lots_user_idempotency_uq
  on public.sam21_delivery_lots(user_id, idempotency_key) where idempotency_key is not null;
create unique index if not exists sam21_lots_legacy_source_uq
  on public.sam21_delivery_lots(legacy_source_id) where legacy_source_id is not null;
create index if not exists sam21_lots_user_pending_idx
  on public.sam21_delivery_lots(user_id, status, source_date);

create table if not exists public.sam21_delivery_attempts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  lot_id uuid not null references public.sam21_delivery_lots(id) on delete restrict,
  attempt_date date not null,
  attempt_no integer not null check (attempt_no > 0),
  delivered_quantity integer not null check (delivered_quantity >= 0),
  returned_quantity integer not null check (returned_quantity >= 0),
  closed_quantity integer not null check (closed_quantity >= 0),
  unit_rate_snapshot numeric(12,2) not null check (unit_rate_snapshot >= 0),
  generated_amount numeric(12,2) not null check (generated_amount >= 0),
  notes text,
  idempotency_key uuid,
  created_at timestamptz not null default now(),
  constraint sam21_attempt_result_positive check (delivered_quantity + returned_quantity + closed_quantity > 0),
  constraint sam21_attempt_number_uq unique(lot_id, attempt_no)
);
create unique index if not exists sam21_attempts_user_idempotency_uq
  on public.sam21_delivery_attempts(user_id, idempotency_key) where idempotency_key is not null;
create index if not exists sam21_attempts_user_date_idx
  on public.sam21_delivery_attempts(user_id, attempt_date desc);
create index if not exists sam21_attempts_lot_idx
  on public.sam21_delivery_attempts(lot_id, attempt_no);

alter table public.sam21_delivery_lots enable row level security;
alter table public.sam21_delivery_attempts enable row level security;

drop policy if exists "sam21 lots own select" on public.sam21_delivery_lots;
create policy "sam21 lots own select" on public.sam21_delivery_lots
  for select to authenticated using (auth.uid() = user_id);
drop policy if exists "sam21 attempts own select" on public.sam21_delivery_attempts;
create policy "sam21 attempts own select" on public.sam21_delivery_attempts
  for select to authenticated using (auth.uid() = user_id);

-- As gravações passam exclusivamente pelas funções transacionais abaixo.
revoke all on public.sam21_delivery_lots from anon, authenticated;
revoke all on public.sam21_delivery_attempts from anon, authenticated;
grant select on public.sam21_delivery_lots to authenticated;
grant select on public.sam21_delivery_attempts to authenticated;

create or replace function public.sam21_register_regular(
  p_source_date date,
  p_received_quantity integer,
  p_delivered_quantity integer,
  p_unit_rate numeric,
  p_notes text default null,
  p_idempotency_key uuid default gen_random_uuid()
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_lot public.sam21_delivery_lots%rowtype;
  v_returned integer;
begin
  if v_uid is null then raise exception 'Autenticação necessária.'; end if;
  if p_source_date is null or p_received_quantity is null or p_received_quantity <= 0 then
    raise exception 'Informe data e quantidade recebida válida.';
  end if;
  if p_delivered_quantity is null or p_delivered_quantity < 0 or p_delivered_quantity > p_received_quantity then
    raise exception 'A quantidade entregue deve estar entre zero e a quantidade recebida.';
  end if;
  if p_unit_rate is null or p_unit_rate < 0 then raise exception 'Tarifa inválida.'; end if;

  select * into v_lot from public.sam21_delivery_lots
   where user_id = v_uid and idempotency_key = p_idempotency_key;
  if found then
    return jsonb_build_object('lot_id',v_lot.id,'duplicate',true,'pending_quantity',v_lot.pending_quantity);
  end if;

  v_returned := p_received_quantity - p_delivered_quantity;
  insert into public.sam21_delivery_lots(
    user_id,category,source_date,received_date,original_quantity,pending_quantity,
    unit_rate_snapshot,notes,status,idempotency_key
  ) values (
    v_uid,'regular',p_source_date,p_source_date,p_received_quantity,v_returned,
    p_unit_rate,nullif(trim(p_notes),''),case when v_returned=0 then 'completed' else 'pending' end,p_idempotency_key
  ) returning * into v_lot;

  insert into public.sam21_delivery_attempts(
    user_id,lot_id,attempt_date,attempt_no,delivered_quantity,returned_quantity,
    closed_quantity,unit_rate_snapshot,generated_amount,notes
  ) values (
    v_uid,v_lot.id,p_source_date,1,p_delivered_quantity,v_returned,0,
    p_unit_rate,round(p_delivered_quantity*p_unit_rate,2),nullif(trim(p_notes),'')
  );
  return jsonb_build_object('lot_id',v_lot.id,'duplicate',false,'pending_quantity',v_returned,
    'delivered_quantity',p_delivered_quantity,'generated_amount',round(p_delivered_quantity*p_unit_rate,2));
end;
$$;

create or replace function public.sam21_add_frozen_lot(
  p_source_date date,
  p_received_date date,
  p_quantity integer,
  p_unit_rate numeric,
  p_notes text default null,
  p_idempotency_key uuid default gen_random_uuid()
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_lot public.sam21_delivery_lots%rowtype;
begin
  if v_uid is null then raise exception 'Autenticação necessária.'; end if;
  if p_source_date is null or p_received_date is null or p_quantity is null or p_quantity <= 0 then
    raise exception 'Informe origem, data de recebimento e quantidade válida.';
  end if;
  if p_unit_rate is null or p_unit_rate < 0 then raise exception 'Tarifa inválida.'; end if;
  select * into v_lot from public.sam21_delivery_lots
   where user_id=v_uid and idempotency_key=p_idempotency_key;
  if found then return jsonb_build_object('lot_id',v_lot.id,'duplicate',true,'pending_quantity',v_lot.pending_quantity); end if;
  insert into public.sam21_delivery_lots(
    user_id,category,source_date,received_date,original_quantity,pending_quantity,
    unit_rate_snapshot,notes,status,idempotency_key
  ) values (v_uid,'frozen',p_source_date,p_received_date,p_quantity,p_quantity,
    p_unit_rate,nullif(trim(p_notes),''),'pending',p_idempotency_key)
  returning * into v_lot;
  return jsonb_build_object('lot_id',v_lot.id,'duplicate',false,'pending_quantity',v_lot.pending_quantity);
end;
$$;

create or replace function public.sam21_process_lot_attempt(
  p_lot_id uuid,
  p_attempt_date date,
  p_delivered_quantity integer,
  p_returned_quantity integer,
  p_closed_quantity integer,
  p_notes text default null,
  p_idempotency_key uuid default gen_random_uuid()
) returns jsonb
language plpgsql security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_lot public.sam21_delivery_lots%rowtype;
  v_total integer;
  v_attempt_no integer;
  v_amount numeric(12,2);
  v_attempt_id uuid;
  v_existing public.sam21_delivery_attempts%rowtype;
  v_remaining integer;
begin
  if v_uid is null then raise exception 'Autenticação necessária.'; end if;
  if p_attempt_date is null then raise exception 'Informe a data da tentativa.'; end if;
  select * into v_existing from public.sam21_delivery_attempts
    where user_id=v_uid and idempotency_key=p_idempotency_key;
  if found then return jsonb_build_object('attempt_id',v_existing.id,'attempt_no',v_existing.attempt_no,
    'pending_quantity',(select pending_quantity from public.sam21_delivery_lots where id=v_existing.lot_id),
    'generated_amount',v_existing.generated_amount,'duplicate',true); end if;
  if coalesce(p_delivered_quantity,-1)<0 or coalesce(p_returned_quantity,-1)<0 or coalesce(p_closed_quantity,-1)<0 then
    raise exception 'As quantidades não podem ser negativas.';
  end if;
  select * into v_lot from public.sam21_delivery_lots
   where id=p_lot_id and user_id=v_uid for update;
  if not found then raise exception 'Lote não encontrado ou sem permissão.'; end if;
  if v_lot.status <> 'pending' or v_lot.pending_quantity <= 0 then raise exception 'Este lote não possui quantidade pendente.'; end if;
  v_total := p_delivered_quantity + p_returned_quantity + p_closed_quantity;
  if v_total <> v_lot.pending_quantity then
    raise exception 'A soma das quantidades (%) deve ser exatamente igual aos pacotes pendentes (%).',v_total,v_lot.pending_quantity;
  end if;
  select coalesce(max(attempt_no),0)+1 into v_attempt_no
    from public.sam21_delivery_attempts where lot_id=v_lot.id;
  v_amount := round(p_delivered_quantity*v_lot.unit_rate_snapshot,2);
  insert into public.sam21_delivery_attempts(
    user_id,lot_id,attempt_date,attempt_no,delivered_quantity,returned_quantity,
    closed_quantity,unit_rate_snapshot,generated_amount,notes,idempotency_key
  ) values (v_uid,v_lot.id,p_attempt_date,v_attempt_no,p_delivered_quantity,p_returned_quantity,
    p_closed_quantity,v_lot.unit_rate_snapshot,v_amount,nullif(trim(p_notes),''),p_idempotency_key)
  returning id into v_attempt_id;
  v_remaining := p_returned_quantity;
  update public.sam21_delivery_lots set pending_quantity=v_remaining,
    status=case when v_remaining=0 then 'completed' else 'pending' end,
    updated_at=now() where id=v_lot.id;
  return jsonb_build_object('attempt_id',v_attempt_id,'attempt_no',v_attempt_no,
    'pending_quantity',v_remaining,'generated_amount',v_amount);
end;
$$;

revoke all on function public.sam21_register_regular(date,integer,integer,numeric,text,uuid) from public;
revoke all on function public.sam21_add_frozen_lot(date,date,integer,numeric,text,uuid) from public;
revoke all on function public.sam21_process_lot_attempt(uuid,date,integer,integer,integer,text,uuid) from public;
grant execute on function public.sam21_register_regular(date,integer,integer,numeric,text,uuid) to authenticated;
grant execute on function public.sam21_add_frozen_lot(date,date,integer,numeric,text,uuid) to authenticated;
grant execute on function public.sam21_process_lot_attempt(uuid,date,integer,integer,integer,text,uuid) to authenticated;

-- Importação não destrutiva dos congelados antigos, se a tabela legada tiver as colunas esperadas.
-- Não cria pagamentos históricos nem inventa tentativas que não existiam no sistema anterior.
do $$
begin
  if to_regclass('public.frozen_returns') is not null
     and exists (select 1 from information_schema.columns where table_schema='public' and table_name='frozen_returns' and column_name='user_id')
     and exists (select 1 from information_schema.columns where table_schema='public' and table_name='frozen_returns' and column_name='origin_date')
     and exists (select 1 from information_schema.columns where table_schema='public' and table_name='frozen_returns' and column_name='quantity')
     and exists (select 1 from information_schema.columns where table_schema='public' and table_name='frozen_returns' and column_name='remaining_quantity')
     and exists (select 1 from information_schema.columns where table_schema='public' and table_name='frozen_returns' and column_name='id') then
    if exists (select 1 from information_schema.columns where table_schema='public' and table_name='frozen_returns' and column_name='note')
       and to_regclass('public.user_rates') is not null then
      execute $m$
        insert into public.sam21_delivery_lots(
          user_id,category,source_date,received_date,original_quantity,pending_quantity,
          unit_rate_snapshot,notes,status,legacy_source_id
        )
        select f.user_id,'frozen',f.origin_date,current_date,greatest(f.quantity,1),
          greatest(least(f.remaining_quantity,greatest(f.quantity,1)),0),
          coalesce(r.frozen_rate,4),f.note,
          case when coalesce(f.remaining_quantity,0)>0 then 'pending' else 'completed' end,
          f.id
        from public.frozen_returns f
        left join public.user_rates r on r.user_id=f.user_id
        where f.quantity>0
        on conflict (legacy_source_id) where legacy_source_id is not null do nothing
      $m$;
    end if;
  end if;
end $$;

commit;

-- Verificação após execução:
-- select category,status,count(*) from public.sam21_delivery_lots group by category,status;
-- select * from public.sam21_delivery_attempts order by created_at desc limit 20;
