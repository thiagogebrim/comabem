with tables as (
 select c.oid,n.nspname||'.'||c.relname as name,c.relrowsecurity
 from pg_class c join pg_namespace n on n.oid=c.relnamespace
 where c.relkind='r' and (n.nspname='circuito' or (n.nspname='public' and c.relname='municipalities'))
), metadata as (
 select 'table:'||name as key,md5(relrowsecurity::text) as hash from tables
 union all
 select 'column:'||t.name||'.'||a.attname,md5(concat_ws('|',format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid)))
 from tables t join pg_attribute a on a.attrelid=t.oid left join pg_attrdef d on d.adrelid=t.oid and d.adnum=a.attnum where a.attnum>0 and not a.attisdropped
 union all
 select 'constraint:'||t.name||'.'||c.conname,md5(pg_get_constraintdef(c.oid)) from tables t join pg_constraint c on c.conrelid=t.oid
 union all
 select 'index:'||t.name||'.'||c.relname,md5(pg_get_indexdef(i.indexrelid)) from tables t join pg_index i on i.indrelid=t.oid join pg_class c on c.oid=i.indexrelid
 union all
 select 'policy:'||schemaname||'.'||tablename||'.'||policyname,md5(concat_ws('|',permissive,roles::text,cmd,qual,with_check)) from pg_policies where schemaname='circuito' or (schemaname='public' and tablename='municipalities')
 union all
 select 'function:'||n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',md5(pg_get_functiondef(p.oid))
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='circuito' or (n.nspname='public' and p.proname like 'circuito_%')
 union all
 select 'function-grants:'||n.nspname||'.'||p.proname||'('||pg_get_function_identity_arguments(p.oid)||')',md5(concat_ws('|',has_function_privilege('anon',p.oid,'EXECUTE'),has_function_privilege('authenticated',p.oid,'EXECUTE')))
 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='circuito' or (n.nspname='public' and p.proname like 'circuito_%')
 union all
 select 'table-grants:'||t.name,md5(concat_ws('|',has_table_privilege('anon',t.oid,'SELECT'),has_table_privilege('authenticated',t.oid,'SELECT'),has_table_privilege('authenticated',t.oid,'INSERT'),has_table_privilege('authenticated',t.oid,'UPDATE'),has_table_privilege('authenticated',t.oid,'DELETE'))) from tables t
 union all
 select 'trigger:'||t.name||'.'||g.tgname,md5(pg_get_triggerdef(g.oid)) from tables t join pg_trigger g on g.tgrelid=t.oid where not g.tgisinternal
)
select jsonb_object_agg(key,hash) as metadata from metadata;
