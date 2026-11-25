-- Provider tokens are not read after sign-in. Keep the columns; store null.
UPDATE "account" SET access_token = NULL, refresh_token = NULL, id_token = NULL;
