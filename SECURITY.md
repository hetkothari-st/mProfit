# Security

## Reporting a vulnerability

Email **admin.everypaisa@gmail.com** with steps to
reproduce. Please don't open a public issue. We aim to acknowledge within 2
business days and to fix critical issues within 7 days.

## How user data is protected

| Layer | What |
|---|---|
| Tenant isolation | Postgres row-level security on every user-scoped table. The API connects as `portfolioos_app` (NOSUPERUSER, NOBYPASSRLS); production refuses to boot on a role that bypasses RLS. |
| Identifiers at rest | PAN, vehicle plate and engine number, bank/loan account numbers, CIF, policy numbers and tenant contacts are AES-256-GCM ciphertext (`APP_ENCRYPTION_KEY`), with keyed fingerprints for lookups. Plaintext copies are cleared once `PII_BACKFILL_CLEAR_PLAINTEXT=true`. |
| Files at rest | Vault documents are sealed with a per-user data key (`lib/userKeys.ts`), itself wrapped by a key derived from `APP_ENCRYPTION_KEY`. |
| Third-party secrets | Broker keys and tokens, mailbox passwords and OAuth tokens are encrypted under `SECRETS_KEY`. |
| Transport and browser | HTTPS with HSTS; exact-origin CORS; enforced CSP on the web app; `CSP: sandbox` on every API response. |
| Logs | Credentials, identifiers and URL tokens are redacted before logging. |
| LLM calls | Typed PII is redacted before anything is sent to Anthropic; zero retention must be enabled on the account (`ANTHROPIC_ZERO_RETENTION_CONFIRMED`). |

## Keys and secrets

Production secrets live in Railway service variables, never in the repo.

| Secret | Losing it means | Keep a copy |
|---|---|---|
| `APP_ENCRYPTION_KEY` | Every encrypted identifier and every vault file is **unrecoverable**. | Password manager, offline. Required before setting `PII_BACKFILL_CLEAR_PLAINTEXT=true`. |
| `SECRETS_KEY` | Users must reconnect brokers and mailboxes. | Password manager. |
| `JWT_SECRET` | Everyone is signed out (no data loss). | Optional. |
| `BACKUP_PASSPHRASE` | Backups can't be opened. | Password manager, **not** next to the backups. |
| `ONLYOFFICE_JWT_SECRET` | Document editing stops until both services share a new one. | Optional. |

**Rotation.** `JWT_SECRET`: replace it; everyone signs in again.

`APP_ENCRYPTION_KEY` and `SECRETS_KEY` rotate the same way, without downtime:

1. Set `APP_ENCRYPTION_KEY_PREVIOUS` (or `SECRETS_KEY_PREVIOUS`) to the
   current value, and set `APP_ENCRYPTION_KEY` (or `SECRETS_KEY`) to a new one.
   Back up the new key first. Deploy.
2. Reads keep working the whole time: decryption tries the new key, then the
   previous one. On boot a job moves everything:
   - `APP_ENCRYPTION_KEY`: re-encrypts every identifier, recomputes every
     lookup fingerprint, and re-wraps every per-user data key. Vault files
     themselves don't change. Logged as `[keys] APP_ENCRYPTION_KEY rotation pass`.
   - `SECRETS_KEY`: re-encrypts every stored third-party secret.
3. Check the log. `failed` must be 0; `failures` names any row that opens under
   neither key. Redeploy once more: the second pass should move nothing.
4. Remove the `*_PREVIOUS` variable and deploy.

Between steps 1 and 2 finishing (seconds), a lookup by fingerprint (vehicle
duplicate check, premium-email policy matching) can miss a row that hasn't been
recomputed yet. Rotate off-peak.

## Backups and restore

Scripts: `portfolioos/scripts/db-backup.sh` and `portfolioos/scripts/db-restore-verify.sh`.
They need Docker and OpenSSL; Postgres tools run from the official image
(`PG_IMAGE`, default `postgres:17`, which must be at least the server's
version).

**Take a backup.** Use the owner connection (`DIRECT_URL`), not the app role,
or RLS hides rows from the dump:

```bash
export DATABASE_URL='<production owner connection string>'
export BACKUP_PASSPHRASE='<from the password manager>'
portfolioos/scripts/db-backup.sh ./backups
```

This writes `everypaisa-<UTC>.dump.enc` plus a `.sha256`. The dump is
encrypted before it reaches disk. Store it off Railway (e.g. an encrypted
drive or private bucket) and keep at least the last 7 daily and 4 weekly.

**Verify a restore (quarterly).**

```bash
BACKUP_PASSPHRASE=... portfolioos/scripts/db-restore-verify.sh backups/everypaisa-<UTC>.dump.enc "$DATABASE_URL"
```

This checks the checksum, decrypts straight into a throwaway Postgres
container, restores, compares every table's row count with the source, and
removes the container. Rows written after the backup show up as differences.
Last verified on 2026-11-30 against a local database (backup, checksum,
decrypt, restore, row counts): 199 tables and 6,168 rows, all counts matched.
**Production restore drill:** not yet run. The production database's public
proxy was closed on 2026-11-30, so it could not be dumped from outside Railway;
enable the proxy (or run the script from inside Railway), then record the date
and result here.

**Real restore.** Restore into a new database, point `DATABASE_URL` and
`DIRECT_URL` at it, then re-create the `portfolioos_app` role and grants (the
dump omits ownership and ACLs). `APP_ENCRYPTION_KEY` must be the same value as
when the backup was taken.

## If the server or a secret is compromised

1. **Contain.** Rotate the Railway project tokens and the DB password. Set
   `JWT_SECRET` to a new value (signs everyone out).
2. **Revoke third-party access.**
   - Gmail: in Google Cloud Console, reset the OAuth client secret. That
     invalidates every refresh token issued to the app. Then clear
     `MailboxAccount` tokens so users reconnect.
   - Brokers and Account Aggregator: revoke the app's keys in each broker's
     developer console and in Finvu.
3. **Assess.** Use `AuditLog` (append-only for users) for PII reveals,
   exports, logins and managed-profile access. Also check Railway deploy logs.
4. **Notify.** Under the DPDP Act, notify the Data Protection Board and the
   affected users without delay, with what happened, which data, and what
   users should do.
5. **Recover.** Restore from the last verified backup if data was altered.
   If an encryption key may have leaked, rotate it (see Rotation).
