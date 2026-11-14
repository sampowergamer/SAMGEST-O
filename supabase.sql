-- SAM GESTÃO | SQL inicial para Supabase
-- Execute tudo no SQL Editor do projeto Supabase.
create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text,
  role text not null default 'user' check (role in ('admin','user')),
  created_at timestamptz not null default now()
);
create table if not exists public.user_rates (
  user_id uuid primary key references auth.users(id) on delete cascade,
  regular_rate numeric(10,2) not null default 4,
  extra_rate numeric(10,2) not null default 4,
  frozen_rate numeric(10,2) not null default 4,
  updated_at timestamptz not null default now()
);
create table if not exists public.daily_closings (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  work_date date not null,
  regular_qty integer not null default 0 check (regular_qty >= 0),
  extra_received integer not null default 0 check (extra_received >= 0),
  extra_delivered integer not null default 0 check (extra_delivered >= 0),
  frozen_delivered integer not null default 0 check (frozen_delivered >= 0),
  regular_rate numeric(10,2) not null default 4,
  extra_rate numeric(10,2) not null default 4,
  frozen_rate numeric(10,2) not null default 4,
  notes text,
  created_at timestamptz not null default now()
);
create table if not exists public.frozen_returns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  origin_date date not null,
  quantity integer not null check (quantity > 0),
  remaining_quantity integer not null check (remaining_quantity >= 0),
  note text,
  created_at timestamptz not null default now()
);
create table if not exists public.financial_adjustments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  entry_date date not null,
  kind text not null,
  description text not null,
  amount numeric(10,2) not null check (amount > 0),
  created_at timestamptz not null default now()
);
create table if not exists public.received_payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  payment_date date not null,
  amount numeric(10,2) not null check (amount > 0),
  description text,
  created_at timestamptz not null default now()
);

-- Cria perfil e preços padrão para cada novo cadastro.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path=public
as $$
begin
  insert into public.profiles(id,email,role)
  values(new.id,new.email,
    case when lower(new.email)='ssamcat12@gmail.com' then 'admin' else 'user' end)
  on conflict(id) do update set email=excluded.email;
  insert into public.user_rates(user_id) values(new.id) on conflict(user_id) do nothing;
  return new;
end;
$$;
drop trigger if exists on_auth_user_created_sam on auth.users;
create trigger on_auth_user_created_sam after insert on auth.users
for each row execute procedure public.handle_new_user();

-- Promove também o usuário administrador caso já exista antes da execução deste SQL.
update public.profiles set role='admin' where lower(email)='ssamcat12@gmail.com';

alter table public.profiles enable row level security;
alter table public.user_rates enable row level security;
alter table public.daily_closings enable row level security;
alter table public.frozen_returns enable row level security;
alter table public.financial_adjustments enable row level security;
alter table public.received_payments enable row level security;

-- Cada conta só enxerga e altera seus próprios dados. Admin não recebe acesso aos dados
-- privados de todos automaticamente nesta versão inicial.
create policy "profile own read" on public.profiles for select using (auth.uid()=id);
create policy "rates own all" on public.user_rates for all using (auth.uid()=user_id) with check (auth.uid()=user_id);
create policy "closings own all" on public.daily_closings for all using (auth.uid()=user_id) with check (auth.uid()=user_id);
create policy "frozen own all" on public.frozen_returns for all using (auth.uid()=user_id) with check (auth.uid()=user_id);
create policy "adjustments own all" on public.financial_adjustments for all using (auth.uid()=user_id) with check (auth.uid()=user_id);
create policy "payments own all" on public.received_payments for all using (auth.uid()=user_id) with check (auth.uid()=user_id);

create index if not exists daily_closings_user_date_idx on public.daily_closings(user_id,work_date);
create index if not exists adjustments_user_date_idx on public.financial_adjustments(user_id,entry_date);
create index if not exists payments_user_date_idx on public.received_payments(user_id,payment_date);
create index if not exists frozen_user_origin_idx on public.frozen_returns(user_id,origin_date);