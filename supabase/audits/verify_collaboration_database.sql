-- Forma3D Phase 1: deployed collaboration database verification.
-- Read-only catalog inspection. Run manually in Supabase SQL Editor.
-- No application rows, email addresses, tokens, or scene contents are returned.
-- Run each numbered section separately to export its result as CSV.
-- Missing objects appear in section 02; later catalog queries remain safe.
-- Catalog grants describe access, not proof that a caller passes RLS.

-- 01. Execution context and relevant roles.
SELECT '01_context' AS section, current_database() AS database_name,
       current_user AS execution_role, session_user AS session_role,
       pg_catalog.version() AS postgres_version,
       pg_catalog.statement_timestamp() AS inspected_at;

SELECT '01_roles' AS section, rolname, rolsuper, rolinherit,
       rolcanlogin, rolbypassrls
FROM pg_catalog.pg_roles
WHERE rolname IN ('authenticated', 'anon', 'service_role')
ORDER BY rolname;

SELECT '01_role_memberships' AS section, member_role.rolname AS member_role,
       parent_role.rolname AS granted_role, membership.admin_option
FROM pg_catalog.pg_auth_members AS membership
JOIN pg_catalog.pg_roles AS member_role ON member_role.oid = membership.member
JOIN pg_catalog.pg_roles AS parent_role ON parent_role.oid = membership.roleid
WHERE member_role.rolname IN ('authenticated', 'anon', 'service_role')
ORDER BY member_role.rolname, parent_role.rolname;

-- 02. Expected collaboration tables: absence is explicit, not an empty result.
SELECT '02_expected_tables' AS section, expected.table_name,
       c.oid IS NOT NULL AS exists_as_table,
       c.relkind, pg_catalog.pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
FROM (VALUES ('profiles'), ('projects'), ('project_members'),
             ('project_invitations'), ('project_versions'), ('scene_objects'),
             ('scene_commits'), ('project_activity_logs'), ('project_comments'))
     AS expected(table_name)
LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_class AS c
  ON c.relnamespace = n.oid AND c.relname = expected.table_name
 AND c.relkind IN ('r', 'p')
ORDER BY expected.table_name;

-- 03. All actual public tables, including RLS and ownership.
SELECT '03_public_tables' AS section, n.nspname AS table_schema,
       c.relname AS table_name, c.relkind,
       pg_catalog.pg_get_userbyid(c.relowner) AS owner,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced,
       c.relispartition AS is_partition
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
ORDER BY c.relname;

-- pg_catalog also exposes columns hidden by information_schema privilege filters.
SELECT '03_public_columns' AS section, n.nspname AS table_schema,
       c.relname AS table_name, a.attnum AS ordinal_position,
       a.attname AS column_name,
       pg_catalog.format_type(a.atttypid, a.atttypmod) AS data_type,
       NOT a.attnotnull AS is_nullable,
       pg_catalog.pg_get_expr(d.adbin, d.adrelid) AS default_expression,
       a.attidentity AS identity_kind, a.attgenerated AS generated_kind
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid
LEFT JOIN pg_catalog.pg_attrdef AS d
  ON d.adrelid = c.oid AND d.adnum = a.attnum
WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p')
  AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY c.relname, a.attnum;

-- 04. Actual primary, foreign, unique, and check constraints on public tables.
SELECT '04_constraints' AS section, n.nspname AS table_schema,
       c.relname AS table_name, con.conname AS constraint_name,
       CASE con.contype WHEN 'p' THEN 'PRIMARY KEY' WHEN 'f' THEN 'FOREIGN KEY'
         WHEN 'u' THEN 'UNIQUE' WHEN 'c' THEN 'CHECK' END AS constraint_type,
       pg_catalog.pg_get_constraintdef(con.oid, true) AS definition,
       con.condeferrable AS is_deferrable, con.condeferred AS initially_deferred,
       con.convalidated AS is_validated,
       referenced_ns.nspname AS referenced_schema,
       referenced_table.relname AS referenced_table
FROM pg_catalog.pg_constraint AS con
JOIN pg_catalog.pg_class AS c ON c.oid = con.conrelid
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
LEFT JOIN pg_catalog.pg_class AS referenced_table ON referenced_table.oid = con.confrelid
LEFT JOIN pg_catalog.pg_namespace AS referenced_ns ON referenced_ns.oid = referenced_table.relnamespace
WHERE n.nspname = 'public' AND con.contype IN ('p', 'f', 'u', 'c')
ORDER BY c.relname, con.contype, con.conname;

-- 05. Collaboration indexes: full definitions include predicates and expressions.
SELECT '05_indexes' AS section, n.nspname AS table_schema,
       t.relname AS table_name, idx.relname AS index_name,
       i.indisprimary AS is_primary, i.indisunique AS is_unique,
       i.indisvalid AS is_valid, i.indisready AS is_ready,
       pg_catalog.pg_get_indexdef(i.indexrelid) AS definition,
       pg_catalog.pg_get_expr(i.indpred, i.indrelid) AS predicate
FROM pg_catalog.pg_index AS i
JOIN pg_catalog.pg_class AS t ON t.oid = i.indrelid
JOIN pg_catalog.pg_namespace AS n ON n.oid = t.relnamespace
JOIN pg_catalog.pg_class AS idx ON idx.oid = i.indexrelid
WHERE n.nspname = 'public'
  AND t.relname IN ('profiles', 'projects', 'project_members', 'project_invitations',
                   'project_versions', 'scene_commits', 'scene_objects',
                   'project_comments', 'project_activity_logs')
ORDER BY t.relname, idx.relname;

-- 06. Every public RLS policy, including ALL policies and restrictive policies.
-- Command names here are catalog values, not executable mutation statements.
SELECT '06_public_policies' AS section, schemaname, tablename, policyname,
       permissive, roles, cmd, qual AS using_expression,
       with_check AS check_expression
FROM pg_catalog.pg_policies
WHERE schemaname = 'public'
ORDER BY tablename, cmd, policyname;

-- 07. Explicit table/column grants visible to this SQL Editor role.
-- Include PUBLIC: its privileges also apply to the three API roles.
SELECT '07_table_grants' AS section, grantor, grantee, table_schema,
       table_name, privilege_type, is_grantable
FROM information_schema.table_privileges
WHERE table_schema IN ('public', 'storage', 'forma_private', 'supabase_migrations')
  AND grantee IN ('authenticated', 'anon', 'service_role', 'PUBLIC')
ORDER BY table_schema, table_name, grantee, privilege_type;

SELECT '07_column_grants' AS section, grantor, grantee, table_schema,
       table_name, column_name, privilege_type, is_grantable
FROM information_schema.column_privileges
WHERE table_schema IN ('public', 'storage', 'forma_private', 'supabase_migrations')
  AND grantee IN ('authenticated', 'anon', 'service_role', 'PUBLIC')
ORDER BY table_schema, table_name, column_name, grantee, privilege_type;

-- Effective privileges account for inherited roles, ownership, and PUBLIC grants.
-- They do not simulate JWT identity, RLS predicates, or column-only permissions.
SELECT '07_effective_table_privileges' AS section, r.rolname AS role_name,
       n.nspname AS table_schema, c.relname AS table_name,
       r.rolbypassrls AS role_bypasses_rls,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'SELECT') AS can_select,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'INSERT') AS can_insert,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'UPDATE') AS can_update_table,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'DELETE') AS can_delete,
       pg_catalog.has_table_privilege(r.oid, c.oid, 'TRUNCATE') AS can_truncate,
       pg_catalog.has_any_column_privilege(r.oid, c.oid, 'UPDATE') AS can_update_any_column
FROM pg_catalog.pg_roles AS r
CROSS JOIN pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE r.rolname IN ('authenticated', 'anon', 'service_role')
  AND n.nspname IN ('public', 'storage', 'forma_private', 'supabase_migrations')
  AND c.relkind IN ('r', 'p')
ORDER BY n.nspname, c.relname, r.rolname;

SELECT '07_effective_column_privileges' AS section, r.rolname AS role_name,
       n.nspname AS table_schema, c.relname AS table_name, a.attname AS column_name,
       pg_catalog.has_column_privilege(r.oid, c.oid, a.attnum, 'SELECT') AS can_select,
       pg_catalog.has_column_privilege(r.oid, c.oid, a.attnum, 'INSERT') AS can_insert,
       pg_catalog.has_column_privilege(r.oid, c.oid, a.attnum, 'UPDATE') AS can_update,
       pg_catalog.has_column_privilege(r.oid, c.oid, a.attnum, 'REFERENCES') AS can_reference
FROM pg_catalog.pg_roles AS r
CROSS JOIN pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid
WHERE r.rolname IN ('authenticated', 'anon', 'service_role')
  AND n.nspname = 'public' AND c.relkind IN ('r', 'p')
  AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY c.relname, a.attnum, r.rolname;

SELECT '07_schema_privileges' AS section, r.rolname AS role_name,
       n.nspname AS schema_name,
       pg_catalog.has_schema_privilege(r.oid, n.oid, 'USAGE') AS has_usage,
       pg_catalog.has_schema_privilege(r.oid, n.oid, 'CREATE') AS can_create
FROM pg_catalog.pg_roles AS r
CROSS JOIN pg_catalog.pg_namespace AS n
WHERE r.rolname IN ('authenticated', 'anon', 'service_role')
  AND n.nspname IN ('public', 'storage', 'forma_private', 'supabase_migrations')
ORDER BY n.nspname, r.rolname;

-- 08. Expected function names and all actual overloads. No function is invoked.
SELECT '08_expected_functions' AS section, expected.function_name,
       count(p.oid) AS overload_count
FROM (VALUES ('can_read_project'), ('can_edit_project'), ('owns_project'),
             ('commit_forma_scene')) AS expected(function_name)
LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = 'public'
LEFT JOIN pg_catalog.pg_proc AS p
  ON p.pronamespace = n.oid AND p.proname = expected.function_name AND p.prokind = 'f'
GROUP BY expected.function_name
ORDER BY expected.function_name;

SELECT '08_function_definitions' AS section, n.nspname AS function_schema,
       p.proname AS function_name,
       pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       pg_catalog.pg_get_function_result(p.oid) AS result_type,
       pg_catalog.pg_get_userbyid(p.proowner) AS owner,
       l.lanname AS language, p.prosecdef AS security_definer,
       p.provolatile AS volatility, p.proconfig AS configuration,
       p.proacl::text AS explicit_acl,
       pg_catalog.pg_get_functiondef(p.oid) AS definition
FROM pg_catalog.pg_proc AS p
JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
JOIN pg_catalog.pg_language AS l ON l.oid = p.prolang
WHERE n.nspname = 'public' AND p.prokind = 'f'
  AND p.proname IN ('can_read_project', 'can_edit_project', 'owns_project', 'commit_forma_scene')
ORDER BY p.proname, identity_arguments;

SELECT '08_function_privileges' AS section, r.rolname AS role_name,
       p.proname AS function_name,
       pg_catalog.pg_get_function_identity_arguments(p.oid) AS identity_arguments,
       pg_catalog.has_function_privilege(r.oid, p.oid, 'EXECUTE') AS can_execute
FROM pg_catalog.pg_roles AS r
CROSS JOIN pg_catalog.pg_proc AS p
JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
WHERE r.rolname IN ('authenticated', 'anon', 'service_role')
  AND n.nspname = 'public' AND p.prokind = 'f'
  AND p.proname IN ('can_read_project', 'can_edit_project', 'owns_project', 'commit_forma_scene')
ORDER BY p.proname, identity_arguments, r.rolname;

-- 09. Storage: inspect ALL policies, not only names containing forma-projects.
-- A generic permissive policy can grant access; restrictive policies constrain it.
SELECT '09_storage_rls' AS section, c.relname AS table_name,
       c.relrowsecurity AS rls_enabled, c.relforcerowsecurity AS rls_forced
FROM pg_catalog.pg_class AS c
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'storage' AND c.relname IN ('objects', 'buckets');

SELECT '09_storage_policies' AS section, schemaname, tablename, policyname,
       permissive, roles, cmd, qual AS using_expression,
       with_check AS check_expression
FROM pg_catalog.pg_policies
WHERE schemaname = 'storage' AND tablename IN ('objects', 'buckets')
ORDER BY tablename, cmd, policyname;

-- JSON conversion avoids assuming optional Storage metadata columns exist.
SELECT '09_project_bucket' AS section,
       bucket->>'id' AS bucket_id, bucket->>'name' AS bucket_name,
       bucket->>'public' AS is_public,
       bucket->>'file_size_limit' AS file_size_limit,
       bucket->'allowed_mime_types' AS allowed_mime_types
FROM (SELECT pg_catalog.to_jsonb(b) AS bucket FROM storage.buckets AS b) AS buckets
WHERE bucket->>'id' = 'forma-projects';

-- 10. Migration tracking availability, without assuming a tracking table exists.
-- Local SQL files or manual SQL Editor runs do not prove tracking rows exist.
-- estimated_rows is catalog statistics, NOT an exact record count or applied list.
SELECT '10_migration_tracking' AS section,
       n.oid IS NOT NULL AS tracking_schema_exists,
       c.oid IS NOT NULL AS tracking_table_exists,
       n.nspname AS tracking_schema, c.relname AS tracking_table,
       c.reltuples AS estimated_rows,
       CASE WHEN c.oid IS NOT NULL
         THEN pg_catalog.has_table_privilege(current_user, c.oid, 'SELECT')
         ELSE false END AS execution_role_can_read,
       CASE WHEN c.oid IS NULL THEN 'Tracking table absent; applied migrations unknown'
         ELSE 'Tracking table present; row contents are not inspected by this script'
       END AS interpretation
FROM (SELECT 1 AS anchor) AS anchor
LEFT JOIN pg_catalog.pg_namespace AS n ON n.nspname = 'supabase_migrations'
LEFT JOIN pg_catalog.pg_class AS c
  ON c.relnamespace = n.oid AND c.relname = 'schema_migrations'
 AND c.relkind IN ('r', 'p');

SELECT '10_migration_metadata_columns' AS section, table_schema, table_name,
       ordinal_position, column_name, data_type
FROM information_schema.columns
WHERE table_schema = 'supabase_migrations'
ORDER BY table_name, ordinal_position;

-- 11. Non-internal triggers: identify extra behavior beyond the repository files.
SELECT '11_public_triggers' AS section, n.nspname AS table_schema,
       c.relname AS table_name, t.tgname AS trigger_name,
       t.tgenabled AS enabled_mode,
       pg_catalog.pg_get_triggerdef(t.oid, true) AS definition
FROM pg_catalog.pg_trigger AS t
JOIN pg_catalog.pg_class AS c ON c.oid = t.tgrelid
JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
WHERE n.nspname = 'public' AND NOT t.tgisinternal
ORDER BY c.relname, t.tgname;
