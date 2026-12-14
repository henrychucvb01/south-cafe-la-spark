begin;
set local lock_timeout='5s';

do $migration$
declare
 ns text;
 planner regprocedure;
 definition text;
 original text;
 old_guard text;
 today_sql constant text:='(now() at time zone ''America/Los_Angeles'')::date';
begin
 foreach ns in array array['october_dev','october_live'] loop
  -- Example preferences wrap the original planner.
  planner:=coalesce(to_regprocedure(ns||'.games_plan_before_examples(text,jsonb)'),
                    to_regprocedure(ns||'.games_plan(text,jsonb)'));
  definition:=pg_get_functiondef(planner);
  old_guard:=format($old$IF NOT EXISTS(SELECT 1 FROM %I.game_waves WHERE id=row.wave_id AND state='planned' AND release_at>now()) THEN RAISE EXCEPTION 'Approve only future unreleased waves';END IF;$old$,ns);
  if position(old_guard in definition)=0 then
   raise exception 'Unexpected Side Quest approval guard in %',ns;
  end if;
  definition:=replace(definition,'next_id int; amount int;','next_id int; amount int; publish_now boolean;');
  definition:=replace(definition,old_guard,format($new$
   SELECT w.state='released' INTO publish_now
   FROM %1$I.game_waves w JOIN %1$I.game_cycles c ON c.id=w.cycle_id
   WHERE w.id=row.wave_id AND c.state IN('planned','active')
    AND ((w.state='planned' AND (w.release_at>now() OR w.monday=%2$s))
      OR (w.state='released' AND c.state='active' AND w.monday=%2$s));
   IF NOT FOUND THEN RAISE EXCEPTION 'Approve on the scheduled Monday or choose a future wave';END IF;
$new$,ns,today_sql));
  definition:=replace(definition,'row.reward_points,false,row.cycle_id,row.wave_id)',
                                 'row.reward_points,publish_now,row.cycle_id,row.wave_id)');
  definition:=replace(definition,'reward_points=excluded.reward_points,enabled=false,cycle_id=excluded.cycle_id',
                                 'reward_points=excluded.reward_points,enabled=excluded.enabled,cycle_id=excluded.cycle_id');
  original:=format($old$UPDATE %I.game_drafts SET quest_id=next_id,state='approved',revision=revision+1 WHERE id=row.id;
  END LOOP;$old$,ns);
  if position(original in definition)=0 or position('row.reward_points,publish_now' in definition)=0
      or position('amount int; publish_now boolean;' in definition)=0 then
   raise exception 'Unexpected Side Quest planner in %',ns;
  end if;
  definition:=replace(definition,original,format($new$%s
   -- Existing published quests stay in place. Count only the newly added quest.
   IF publish_now THEN
    UPDATE %I.game_waves SET released_count=released_count+1 WHERE id=row.wave_id;
   END IF;
  END LOOP;
  PERFORM %I.games_reconcile();$new$,replace(original,E'\n  END LOOP;',''),ns,ns));
  execute definition;

  definition:=pg_get_functiondef((ns||'.games_reconcile()')::regprocedure);
  original:='AND w.state=''planned'' AND w.release_at<=now() ORDER BY w.release_at LOOP';
  if position(original in definition)=0 then raise exception 'Unexpected Side Quest reconciliation in %',ns;end if;
  definition:=replace(definition,original,format(
   'AND w.state=''planned'' AND w.release_at<=now() AND EXISTS(SELECT 1 FROM %I.game_drafts d WHERE d.wave_id=w.id AND d.state=''approved'') ORDER BY w.release_at LOOP',ns));
  execute definition;
 end loop;
end $migration$;
commit;
