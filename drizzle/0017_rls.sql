/*
Run the following command to set the password for glossamer_app after running
`npm run db:migrate` for this migration:

(
  set -a
  source .env.local
  set +a
  psql "$DATABASE_URL_UNPOOLED" -v ON_ERROR_STOP=1 <<'SQL'
\getenv pw GLOSSAMER_APP_PASSWORD
ALTER ROLE glossamer_app PASSWORD :'pw';
SQL
)
*/

CREATE ROLE glossamer_app LOGIN NOINHERIT;

GRANT USAGE ON SCHEMA public TO glossamer_app;

GRANT SELECT, INSERT, UPDATE, DELETE ON
  texts, lookups, contexts, preferences,
  "user", session, account, verification
TO glossamer_app;

ALTER TABLE texts ENABLE ROW LEVEL SECURITY;
ALTER TABLE texts FORCE ROW LEVEL SECURITY;

ALTER TABLE lookups ENABLE ROW LEVEL SECURITY;
ALTER TABLE lookups FORCE ROW LEVEL SECURITY;

ALTER TABLE contexts ENABLE ROW LEVEL SECURITY;
ALTER TABLE contexts FORCE ROW LEVEL SECURITY;

ALTER TABLE preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE preferences FORCE ROW LEVEL SECURITY;

CREATE POLICY texts_user ON texts
  USING (user_id = current_setting('glossamer.user_id', false))
  WITH CHECK (user_id = current_setting('glossamer.user_id', false));

CREATE POLICY lookups_user ON lookups
  USING (user_id = current_setting('glossamer.user_id', false))
  WITH CHECK (user_id = current_setting('glossamer.user_id', false));

CREATE POLICY contexts_user ON contexts
  USING (user_id = current_setting('glossamer.user_id', false))
  WITH CHECK (user_id = current_setting('glossamer.user_id', false));

CREATE POLICY preferences_user ON preferences
  USING (user_id = current_setting('glossamer.user_id', false))
  WITH CHECK (user_id = current_setting('glossamer.user_id', false));

