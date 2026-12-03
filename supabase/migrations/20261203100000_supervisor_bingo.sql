begin;
set local lock_timeout='5s';

-- Keep the same evidence rules and expose their counts to the supervisor.
create function public.spark_bingo_progress_legacy(p_card public.spark_bingo_cards,p_goal text)
returns integer language plpgsql stable security definer set search_path=public,pg_temp as $$
declare g jsonb; n integer; v_count integer:=0; v_today date:=public.spark_bingo_today(); v_kind text;
 v_dates date[]; v_excluded date[]; d date; run integer:=0; longest integer:=0;
 v_target numeric; v_type text; v_number integer; v_year text; v_location public.locations;
begin
 select definition into g from public.spark_bingo_goals where id=p_goal;
 if g is null then return 0; end if;
 v_kind:=g->>'evidence'; n:=(g->>'threshold')::integer;
 if v_kind='free' then return coalesce(n,1); end if;
 if v_kind in ('finish','streak','perfect_week') then
  select coalesce(array_agg(distinct service_date),'{}'::date[]) into v_dates from public.finish_line_checks
   where location_id=p_card.location_id and status='complete' and service_date between p_card.started_on and v_today and submitted_at>=p_card.started_at;
  if v_kind='finish' then return cardinality(v_dates); end if;
  select coalesce(array_agg(service_date),'{}'::date[]) into v_excluded from public.spark_excluded_days where location_id=p_card.location_id;
  if v_kind='perfect_week' then
   if exists(select 1 from public.spark_points where location_id=p_card.location_id and point_type in ('perfect_week','weekly_streak_bonus') and service_date between p_card.started_on and v_today and created_at>=p_card.started_at) then return coalesce(n,1); end if;
   return case when exists(select 1 from generate_series(p_card.started_on::timestamp,v_today::timestamp,interval '1 day') m
    where extract(isodow from m)=1 and m::date+4<=v_today
    and exists(select 1 from generate_series(m,m+interval '4 days',interval '1 day') x where not x::date=any(v_excluded))
    and not exists(select 1 from generate_series(m,m+interval '4 days',interval '1 day') x where not x::date=any(v_dates) and not x::date=any(v_excluded))) then coalesce(n,1) else 0 end;
  end if;
  for d in select day::date from generate_series(p_card.started_on::timestamp,v_today::timestamp,interval '1 day') day loop
   if extract(isodow from d)>5 or d=any(v_excluded) then continue; end if;
   if d=any(v_dates) then run:=run+1;longest:=greatest(longest,run);else run:=0;end if;
  end loop;
  return longest;
 elsif v_kind in ('item','monday') then
  select count(distinct c.service_date) into v_count from public.finish_line_checks c
   where c.location_id=p_card.location_id and c.service_date between p_card.started_on and v_today and c.submitted_at>=p_card.started_at
    and exists(select 1 from public.finish_line_items i where i.finish_line_check_id=c.id and i.answer='yes'
      and i.item_key=case when v_kind='monday' then 'monday_missing_meal_report' else g->>'item_key' end)
    and (v_kind<>'monday' or exists(select 1 from public.finish_line_items i where i.finish_line_check_id=c.id and i.answer='yes' and i.item_key='monday_all_meal_counts_entered'));
 elsif v_kind='meals' then
  select count(distinct service_date) into v_count from public.meal_counts where location_id=p_card.location_id and service_date between p_card.started_on and v_today and created_at>=p_card.started_at;
 elsif v_kind='visits' then
  select count(distinct service_date) into v_count from public.spark_points where location_id=p_card.location_id and point_type='daily_bites_visit' and service_date between p_card.started_on and v_today and created_at>=p_card.started_at;
 elsif v_kind='game' then
  select count(distinct service_date) into v_count from public.daily_bites_game_progress where location_id=p_card.location_id and game_type=g->>'item_key' and status='won' and service_date between p_card.started_on and v_today and completed_at>=p_card.started_at;
 elsif v_kind='training' then
  select count(distinct service_date) into v_count from public.ar_training_attempts where location_id=p_card.location_id and is_correct and points_awarded>0 and service_date between p_card.started_on and v_today and answered_at>=p_card.started_at;
 elsif v_kind='mplh' then
  select * into v_location from public.locations where id=p_card.location_id;
  v_target:=case when v_location.location_code::text in ('3452','1957') or v_location.school_name ilike '%willenberg%' then 20
   when v_location.labor_type='secondary' then 18 when v_location.labor_type='elementary_prep' then 20 when v_location.labor_type in ('elementary_nnc','special','special_ed') then 24 else null end;
  select count(distinct m.service_date) into v_count from public.meal_counts m left join public.labor_hours h on h.location_id=m.location_id and h.service_date=m.service_date
   where m.location_id=p_card.location_id and m.service_date between p_card.started_on and v_today and m.created_at>=p_card.started_at
    and coalesce(v_location.budget_labor_hours,0)+coalesce(h.additional_worker_hours,0)+coalesce(h.manager_overtime_hours,0)>0
    and (coalesce(m.breakfast_count,0)*0.66+coalesce(m.lunch_count,0)+case when m.supper_status='pending' then 0 else coalesce(m.supper_count,0) end)
      /nullif(coalesce(v_location.budget_labor_hours,0)+coalesce(h.additional_worker_hours,0)+coalesce(h.manager_overtime_hours,0),0)>=v_target;
 elsif v_kind in ('monitoring','perfect_monitoring') then
  v_type:=case when v_kind='monitoring' then 'supper' else g->>'item_key' end;
  v_number:=case when extract(month from p_card.started_on) between 1 and 6 then 3 else 1 end;
  v_year:=(extract(year from p_card.started_on)::integer-case when extract(month from p_card.started_on)<7 then 1 else 0 end)::text;
  v_year:=v_year||'-'||right(((left(v_year,4)::integer)+1)::text,2);
  if exists(select 1 from public.monitoring_records m where m.location_id=p_card.location_id and m.monitoring_type=v_type and m.school_year=v_year
   and m.monitoring_date<=v_today and m.updated_at>=p_card.started_at and m.status='accepted' and m.locked and m.monitor_role='manager'
   and (v_kind<>'monitoring' or m.monitoring_number=v_number)
   and (v_kind<>'perfect_monitoring' or coalesce(m.perfect_monitoring_override,m.had_correction_requested is false))) then return coalesce(n,1); end if;
  -- Legacy manual awards remain evidence only when no current record replaces their slot.
  return case when exists(select 1 from public.spark_points p where p.location_id=p_card.location_id and p.point_type='monitoring_'||v_type
   and p.service_date between p_card.started_on and v_today and p.created_at>=p_card.started_at
   and (v_kind<>'monitoring' or p.unique_key ~ ('-'||v_number||'$'))
   and (v_kind<>'perfect_monitoring' or p.description ~* '^perfect\y')
   and not exists(select 1 from public.monitoring_records m where m.location_id=p.location_id and m.monitoring_type=v_type and m.school_year=v_year
    and (substring(p.unique_key from '-([0-9]+)$') is null or m.monitoring_number=(substring(p.unique_key from '-([0-9]+)$'))::integer))) then coalesce(n,1) else 0 end;
 end if;
 return v_count;
end;
$$;

create function public.spark_bingo_progress(p_card public.spark_bingo_cards,p_goal text)
returns integer language plpgsql stable security definer set search_path=public,pg_temp as $$
declare g jsonb; c public.spark_bingo_cards:=p_card; after_at timestamptz; n integer; v_count integer; longest integer; repaired boolean:=false;
begin
 select repaired_at into after_at from public.spark_bingo_repairs
 where card_id=c.id and new_goal=p_goal and ended_at is null and c.goal_ids[square_index+1]=p_goal;
 if found then
  repaired:=true;
  c.started_at:=greatest(c.started_at,after_at+interval '1 microsecond');
  c.started_on:=greatest(c.started_on,(after_at at time zone 'America/Los_Angeles')::date);
 end if;
 select definition into g from public.spark_bingo_goals where id=p_goal;
 n:=(g->>'threshold')::integer;
 if g->>'evidence'='game_streak' then
  with days as (
   select d::date service_date,row_number() over(order by d) ord
   from generate_series(c.started_on::timestamp,public.spark_bingo_today()::timestamp,interval '1 day') d
   where extract(isodow from d)<=5 and not exists(select 1 from public.spark_excluded_days e where e.location_id=c.location_id and e.service_date=d::date)
  ), wins as (
   select distinct d.ord from days d join public.daily_bites_game_progress p on p.service_date=d.service_date
   where p.location_id=c.location_id and p.game_type=g->>'item_key' and p.status='won' and p.completed_at>=c.started_at
  ), runs as (select ord-row_number() over(order by ord) grp from wins)
  select coalesce(max(total),0) into longest from (select count(*) total from runs group by grp) totals;
  return longest;
 elsif g->>'evidence'='mplh_valid' then
  select count(distinct m.service_date) into v_count
  from public.meal_counts m join public.locations l on l.id=m.location_id
  left join public.labor_hours h on h.location_id=m.location_id and h.service_date=m.service_date
  where m.location_id=c.location_id and m.service_date between c.started_on and public.spark_bingo_today() and m.created_at>=c.started_at
   and extract(isodow from m.service_date)<=5
   and not exists(select 1 from public.spark_excluded_days e where e.location_id=c.location_id and e.service_date=m.service_date)
   and m.breakfast_count is not null and m.breakfast_count>=0 and m.lunch_count is not null and m.lunch_count>=0
   and (m.supper_status='pending' or m.supper_count is null or m.supper_count>=0)
   and coalesce(h.additional_worker_hours,0)>=0 and coalesce(h.manager_overtime_hours,0)>=0 and coalesce(l.budget_labor_hours,0)>0
   and (m.breakfast_count*.66+m.lunch_count+case when m.supper_status='pending' then 0 else coalesce(m.supper_count,0) end)
    /nullif(l.budget_labor_hours+coalesce(h.additional_worker_hours,0)+coalesce(h.manager_overtime_hours,0),0)>=public.spark_bingo_mplh_target(c.location_id);
  return v_count;
 elsif g->>'evidence'='scorecard' then
  return case when exists(select 1 from public.spark_bingo_scorecard_views where location_id=c.location_id and viewed_at>=c.started_at) then coalesce(n,1) else 0 end;
 elsif g->>'evidence'='sidequest' then
  return case when exists(select 1 from october_live.quest_claims w join october_live.entries e on e.id=w.entry
   where w.location_id=c.location_id and e.location_id=c.location_id and e.state='approved'
    and exists(select 1 from public.spark_points p where p.location_id=w.location_id
     and p.unique_key='october-live:quest:first:'||w.quest and p.created_at>=c.started_at)) then coalesce(n,1) else 0 end;
 elsif g->>'evidence'='guess' then
  return case when exists(select 1 from october_live.guess_history() h where h.location_id=c.location_id and h.submitted_at>=c.started_at) then coalesce(n,1) else 0 end;
 elsif g->>'evidence'='reaction' then
  return case when exists(select 1 from public.spark_spotlight_reactions r join public.spark_spotlights p on p.id=r.post_id
   where r.location_id=c.location_id and p.published and r.reacted_at>=c.started_at) then coalesce(n,1) else 0 end;
 end if;
 -- Only approved repairs receive a different activity window. Legacy rules remain intact.
 return public.spark_bingo_progress_legacy(c,p_goal);
end;
$$;

create or replace function public.spark_bingo_goal_met(p_card public.spark_bingo_cards,p_goal text)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce((select public.spark_bingo_progress(p_card,p_goal)>=coalesce((definition->>'threshold')::int,1)
  from public.spark_bingo_goals where id=p_goal),false);
$$;

create table public.spark_bingo_supervisor_history (
 id bigint generated always as identity primary key,
 location_id bigint not null references public.locations(id),
 card_id uuid references public.spark_bingo_cards(id),
 action text not null,
 revision integer,
 square integer,
 old_goal text,
 new_goal text,
 created_at timestamptz not null default now()
);
alter table public.spark_bingo_supervisor_history enable row level security;
revoke all on public.spark_bingo_supervisor_history from public,anon,authenticated;
create index on public.spark_bingo_supervisor_history(location_id,id desc);

create or replace function public.spark_bingo_guard_replacement() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 for slot in 0..24 loop
  if new.goal_ids[slot+1] is distinct from old.goal_ids[slot+1]
   and not exists(select 1 from public.spark_bingo_supervisor_history h where h.card_id=old.id
     and h.action='replace' and h.revision=new.revision and new.revision=old.revision+1
     and h.square=slot and h.old_goal=old.goal_ids[slot+1] and h.new_goal=new.goal_ids[slot+1])
   and not public.spark_bingo_square_choice(old,slot,new.goal_ids[slot+1])
  then raise exception 'Choose an eligible unfinished replacement without duplicating another task family';end if;
 end loop;
 return new;
end;
$$;

-- A supervisor can reopen a square after blackout while the original reward key remains earned.
do $migration$
declare definition text;
begin
 definition:=pg_get_functiondef('public.spark_bingo_refresh_school_legacy(bigint)'::regprocedure);
 if strpos(definition,'then met:=c.goal_ids; end if;')=0 then
  raise exception 'Unexpected Bingo refresh definition';
 end if;
 execute replace(definition,'then met:=c.goal_ids; end if;',
  'and not exists(select 1 from public.spark_bingo_supervisor_history h where h.card_id=c.id and h.action in (''replace'',''reverse'')) then met:=c.goal_ids; end if;');
end;
$migration$;

create function public.spark_bingo_supervisor(p_pin text,p_action text,p_school bigint default null,p_card uuid default null,
 p_revision integer default null,p_square integer default null,p_goal text default null,p_confirm boolean default false,
 p_title text default null,p_detail text default null)
returns jsonb language plpgsql security definer set search_path=public,pg_temp as $$
declare c public.spark_bingo_cards; old_goal text; result jsonb; selected text; next_card uuid;
begin
 if public.verify_supervisor_pin(p_pin) is not true then raise exception 'Supervisor authorization required'; end if;
 if p_action is null or p_action not in ('schools','view','create','issue','replace','approve','reverse') then raise exception 'Unknown Bingo action'; end if;
 if p_action='schools' then
  return coalesce((select jsonb_agg(jsonb_build_object('id',id,'name',school_name) order by school_name)
   from public.locations where active is not false),'[]');
 end if;
 if p_action='create' then
  if length(trim(coalesce(p_title,''))) not between 1 and 80 or length(trim(coalesce(p_detail,''))) not between 1 and 400 then
   raise exception 'Enter a title and completion requirements';
  end if;
  selected:='custom-'||gen_random_uuid();
  insert into public.spark_bingo_goals values(selected,jsonb_build_object('id',selected,'label',trim(p_title),
   'detail',trim(p_detail),'evidence','manual','threshold',1,'draw_enabled',false));
  insert into public.spark_bingo_supervisor_history(location_id,action,new_goal) values(p_school,'create',selected);
  p_action:='view';
 end if;
 if not exists(select 1 from public.locations where id=p_school and active is not false) then raise exception 'Choose an active school'; end if;
 perform pg_advisory_xact_lock(hashtextextended('spark-bingo-'||p_school,0));
 select * into c from public.spark_bingo_cards where location_id=p_school order by cycle desc limit 1 for update;
 if p_action <> 'view' then
  if c.id is distinct from p_card or c.revision is distinct from p_revision then raise exception 'The card changed. Refresh and try again';end if;
  if p_action='issue' then
   if p_confirm is not true then raise exception 'Confirm issuance of a new card';end if;
   insert into public.spark_bingo_cards(location_id,cycle,goal_ids,started_at,started_on)
   values(p_school,coalesce(c.cycle,0)+1,public.spark_bingo_draw(p_school,coalesce(c.cycle,0)+1,public.spark_bingo_today(),coalesce(c.goal_ids,'{}')),
    public.spark_bingo_now(),public.spark_bingo_today()) returning id into next_card;
   insert into public.spark_bingo_supervisor_history(location_id,card_id,action)
   values(p_school,next_card,'issue');
  else
   if p_action not in ('replace','approve','reverse') or c.id is null or p_square is null or p_square not between 0 and 24 or p_square=12 then
    raise exception 'Choose a challenge square';
   end if;
   old_goal:=c.goal_ids[p_square+1];
   if p_action='replace' then
    if p_goal is null or p_goal in (old_goal,'free') or not exists(select 1 from public.spark_bingo_goals where id=p_goal)
     or exists(select 1 from unnest(c.goal_ids) with ordinality u(id,ord) where ord<>p_square+1 and
      (id=p_goal or (public.spark_bingo_family(p_goal)<>'manual' and public.spark_bingo_family(id)=public.spark_bingo_family(p_goal))))
    then raise exception 'Choose a different challenge without duplicating a task family';end if;
   elsif p_action='approve' and old_goal=any(c.completed_ids) then raise exception 'This challenge is already complete';
   elsif p_action='reverse' and (select action from public.spark_bingo_supervisor_history
    where card_id=c.id and square=p_square order by id desc limit 1) is distinct from 'approve' then
    raise exception 'Only a manual approval can be reversed';
   end if;
   insert into public.spark_bingo_supervisor_history(location_id,card_id,action,revision,square,old_goal,new_goal)
   values(p_school,c.id,p_action,c.revision+1,p_square,old_goal,case when p_action='replace' then p_goal end);
   if p_action='replace' then
    c.goal_ids[p_square+1]:=p_goal;
    update public.spark_bingo_repairs set ended_at=public.spark_bingo_now()
     where card_id=c.id and square_index=p_square and ended_at is null;
    update public.spark_bingo_cards set goal_ids=c.goal_ids,completed_ids=array_remove(completed_ids,old_goal),
      blackout_at=null,revision=revision+1 where id=c.id;
   else
    update public.spark_bingo_cards set completed_ids=case when p_action='approve' then array_append(completed_ids,old_goal)
      else array_remove(completed_ids,old_goal) end,
      blackout_at=case when p_action='reverse' then null else blackout_at end,revision=revision+1 where id=c.id;
   end if;
  end if;
 end if;
 if c.id is not null or next_card is not null then
  result:=public.spark_bingo_refresh_school(p_school);
  select * into c from public.spark_bingo_cards where id=(result#>>'{card,id}')::uuid;
 else
  result:=jsonb_build_object('card',null,'goals','[]'::jsonb);
 end if;
 return result||jsonb_build_object(
  'goals',(select coalesce(jsonb_agg(g.value||jsonb_build_object(
    'progress',public.spark_bingo_progress(c,g.value->>'id'),
    'manual',coalesce((select h.action='approve' from public.spark_bingo_supervisor_history h
      where h.card_id=c.id and h.square=g.ord-1 order by h.id desc limit 1),false)
    ) order by g.ord),'[]') from jsonb_array_elements(result->'goals') with ordinality g(value,ord)),
  'inventory',(select jsonb_agg(definition||jsonb_build_object('family',public.spark_bingo_family(id))
    order by definition->>'label',id) from public.spark_bingo_goals),
  'history',(select coalesce(jsonb_agg(to_jsonb(h) order by h.id desc),'[]') from (
    select * from public.spark_bingo_supervisor_history where location_id=p_school order by id desc limit 100
   ) h));
end;
$$;

revoke all on function public.spark_bingo_progress(public.spark_bingo_cards,text),
 public.spark_bingo_progress_legacy(public.spark_bingo_cards,text),
 public.spark_bingo_supervisor(text,text,bigint,uuid,integer,integer,text,boolean,text,text) from public,anon,authenticated;
grant execute on function public.spark_bingo_supervisor(text,text,bigint,uuid,integer,integer,text,boolean,text,text) to anon,authenticated,service_role;
notify pgrst,'reload schema';
commit;
