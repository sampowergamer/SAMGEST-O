-- SAM GESTÃO 2.0 | MIGRAÇÃO ADITIVA
-- Execute UMA vez no SQL Editor do projeto já existente.
-- Não apaga tabelas nem registros da versão 1.0.

alter table public.profiles
  add column if not exists full_name text,
  add column if not exists avatar_url text,
  add column if not exists updated_at timestamptz not null default now();

-- Atualiza perfis existentes com os dados básicos já fornecidos pelo provedor de login.
update public.profiles p
set full_name = coalesce(p.full_name, u.raw_user_meta_data->>'full_name', u.raw_user_meta_data->>'name'),
    avatar_url = coalesce(p.avatar_url, u.raw_user_meta_data->>'avatar_url', u.raw_user_meta_data->>'picture'),
    updated_at = now()
from auth.users u
where u.id = p.id;

-- Atualiza o gatilho para preencher nome/foto em novos cadastros, inclusive Google.
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path=public
as $$
begin
  insert into public.profiles(id,email,role,full_name,avatar_url,updated_at)
  values(
    new.id,
    new.email,
    case when lower(coalesce(new.email,''))='ssamcat12@gmail.com' then 'admin' else 'user' end,
    coalesce(new.raw_user_meta_data->>'full_name',new.raw_user_meta_data->>'name'),
    coalesce(new.raw_user_meta_data->>'avatar_url',new.raw_user_meta_data->>'picture'),
    now()
  )
  on conflict(id) do update set
    email=excluded.email,
    full_name=coalesce(excluded.full_name,public.profiles.full_name),
    avatar_url=coalesce(excluded.avatar_url,public.profiles.avatar_url),
    updated_at=now();
  insert into public.user_rates(user_id) values(new.id) on conflict(user_id) do nothing;
  return new;
end;
$$;

-- Registro auditável da aceitação do termo. Um usuário só pode inserir/consultar seu próprio aceite.
create table if not exists public.consent_acceptances (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  consent_version text not null,
  accepted_at timestamptz not null default now(),
  terms_text text not null,
  created_at timestamptz not null default now(),
  unique(user_id, consent_version)
);

alter table public.consent_acceptances enable row level security;
drop policy if exists "consent own read" on public.consent_acceptances;
drop policy if exists "consent own insert" on public.consent_acceptances;
create policy "consent own read" on public.consent_acceptances
  for select to authenticated using (auth.uid() = user_id);
create policy "consent own insert" on public.consent_acceptances
  for insert to authenticated with check (auth.uid() = user_id);

create index if not exists consent_user_version_idx
  on public.consent_acceptances(user_id, consent_version);
