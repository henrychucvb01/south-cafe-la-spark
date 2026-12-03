begin;
insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values('spark-reward-art','spark-reward-art',true,2097152,array['image/webp'])
on conflict(id) do nothing;

-- Add the school's full contribution total without exposing contributor identities.
do $migration$
declare definition text; marker text:='''contributed'',total,''claimed''';
begin
 definition:=pg_get_functiondef('spark_rewards.context(bigint,boolean)'::regprocedure);
 if strpos(definition,marker)=0 then raise exception 'Unexpected Rewards context definition';end if;
 execute replace(definition,marker,
  '''contributed'',total,''own_contribution'',(select coalesce(sum(amount),0) from spark_rewards.transactions where reward_id=r.id and location_id=p_school and kind=''contribute'' and not refunded),''claimed''');
end;
$migration$;

update spark_rewards.catalog
set description='A five-minute question session with the Supervisor.',revision=revision+1
where name='5-Minute Ask Me Anything' and description='A ten-minute question session with the Supervisor.';
commit;
