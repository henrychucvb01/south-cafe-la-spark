begin;
-- December 2026 and January 2027 share one Cup, keyed by December 1.
select pg_advisory_xact_lock(hashtextextended('mystery-prize-pool',0));
do $$
begin
 if exists(select 1 from public.spark_monthly_cup_months
           where month in (date '2026-12-01',date '2027-01-01')) then
  raise exception 'A winter Cup has already closed';
 end if;
end $$;

create function public.spark_monthly_cup_end(p_month date) returns date
language sql immutable strict set search_path=public,pg_temp as $$
 select case
  when p_month=date '2026-12-01' then date '2027-01-31'
  when extract(month from p_month)=6 then p_month+6
  else (p_month+interval '1 month')::date-1
 end;
$$;
create function public.spark_monthly_cup_key(p_date date) returns date
language sql immutable strict set search_path=public,pg_temp as $$
 select case when p_date between date '2027-01-01' and date '2027-01-31'
  then date '2026-12-01' else date_trunc('month',p_date::timestamp)::date end;
$$;
create or replace function public.spark_close_monthly_cups(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_month date; v_end date; r record; v_count integer:=0; begin
 -- Same lock order as Pulls and manual token adjustments, across all schools.
 perform pg_advisory_xact_lock(hashtextextended('mystery-prize-pool',0));
 for v_month in select d::date from generate_series(date '2026-09-01',
   date_trunc('month',p_now at time zone 'America/Los_Angeles')-interval '1 month',interval '1 month') d loop
  -- Match the existing competition: August through June 7, no July Cup.
  if extract(month from v_month)=7 or v_month=date '2027-01-01' then continue; end if;
  v_end:=public.spark_monthly_cup_end(v_month);
  if v_end >= (p_now at time zone 'America/Los_Angeles')::date then continue; end if;
  if exists(select 1 from public.spark_monthly_cup_months where month=v_month) then continue; end if;
  insert into public.spark_monthly_cup_months(month,closed_at) values(v_month,p_now);
  insert into public.spark_monthly_cup_results(month,location_id,school_name,location_code,points,rank,tokens)
   select v_month,id,school_name,location_code,score,place,
     case when score<=0 then 0 when place<=5 then 2 when place<=17 then 1 else 0 end
   from (
    select totals.*,rank() over(order by score desc)::integer as place from (
     select l.id,l.school_name,l.location_code::text,coalesce(sum(p.earned_points),0)::bigint as score
     from public.locations l left join public.spark_points_scoring p on p.location_id=l.id and p.service_date between v_month and v_end
     where l.active=true and lower(trim(l.school_name))<>'test high school'
     group by l.id,l.school_name,l.location_code
    ) totals
   ) standings;
  for r in select * from public.spark_monthly_cup_results where month=v_month and tokens>0 order by location_id loop
   insert into public.mystery_balances(location_id,tokens) values(r.location_id,r.tokens)
    on conflict(location_id) do update set tokens=public.mystery_balances.tokens+excluded.tokens,revision=public.mystery_balances.revision+1;
   v_count:=v_count+1;
  end loop;
 end loop;
 return v_count;
end $$;
-- Display the verified earned total alongside the original published ranking.
create or replace function public.spark_monthly_cup_standings(p_start date,p_end date) returns jsonb
language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce(jsonb_agg(jsonb_build_object('month',r.month,'location_id',r.location_id,
   'school_name',r.school_name,'location_code',r.location_code,'points',r.points,'rank',r.rank,
   'monthly_points_earned',case when a.verified is false then null else coalesce(t.earned,0) end,
   'ledger_verified',coalesce(a.verified,true))
   order by r.month,r.rank,r.school_name),'[]'::jsonb)
 from public.spark_monthly_cup_results r
 left join public.spark_monthly_cup_ledger_audit a on a.month=r.month and a.location_id=r.location_id
 left join lateral (
  select sum(p.earned_points) earned from public.spark_points_scoring p
   where p.location_id=r.location_id and p.service_date>=r.month
    and p.service_date<=public.spark_monthly_cup_end(r.month)
 ) t on true
 where r.month between p_start and p_end;
$$;
create or replace function public.spark_adjust_closed_cup() returns trigger
language plpgsql security definer set search_path=public,pg_temp as $$
declare target_month date:=public.spark_monthly_cup_key(new.service_date);
begin
 if new.point_type<>'supervisor_adjustment' or new.source is distinct from 'supervisor' then return new; end if;
 perform pg_advisory_xact_lock(hashtextextended('mystery-prize-pool',0));
 update public.spark_monthly_cup_results set points=points+new.points
 where month=target_month and location_id=new.location_id;
 if found then
  with ranked as (select location_id,rank() over(order by points desc)::integer corrected_rank
   from public.spark_monthly_cup_results where month=target_month)
  update public.spark_monthly_cup_results r set rank=v.corrected_rank from ranked v
   where r.month=target_month and r.location_id=v.location_id;
 end if;
 return new;
end $$;
revoke all on function public.spark_adjust_closed_cup() from public,anon,authenticated;
create or replace function october_live.sync_spark_reward() returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare previous_points int:=0; actual_points int; month_start date;
begin
 if not new.live_award then return new;end if;
 actual_points:=case when new.voided then 0 else new.points end;
 select points into previous_points from public.spark_points where unique_key='october-live:'||new.event;
 insert into public.spark_points(location_id,points,point_type,description,service_date,source,unique_key)
 values(new.location_id,actual_points,'october_games','October Games — '||new.event,new.service_date,'october_games','october-live:'||new.event)
 on conflict(unique_key) do update set points=excluded.points,description=excluded.description;
 -- Correct saved standings if an award is withdrawn/restored after the month closes; never issue Pull tokens.
 month_start:=public.spark_monthly_cup_key(new.service_date);
 perform pg_advisory_xact_lock(hashtextextended('mystery-prize-pool',0));
 update public.spark_monthly_cup_results set points=points+actual_points-coalesce(previous_points,0) where month=month_start and location_id=new.location_id;
 if found then
  with ranks as(select location_id,rank() over(order by points desc)::int r from public.spark_monthly_cup_results where month=month_start)
  update public.spark_monthly_cup_results c set rank=r.r from ranks r where c.month=month_start and c.location_id=r.location_id;
 end if;
 return new;
end $$;
notify pgrst,'reload schema';
commit;
