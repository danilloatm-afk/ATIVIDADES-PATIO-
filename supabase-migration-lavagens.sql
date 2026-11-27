-- Migração: lavador de veículos — fila (QR code do motorista), início e
-- término da lavagem, veículos preferenciais e fotos do estado do veículo.
-- Pode rodar mais de uma vez sem duplicar nada.

-- 1) Tabelas
create table if not exists op_lavagens (
  id bigint generated always as identity primary key,
  setor_id bigint not null references op_setores(id),
  item_token uuid not null default gen_random_uuid() unique, -- o motorista acompanha a própria vez com este código
  placa text not null,
  tipo_veiculo text not null,
  solicitante text not null,                                  -- motorista ou setor
  preferencial text not null default '' check (preferencial in ('', 'Ambulatório', 'Cantina')),
  status text not null default 'fila' check (status in ('fila', 'lavando', 'concluida', 'cancelada')),
  chegada_em timestamptz not null default now(),
  inicio_em timestamptz,
  fim_em timestamptz,
  lavador text not null default '',
  observacao text not null default '',
  fotos text[] not null default '{}'
);
create index if not exists op_lavagens_setor_data_idx on op_lavagens (setor_id, chegada_em desc);

-- Códigos dos links. Tabela separada porque op_setores tem leitura pública.
-- token_fila = QR code do motorista; token_lavador = tela do lavador.
create table if not exists op_lavagem_links (
  setor_id bigint primary key references op_setores(id) on delete cascade,
  token_fila uuid not null default gen_random_uuid() unique,
  token_lavador uuid not null default gen_random_uuid() unique
);
insert into op_lavagem_links (setor_id)
  select id from op_setores where nome ilike '%lavador%'
  on conflict (setor_id) do nothing;

-- 2) Acesso pelo painel (logado): admin vê tudo; líder só os seus setores.
alter table op_lavagens enable row level security;
alter table op_lavagem_links enable row level security;
drop policy if exists "leitura lavagens" on op_lavagens;
drop policy if exists "exclui lavagens" on op_lavagens;
drop policy if exists "leitura link lavagem" on op_lavagem_links;

create policy "leitura lavagens" on op_lavagens for select to authenticated
  using (op_is_admin() or setor_id = any(op_meus_setores()));
create policy "exclui lavagens" on op_lavagens for delete to authenticated
  using (op_is_admin() or setor_id = any(op_meus_setores()));
create policy "leitura link lavagem" on op_lavagem_links for select to authenticated
  using (op_is_admin() or setor_id = any(op_meus_setores()));

-- 3) Sem login: motorista e lavador só passam pelas funções abaixo.
-- A fila considera os veículos que chegaram nas últimas 48 horas;
-- preferenciais primeiro, depois por ordem de chegada.

-- Entrar na fila (QR do motorista, ou o lavador incluindo um veículo)
create or replace function op_fila_entrar(p_token uuid, p_placa text, p_tipo text, p_solicitante text, p_preferencial text)
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  v_setor bigint;
  v_placa text := upper(trim(regexp_replace(coalesce(p_placa, ''), '\s+', ' ', 'g')));
  v_item uuid;
begin
  select setor_id into v_setor from op_lavagem_links where token_fila = p_token or token_lavador = p_token;
  if v_setor is null then raise exception 'Link inválido.'; end if;
  -- Placa de carro é guardada sem traço nem espaço, para não duplicar.
  if v_placa ~ '^[A-Z]{3}[- ]?[0-9][A-Z0-9][0-9]{2}$' then
    v_placa := regexp_replace(v_placa, '[- ]', '', 'g');
  end if;
  if v_placa = '' or length(v_placa) > 30 then raise exception 'Informe a placa ou o prefixo do veículo.'; end if;
  if coalesce(trim(p_tipo), '') = '' then raise exception 'Informe o tipo de veículo.'; end if;
  if coalesce(trim(p_solicitante), '') = '' then raise exception 'Informe o motorista ou setor.'; end if;
  if coalesce(p_preferencial, '') not in ('', 'Ambulatório', 'Cantina') then raise exception 'Preferencial inválido.'; end if;
  if exists (
    select 1 from op_lavagens where setor_id = v_setor and placa = v_placa
      and status in ('fila', 'lavando') and chegada_em > now() - interval '48 hours'
  ) then
    raise exception 'O veículo % já está na fila ou em lavagem.', v_placa;
  end if;

  insert into op_lavagens (setor_id, placa, tipo_veiculo, solicitante, preferencial)
  values (v_setor, v_placa, left(trim(p_tipo), 40), left(trim(p_solicitante), 80), coalesce(p_preferencial, ''))
  returning item_token into v_item;

  return json_build_object('item', v_item, 'placa', v_placa);
end $$;

-- Situação da fila para o motorista (e a vez do próprio veículo)
create or replace function op_fila_estado(p_token uuid, p_item uuid)
returns json
language plpgsql security definer stable
set search_path = public
as $$
declare v_setor bigint;
begin
  select setor_id into v_setor from op_lavagem_links where token_fila = p_token;
  if v_setor is null then return null; end if;
  return json_build_object(
    'setor', (select nome from op_setores where id = v_setor),
    'fila', coalesce((
      select json_agg(json_build_object('posicao', f.posicao, 'placa', f.placa, 'preferencial', f.preferencial, 'chegada_em', f.chegada_em) order by f.posicao)
      from (
        select placa, preferencial, chegada_em,
          row_number() over (order by (preferencial <> '') desc, chegada_em, id) as posicao
        from op_lavagens
        where setor_id = v_setor and status = 'fila' and chegada_em > now() - interval '48 hours'
      ) f
    ), '[]'::json),
    'lavando', coalesce((
      select json_agg(json_build_object('placa', placa, 'inicio_em', inicio_em) order by inicio_em)
      from op_lavagens where setor_id = v_setor and status = 'lavando' and chegada_em > now() - interval '48 hours'
    ), '[]'::json),
    'meu', (
      select json_build_object('placa', placa, 'status', status, 'chegada_em', chegada_em, 'inicio_em', inicio_em, 'fim_em', fim_em)
      from op_lavagens where setor_id = v_setor and item_token = p_item
    )
  );
end $$;

-- O motorista desiste da própria vez
create or replace function op_fila_sair(p_token uuid, p_item uuid)
returns json
language plpgsql security definer
set search_path = public
as $$
declare v_setor bigint;
begin
  select setor_id into v_setor from op_lavagem_links where token_fila = p_token;
  if v_setor is null then raise exception 'Link inválido.'; end if;
  update op_lavagens set status = 'cancelada' where setor_id = v_setor and item_token = p_item and status = 'fila';
  if not found then raise exception 'Esse veículo não está mais aguardando na fila.'; end if;
  return json_build_object('ok', true);
end $$;

-- Tela do lavador: fila, em lavagem e concluídas recentes
create or replace function op_lavador_estado(p_token uuid)
returns json
language plpgsql security definer stable
set search_path = public
as $$
declare v_setor bigint;
begin
  select setor_id into v_setor from op_lavagem_links where token_lavador = p_token;
  if v_setor is null then return null; end if;
  return json_build_object(
    'setor', (select nome from op_setores where id = v_setor),
    'lavadores', coalesce((
      select json_agg(n order by n) from (
        select nome as n from op_funcionarios where setor_id = v_setor and ativo
        union
        select lavador from op_lavagens where setor_id = v_setor and lavador <> '' and chegada_em > now() - interval '90 days'
      ) a
    ), '[]'::json),
    'abertos', coalesce((
      select json_agg(to_json(a) order by (a.preferencial <> '') desc, a.chegada_em, a.id)
      from (
        select id, placa, tipo_veiculo, solicitante, preferencial, status, chegada_em, inicio_em, lavador, observacao, cardinality(fotos) as qtd_fotos
        from op_lavagens
        where setor_id = v_setor and status in ('fila', 'lavando') and chegada_em > now() - interval '48 hours'
      ) a
    ), '[]'::json),
    'concluidas', coalesce((
      select json_agg(to_json(c) order by c.fim_em desc)
      from (
        select placa, lavador, inicio_em, fim_em, cardinality(fotos) as qtd_fotos
        from op_lavagens where setor_id = v_setor and status = 'concluida' order by fim_em desc limit 8
      ) c
    ), '[]'::json)
  );
end $$;

-- Ações do lavador sobre um veículo
create or replace function op_lavador_acao(
  p_token uuid, p_id bigint, p_acao text, p_lavador text, p_observacao text, p_fotos text[], p_preferencial text
)
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  v_setor bigint;
  v op_lavagens;
begin
  select setor_id into v_setor from op_lavagem_links where token_lavador = p_token;
  if v_setor is null then raise exception 'Link inválido.'; end if;
  select * into v from op_lavagens where id = p_id and setor_id = v_setor for update;
  if not found then raise exception 'Veículo não encontrado.'; end if;
  if v.status not in ('fila', 'lavando') then raise exception 'Esse veículo já foi concluído ou removido.'; end if;

  if p_acao = 'iniciar' then
    if v.status <> 'fila' then raise exception 'A lavagem desse veículo já foi iniciada.'; end if;
    if coalesce(trim(p_lavador), '') = '' then raise exception 'Informe quem vai lavar.'; end if;
    update op_lavagens set status = 'lavando', inicio_em = now(), lavador = left(trim(p_lavador), 80) where id = v.id;
  elsif p_acao = 'concluir' then
    if v.status <> 'lavando' then raise exception 'Inicie a lavagem antes de concluir.'; end if;
    update op_lavagens set status = 'concluida', fim_em = now(),
      observacao = left(trim(coalesce(p_observacao, observacao)), 500) where id = v.id;
  elsif p_acao = 'voltar' then
    update op_lavagens set status = 'fila', inicio_em = null, lavador = '' where id = v.id;
  elsif p_acao = 'cancelar' then
    update op_lavagens set status = 'cancelada' where id = v.id;
  elsif p_acao = 'prioridade' then
    if coalesce(p_preferencial, '') not in ('', 'Ambulatório', 'Cantina') then raise exception 'Preferencial inválido.'; end if;
    update op_lavagens set preferencial = coalesce(p_preferencial, '') where id = v.id;
  elsif p_acao = 'fotos' then
    if cardinality(v.fotos) + cardinality(coalesce(p_fotos, '{}')) > 4 or exists (
      select 1 from unnest(coalesce(p_fotos, '{}')) f where f is null or f !~ '^lavagens/[0-9a-f-]{36}\.jpg$'
    ) then
      raise exception 'Máximo de 4 fotos por veículo.';
    end if;
    update op_lavagens set fotos = fotos || coalesce(p_fotos, '{}'),
      observacao = left(trim(coalesce(p_observacao, observacao)), 500) where id = v.id;
  else
    raise exception 'Ação inválida.';
  end if;
  return json_build_object('ok', true);
end $$;

revoke all on function op_fila_entrar(uuid, text, text, text, text) from public;
revoke all on function op_fila_estado(uuid, uuid) from public;
revoke all on function op_fila_sair(uuid, uuid) from public;
revoke all on function op_lavador_estado(uuid) from public;
revoke all on function op_lavador_acao(uuid, bigint, text, text, text, text[], text) from public;
grant execute on function op_fila_entrar(uuid, text, text, text, text) to anon, authenticated;
grant execute on function op_fila_estado(uuid, uuid) to anon, authenticated;
grant execute on function op_fila_sair(uuid, uuid) to anon, authenticated;
grant execute on function op_lavador_estado(uuid) to anon, authenticated;
grant execute on function op_lavador_acao(uuid, bigint, text, text, text, text[], text) to anon, authenticated;

-- 4) Pasta das fotos: só imagem JPEG de até 1 MB (o app já reduz antes de enviar).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('op_fotos', 'op_fotos', true, 1048576, array['image/jpeg'])
on conflict (id) do update set public = true, file_size_limit = 1048576, allowed_mime_types = array['image/jpeg'];

drop policy if exists "op_fotos envio" on storage.objects;
drop policy if exists "op_fotos leitura logado" on storage.objects;
drop policy if exists "op_fotos apagar logado" on storage.objects;
create policy "op_fotos envio" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'op_fotos' and name ~ '^lavagens/[0-9a-f-]{36}\.jpg$');
create policy "op_fotos leitura logado" on storage.objects for select to authenticated
  using (bucket_id = 'op_fotos');
create policy "op_fotos apagar logado" on storage.objects for delete to authenticated
  using (bucket_id = 'op_fotos');

-- 5) Conferência: deve aparecer o setor do lavador com os dois códigos
select s.nome as setor, l.token_fila, l.token_lavador
from op_lavagem_links l join op_setores s on s.id = l.setor_id;
