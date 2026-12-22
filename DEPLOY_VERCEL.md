# Deploying elimuNest to Vercel

## 1. Generate secrets

```bash
node scripts/generate-secrets.mjs
```

Store the output in a password manager. Never commit it.

## 2. Add environment variables

In Vercel: **Project → Settings → Environment Variables** (Production, and Preview if used).

| Variable | Needed for | Rule |
|---|---|---|
| `AUTH_SESSION_SECRET` | Any API call | At least 32 characters. Keep an existing value. |
| `FIELD_ENCRYPTION_KEY` | Any API call | 64-character hex, or at least 32 characters |
| `DEVELOPER_BOOTSTRAP_PASSWORD` | Creating `developer@elimunest.platform` | At least 10 characters, letters and numbers |
| `KV_REST_API_URL`, `KV_REST_API_TOKEN` | Keeping data | Add Upstash Redis from the **Storage** tab |
| `TURNSTILE_SECRET_KEY`, `VITE_TURNSTILE_SITE_KEY` | School registration | From Cloudflare Turnstile |

`FIRST_RUN_SETUP_TOKEN` is an alternative to `DEVELOPER_BOOTSTRAP_PASSWORD`: it lets you
create the developer account from the app's first-run screen.

Without Redis, data is kept in `/tmp` and **will be lost**.

## 3. Redeploy

**Deployments → ⋯ → Redeploy**. Variable changes do not affect existing deployments.

## 4. Check

Open `/api/health`. Expect `"ready": true` and `"persistentStorage": true`.

## Changing the encryption key

Put the old key in `FIELD_ENCRYPTION_PREVIOUS_KEYS` before setting a new
`FIELD_ENCRYPTION_KEY`. A lost key means the encrypted data cannot be read.
