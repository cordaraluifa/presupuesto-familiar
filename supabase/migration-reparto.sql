-- =====================================================================
-- Reparto entre los dos: quién paga cada partida y cómo repartís.
-- Cómo usarlo: Supabase → SQL Editor → New query → pega TODO → Run.
-- Se puede ejecutar más de una vez sin problema.
-- =====================================================================

-- Quién paga cada partida (null = los dos, se reparte según el modo elegido)
alter table public.categories add column if not exists payer uuid references auth.users(id) on delete set null;
-- Si la partida entra en el reparto
alter table public.categories add column if not exists in_split boolean not null default true;

-- Cómo repartís (compartido entre los dos teléfonos)
alter table public.households add column if not exists split_mode text not null default 'igual'
  check (split_mode in ('igual', 'ingresos', 'manual'));
alter table public.households add column if not exists split_pct numeric not null default 50;
alter table public.households add column if not exists split_groups text[] not null default '{fijos,deudas}';

-- Para que la app recargue al instante cuando el otro cambie algo del hogar
do $$
begin
  begin alter publication supabase_realtime add table public.households; exception when others then null; end;
end $$;

notify pgrst, 'reload schema';
