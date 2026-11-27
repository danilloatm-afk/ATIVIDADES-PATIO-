-- Migração: aviso ao motorista quando a lavagem termina (WhatsApp).
-- Rodar DEPOIS de supabase-migration-lavagens.sql. Pode rodar mais de uma vez.

alter table op_lavagens add column if not exists telefone text not null default '';
alter table op_lavagens add column if not exists avisado_em timestamptz;

-- Entrada na fila passa a aceitar o WhatsApp do motorista (opcional)
drop function if exists op_fila_entrar(uuid, text, text, text, text);

create or replace function op_fila_entrar(
  p_token uuid, p_placa text, p_tipo text, p_solicitante text, p_preferencial text, p_telefone text default ''
)
returns json
language plpgsql security definer
set search_path = public
as $$
declare
  v_setor bigint;
  v_placa text := upper(trim(regexp_replace(coalesce(p_placa, ''), '\s+', ' ', 'g')));
  v_tel text := regexp_replace(coalesce(p_telefone, ''), '[^0-9]', '', 'g');
  v_item uuid;
begin
  select setor_id into v_setor from op_lavagem_links where token_fila = p_token or token_lavador = p_token;
  if v_setor is null then raise exception 'Link inválido.'; end if;
  if v_placa ~ '^[A-Z]{3}[- ]?[0-9][A-Z0-9][0-9]{2}$' then
    v_placa := regexp_replace(v_placa, '[- ]', '', 'g');
  end if;
  if v_placa = '' or length(v_placa) > 30 then raise exception 'Informe a placa ou o prefixo do veículo.'; end if;
  if coalesce(trim(p_tipo), '') = '' then raise exception 'Informe o tipo de veículo.'; end if;
  if coalesce(trim(p_solicitante), '') = '' then raise exception 'Informe o motorista ou setor.'; end if;
  if coalesce(p_preferencial, '') not in ('', 'Ambulatório', 'Cantina') then raise exception 'Preferencial inválido.'; end if;
  -- Celular brasileiro: DDD + número; guarda com o código do país (55).
  if v_tel <> '' then
    if length(v_tel) in (10, 11) then v_tel := '55' || v_tel; end if;
    if v_tel !~ '^55[0-9]{10,11}$' then raise exception 'WhatsApp inválido: informe o DDD e o número.'; end if;
  end if;
  if exists (
    select 1 from op_lavagens where setor_id = v_setor and placa = v_placa
      and status in ('fila', 'lavando') and chegada_em > now() - interval '48 hours'
  ) then
    raise exception 'O veículo % já está na fila ou em lavagem.', v_placa;
  end if;

  insert into op_lavagens (setor_id, placa, tipo_veiculo, solicitante, preferencial, telefone)
  values (v_setor, v_placa, left(trim(p_tipo), 40), left(trim(p_solicitante), 80), coalesce(p_preferencial, ''), v_tel)
  returning item_token into v_item;

  return json_build_object('item', v_item, 'placa', v_placa);
end $$;

-- A tela do lavador passa a receber o telefone para o botão de aviso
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
        select id, placa, lavador, inicio_em, fim_em, cardinality(fotos) as qtd_fotos, telefone, avisado_em
        from op_lavagens where setor_id = v_setor and status = 'concluida' order by fim_em desc limit 15
      ) c
    ), '[]'::json)
  );
end $$;

-- Nova ação "avisado": registra que o motorista foi avisado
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

  if p_acao = 'avisado' then
    if v.status <> 'concluida' then raise exception 'A lavagem ainda não foi concluída.'; end if;
    update op_lavagens set avisado_em = now() where id = v.id;
    return json_build_object('ok', true);
  end if;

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

revoke all on function op_fila_entrar(uuid, text, text, text, text, text) from public;
grant execute on function op_fila_entrar(uuid, text, text, text, text, text) to anon, authenticated;

-- Conferência: deve aparecer "ok"
select 'ok' as aviso_instalado;
