-- Run in Supabase SQL Editor.
create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text check (char_length(display_name) <= 40),
  device_name text check (char_length(device_name) <= 40),
  theme text not null default 'light' check (theme in ('light','dark')),
  plan text not null default 'free' check (plan in ('free','monthly','yearly')),
  plan_expires_at timestamptz,
  created_at timestamptz not null default now()
);
-- Metadata only. File content is never stored.
create table public.transfers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  direction text not null check (direction in ('sent','received')),
  device_name text not null check (char_length(device_name) <= 40),
  file_count int not null check (file_count > 0),
  total_bytes bigint not null check (total_bytes >= 0),
  status text not null check (status in ('completed','cancelled','failed')),
  created_at timestamptz not null default now()
);
create index on public.transfers (user_id, created_at desc);

alter table public.profiles enable row level security;
alter table public.transfers enable row level security;

create policy "own profile read" on public.profiles for select using (auth.uid() = id);
-- Users may edit name/device/theme but NOT plan (plan changes via service role / Razorpay webhook).
create policy "own profile update" on public.profiles for update using (auth.uid() = id) with check (auth.uid() = id);
revoke update on public.profiles from authenticated;
grant update (display_name, device_name, theme) on public.profiles to authenticated;

create policy "own transfers read" on public.transfers for select using (auth.uid() = user_id);
create policy "own transfers insert" on public.transfers for insert with check (auth.uid() = user_id);
create policy "own transfers delete" on public.transfers for delete using (auth.uid() = user_id);

-- Auto-create a profile for every new user (guests included).
create function public.handle_new_user() returns trigger language plpgsql security definer set search_path = public as $$
begin insert into public.profiles (id) values (new.id); return new; end $$;
create trigger on_auth_user_created after insert on auth.users for each row execute function public.handle_new_user();
