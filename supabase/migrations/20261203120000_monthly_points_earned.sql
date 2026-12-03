begin;

-- Wallet transactions never count as earnings. Keep signed earning corrections.
create function public.spark_monthly_earned_points(p_type text,p_points integer)
returns integer language sql immutable set search_path=pg_catalog as $$
 select case when p_type in (
  'rewards_purchase','rewards_refund','bingo_replacement_purchase',
  'mystery_unlock_purchase','mystery_unlock_refund','mystery_guess_purchase','mystery_guess_refund'
 ) then 0 else p_points end;
$$;

-- Apply the same ledger permissions and school scope as the underlying table.
create view public.spark_points_scoring with (security_invoker=true) as
 select id,location_id,points,service_date,created_at,
  public.spark_monthly_earned_points(point_type,points) as earned_points
 from public.spark_points;
revoke all on public.spark_points_scoring from public,anon,authenticated;
grant select on public.spark_points_scoring to anon,authenticated,service_role;

-- Record which pre-fix snapshots can be reconciled to the ledger as it stands
-- or to the ledger at close. Official ranks and token awards are immutable here.
create table public.spark_monthly_cup_ledger_audit (
 month date not null,
 location_id bigint not null,
 official_points bigint not null,
 ledger_points bigint not null,
 ledger_at_close bigint not null,
 wallet_net bigint not null,
 verified boolean not null,
 primary key(month,location_id)
);
alter table public.spark_monthly_cup_ledger_audit enable row level security;
revoke all on public.spark_monthly_cup_ledger_audit from public,anon,authenticated;

select pg_advisory_xact_lock(hashtextextended('mystery-prize-pool',0));

insert into public.spark_monthly_cup_ledger_audit
select month,location_id,official_points,ledger_points,ledger_at_close,wallet_net,
 official_points in (ledger_points,ledger_at_close)
from (
 select r.month,r.location_id,r.points official_points,
  coalesce(sum(p.points),0) ledger_points,
  coalesce(sum(p.points) filter(where p.created_at<m.closed_at),0) ledger_at_close,
  coalesce(sum(p.points-p.earned_points),0) wallet_net
 from public.spark_monthly_cup_results r
 join public.spark_monthly_cup_months m on m.month=r.month
 left join public.spark_points_scoring p on p.location_id=r.location_id
  and p.service_date>=r.month and p.service_date<=case when extract(month from r.month)=6 then r.month+6 else (r.month+interval '1 month')::date-1 end
 group by r.month,r.location_id,r.points
) reconciled;

create or replace function public.spark_close_monthly_cups(p_now timestamptz default now()) returns integer
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_month date; v_end date; r record; v_count integer:=0; begin
 -- Same lock order as Pulls and manual token adjustments, across all schools.
 perform pg_advisory_xact_lock(hashtextextended('mystery-prize-pool',0));
 for v_month in select d::date from generate_series(date '2026-09-01',
   date_trunc('month',p_now at time zone 'America/Los_Angeles')-interval '1 month',interval '1 month') d loop
  -- Match the existing competition: August through June 7, no July Cup.
  if extract(month from v_month)=7 then continue; end if;
  if exists(select 1 from public.spark_monthly_cup_months where month=v_month) then continue; end if;
  v_end:=case when extract(month from v_month)=6 then v_month+6 else (v_month+interval '1 month')::date-1 end;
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
    and p.service_date<=case when extract(month from r.month)=6 then r.month+6 else (r.month+interval '1 month')::date-1 end
 ) t on true
 where r.month between p_start and p_end;
$$;
notify pgrst,'reload schema';
commit;
