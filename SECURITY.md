# Security Policy

## Reporting a Vulnerability

If you discover a security vulnerability in InDocument (such as multi-tenant isolation bypass, auth/session flaws, SQL/prompt injection, or secret exposure), **please do not open a public GitHub issue**.

Instead, please report it privately via GitHub's **Private Vulnerability Reporting** ("Security" tab → "Report a vulnerability"), or email **security@hardworkman.com** (also reachable via [hardworkman.com](https://hardworkman.com)).

Please include:
- A clear description of the vulnerability and potential impact
- Steps to reproduce or a minimal proof of concept
- Any suggested fix if you have one

We aim to acknowledge reports within 72 hours and coordinate a fix before public disclosure.

## Deployment Security Checklist

Before exposing a self-hosted instance to the internet:
- Ensure `DEMO_AUTH_ENABLED=false`
- Generate strong random values (`openssl rand -base64 32`) for `AUTH_SECRET`, `DB_PASSWORD`, and `CRON_SECRET`
- Do not commit `.env`, `.backup-key`, or real invoice photos containing personal data
- Keep `E2E_TEST_AUTH` unset in production (the `/api/e2e-only/*` routes are also hard-disabled when `NODE_ENV=production`)
