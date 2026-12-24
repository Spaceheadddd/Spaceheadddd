# Growth Engine

The multi-tenant engine that captures leads, replies instantly, follows up, and connects to any app. The full design and the list of open-source tools are in [DESIGN.md](DESIGN.md).

## Run
```bash
npm install
ADMIN_TOKEN=change-me npm start          # http://localhost:8787
npm test                                  # end-to-end test (12 checks)
```
Optional: `SMTP_URL=smtp://user:pass@smtp-relay.brevo.com:587`, `MAIL_FROM`, `PUBLIC_URL` (for unsubscribe links), `DB_FILE`. Without `SMTP_URL`, emails are stored in the `messages` table and not sent.

## Add a client
Copy `tenants/demo-physio.yaml`, change it and restart. Rulebooks are checked on load.

## Connect an app
1. `POST /admin/tenants/<tenant>/keys` with `authorization: Bearer $ADMIN_TOKEN` returns a `ge_...` key.
2. In the app: `createClient({ url, key }).track("user.signed_up", { email })` (see `sdk/engine.js`).
3. Optional: `subscribe(url)` to receive signed webhooks (`lead.captured`, `contact.state_changed`, `message.sent`). Check them with `verifyWebhook(secret, body, signature)`.

| Endpoint | Purpose |
|---|---|
| `POST /f/:tenant` | Public form / QR capture (no key) |
| `POST /v1/events` | Send any event from an app |
| `GET /v1/contacts`, `GET/DELETE /v1/contacts/:id` | Read contacts, history, delete on request |
| `POST /v1/webhooks` | Register a webhook |
| `GET /v1/stats` | Counts by state, source, messages, jobs |
| `GET /u/:tenant/:contact` | Unsubscribe |
