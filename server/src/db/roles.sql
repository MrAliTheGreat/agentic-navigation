-- One-time setup, run as the Postgres superuser from the repo root:
--     sudo -u postgres psql -f server/src/db/roles.sql
-- It asks for two passwords. Use letters and digits only, so they can go into URLs unchanged.
--
-- hariat_owner owns the databases and runs migrations, so it can change the schema.
-- hariat_app is what the server connects as. It can only read and write rows.
--
-- To start over: DROP DATABASE hariat; DROP DATABASE hariat_test; DROP ROLE hariat_app; DROP ROLE hariat_owner;

\set ON_ERROR_STOP on

\if :{?owner_password}
\else
    \prompt 'Password for hariat_owner: ' owner_password
\endif
\if :{?app_password}
\else
    \prompt 'Password for hariat_app: ' app_password
\endif

CREATE ROLE hariat_owner LOGIN PASSWORD :'owner_password';
CREATE ROLE hariat_app LOGIN PASSWORD :'app_password';

-- hariat is for development; hariat_test is for the automated tests, which delete data freely.
CREATE DATABASE hariat OWNER hariat_owner;
CREATE DATABASE hariat_test OWNER hariat_owner;

\connect hariat
REVOKE ALL ON DATABASE hariat FROM PUBLIC;
GRANT CONNECT ON DATABASE hariat TO hariat_app;
GRANT USAGE ON SCHEMA public TO hariat_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hariat_owner IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hariat_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hariat_owner IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO hariat_app;

\connect hariat_test
REVOKE ALL ON DATABASE hariat_test FROM PUBLIC;
GRANT CONNECT ON DATABASE hariat_test TO hariat_app;
GRANT USAGE ON SCHEMA public TO hariat_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hariat_owner IN SCHEMA public
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO hariat_app;
ALTER DEFAULT PRIVILEGES FOR ROLE hariat_owner IN SCHEMA public
    GRANT USAGE, SELECT ON SEQUENCES TO hariat_app;
