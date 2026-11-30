-- Migração: aba "Feedback" (conversas de feedback com gravação e registro).
-- Mesmo acesso dos alinhamentos: líder só vê o(s) setor(es) dele, admin vê
-- tudo, exclusão só admin. O áudio fica em bucket PRIVADO, numa pasta por
-- setor. Pode rodar mais de uma vez.

create table if not exists op_feedbacks (
  id bigint generated always as identity primary key,
  setor_id bigint not null references op_setores(id),
  funcionario_id bigint references op_funcionarios(id),
  assunto text not null,
  observacao text not null default '',
  data date not null default current_date,
  audio_path text,
  criado_em timestamptz not null default now()
);

alter table op_feedbacks enable row level security;

drop policy if exists "leitura feedbacks" on op_feedbacks;
drop policy if exists "cria feedbacks" on op_feedbacks;
drop policy if exists "atualiza feedbacks" on op_feedbacks;
drop policy if exists "admin exclui feedbacks" on op_feedbacks;

create policy "leitura feedbacks" on op_feedbacks for select to authenticated
  using (op_is_admin() or setor_id = any(op_meus_setores()));
create policy "cria feedbacks" on op_feedbacks for insert to authenticated
  with check (op_is_admin() or setor_id = any(op_meus_setores()));
create policy "atualiza feedbacks" on op_feedbacks for update to authenticated
  using (op_is_admin() or setor_id = any(op_meus_setores()))
  with check (op_is_admin() or setor_id = any(op_meus_setores()));
create policy "admin exclui feedbacks" on op_feedbacks for delete to authenticated
  using (op_is_admin());

-- Áudios: bucket privado, caminho "<id do setor>/<arquivo>"
insert into storage.buckets (id, name, public)
values ('op_feedback_audios', 'op_feedback_audios', false)
on conflict (id) do update set public = false;

drop policy if exists "op_feedback_audios leitura" on storage.objects;
drop policy if exists "op_feedback_audios envio" on storage.objects;
drop policy if exists "op_feedback_audios apagar" on storage.objects;

create policy "op_feedback_audios leitura" on storage.objects for select to authenticated
  using (bucket_id = 'op_feedback_audios'
    and (op_is_admin() or split_part(name, '/', 1) = any(op_meus_setores()::text[])));
create policy "op_feedback_audios envio" on storage.objects for insert to authenticated
  with check (bucket_id = 'op_feedback_audios'
    and (op_is_admin() or split_part(name, '/', 1) = any(op_meus_setores()::text[])));
create policy "op_feedback_audios apagar" on storage.objects for delete to authenticated
  using (bucket_id = 'op_feedback_audios' and op_is_admin());

-- Conferência: deve aparecer "ok"
select 'ok' as feedback_instalado;
