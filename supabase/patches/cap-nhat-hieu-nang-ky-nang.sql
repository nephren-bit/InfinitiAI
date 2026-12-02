-- Bản vá P1 cho project Supabase đã cài trước đó. Chạy sau cap-nhat-bao-mat-dong-thoi.sql.
-- Có thể chạy lại nhiều lần.

begin;

-- P1 Scalability & Features: phân trang server-side, RPC tổng hợp dashboard,
-- gộp kỹ năng trùng và quy trình 2 bước đề xuất/duyệt tiêu hủy hồ sơ quá hạn.

-- ---------- RPC phân trang hồ sơ (kế thừa RLS qua security invoker) ----------

create or replace function public.records_page(
  p_status text default null,
  p_dept text default null,
  p_type text default null,
  p_search text default null,
  p_limit int default 50,
  p_offset int default 0
) returns jsonb
language sql stable security invoker set search_path = public as $$
  with filtered as (
    select r.id, r.data
    from public.records r
    where (p_status is null or p_status = '' or r.status = p_status)
      and (p_dept is null or p_dept = '' or r.dept = p_dept)
      and (p_type is null or p_type = '' or r.data->'fields'->>'type' = p_type)
      and (
        p_search is null or trim(p_search) = ''
        or coalesce(r.data->'fields'->>'name', '') ilike '%' || trim(p_search) || '%'
        or coalesce(r.code, '') ilike '%' || trim(p_search) || '%'
        or coalesce(r.data->'fields'->>'no', '') ilike '%' || trim(p_search) || '%'
      )
  )
  select jsonb_build_object(
    'total', (select count(*) from filtered),
    'rows', coalesce((
      select jsonb_agg(jsonb_build_object('id', f.id, 'data', f.data) order by f.id desc)
      from (select id, data from filtered order by id desc limit greatest(1, least(p_limit, 200)) offset greatest(0, p_offset)) f
    ), '[]'::jsonb)
  );
$$;
revoke all on function public.records_page(text, text, text, text, int, int) from public, anon;
grant execute on function public.records_page(text, text, text, text, int, int) to authenticated;

-- ---------- RPC thống kê tổng quan (kế thừa RLS qua security invoker) ----------

create or replace function public.dashboard_summary() returns jsonb
language sql stable security invoker set search_path = public as $$
  select jsonb_build_object(
    'by_status', coalesce((
      select jsonb_object_agg(status, cnt)
      from (select status, count(*) as cnt from public.records group by status) s
    ), '{}'::jsonb),
    'month_stored', (
      select count(*) from public.records
      where status = 'stored' and left(coalesce(data->>'storedAt', ''), 7) = to_char(now(), 'YYYY-MM')
    ),
    'pending_accounts', (
      select count(*) from public.accounts where pending is not null
    )
  );
$$;
revoke all on function public.dashboard_summary() from public, anon;
grant execute on function public.dashboard_summary() to authenticated;

-- ---------- Gộp kỹ năng trùng (chỉ HR) ----------

create or replace function public.merge_skills(p_source text, p_target text) returns int
language plpgsql volatile security definer set search_path = public as $$
declare
  src_row public.skills;
  tgt_row public.skills;
  merged_syn text[];
  updated_count int := 0;
  rec record;
  new_skills jsonb;
begin
  if public.my_role() is distinct from 'hr' then
    raise exception 'Chỉ HR được gộp kỹ năng';
  end if;
  if p_source is null or p_target is null or p_source = p_target then
    raise exception 'Kỹ năng nguồn và đích không hợp lệ';
  end if;

  select * into src_row from public.skills where name = p_source;
  select * into tgt_row from public.skills where name = p_target;
  if src_row.name is null or tgt_row.name is null then
    raise exception 'Không tìm thấy kỹ năng nguồn hoặc đích';
  end if;

  select coalesce(array_agg(distinct x order by x), '{}') into merged_syn
  from unnest(coalesce(tgt_row.synonyms, '{}') || coalesce(src_row.synonyms, '{}') || array[p_source]) as x
  where x <> p_target and trim(x) <> '';

  update public.skills set synonyms = merged_syn where name = p_target;

  for rec in
    select id, data from public.records
    where coalesce(data->'skills', '[]'::jsonb) ? p_source
  loop
    select coalesce(jsonb_agg(distinct v order by v), '[]'::jsonb) into new_skills
    from (
      select case when elem = p_source then p_target else elem end as v
      from jsonb_array_elements_text(rec.data->'skills') as elem
    ) s;

    update public.records
    set data = jsonb_set(
      jsonb_set(rec.data, '{skills}', new_skills),
      '{_rev}',
      to_jsonb(coalesce((rec.data->>'_rev')::int, 0) + 1)
    ),
    updated_at = now()
    where id = rec.id;
    updated_count := updated_count + 1;
  end loop;

  delete from public.skills where name = p_source;
  insert into public.audit (who, text)
    values ('', '[DB] Gộp kỹ năng "' || p_source || '" vào "' || p_target || '" (' || updated_count || ' hồ sơ)');

  return updated_count;
end $$;
revoke all on function public.merge_skills(text, text) from public, anon;
grant execute on function public.merge_skills(text, text) to authenticated;

-- ---------- Quy trình 2 bước đề xuất/duyệt tiêu hủy hồ sơ quá hạn ----------

create or replace function public.request_disposal(p_id text, p_reason text) returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  rec public.records;
  acc public.accounts := public.my_account();
begin
  if public.my_role() is distinct from 'hr' then
    raise exception 'Chỉ HR được đề xuất tiêu hủy hồ sơ';
  end if;
  if coalesce(trim(p_reason), '') = '' then
    raise exception 'Cần ghi lý do đề xuất tiêu hủy';
  end if;
  select * into rec from public.records where id = p_id for update;
  if rec.id is null or rec.status <> 'stored' then
    raise exception 'Chỉ đề xuất tiêu hủy với hồ sơ đã lưu kho';
  end if;

  update public.records
  set data = jsonb_set(
    jsonb_set(
      rec.data,
      '{disposal}',
      jsonb_build_object(
        'status', 'pending',
        'reason', trim(p_reason),
        'by', coalesce(acc.email, ''),
        'at', now()
      )
    ),
    '{_rev}',
    to_jsonb(coalesce((rec.data->>'_rev')::int, 0) + 1)
  ),
  updated_at = now()
  where id = p_id;

  insert into public.audit (who, text) values ('', '[DB] Đề xuất tiêu hủy hồ sơ ' || p_id);
end $$;
revoke all on function public.request_disposal(text, text) from public, anon;
grant execute on function public.request_disposal(text, text) to authenticated;

create or replace function public.decide_disposal(p_id text, p_approve boolean, p_note text default '') returns void
language plpgsql volatile security definer set search_path = public as $$
declare
  rec public.records;
  acc public.accounts := public.my_account();
  disp jsonb;
begin
  if public.my_role() is distinct from 'gd' then
    raise exception 'Chỉ Giám đốc được duyệt tiêu hủy hồ sơ';
  end if;
  select * into rec from public.records where id = p_id for update;
  if rec.id is null or coalesce(rec.data->'disposal'->>'status', '') <> 'pending' then
    raise exception 'Hồ sơ không có đề xuất tiêu hủy đang chờ';
  end if;
  if not p_approve and coalesce(trim(p_note), '') = '' then
    raise exception 'Cần ghi lý do khi từ chối tiêu hủy';
  end if;

  disp := (rec.data->'disposal') || jsonb_build_object(
    'status', case when p_approve then 'approved' else 'rejected' end,
    'decided_by', coalesce(acc.email, ''),
    'decided_at', now(),
    'note', coalesce(trim(p_note), '')
  );

  update public.records
  set data = jsonb_set(
    jsonb_set(rec.data, '{disposal}', disp),
    '{_rev}',
    to_jsonb(coalesce((rec.data->>'_rev')::int, 0) + 1)
  ),
  updated_at = now()
  where id = p_id;

  insert into public.audit (who, text)
    values ('', '[DB] ' || case when p_approve then 'Duyệt' else 'Từ chối' end || ' tiêu hủy hồ sơ ' || p_id);
end $$;
revoke all on function public.decide_disposal(text, boolean, text) from public, anon;
grant execute on function public.decide_disposal(text, boolean, text) to authenticated;

commit;
