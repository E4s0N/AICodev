# AICodev Connect setup

Deployment and client configuration for AICodev Connect. See [AICodev Connect](../internals/06_aicodev-connect.md) for trust boundaries and [infra/relay/README.md](../../infra/relay/README.md#deployment) for relay provisioning.

## Public application configuration

AICodev Connect is disabled in a fresh clone. Copy `.env.example` to `.env` for production, or set these public identifiers in `.env` / `.env.local` (process env > `.env.local` > `.env`):

```dotenv
AICODEV_CLERK_PUBLISHABLE_KEY=<publishable key>
AICODEV_CLERK_JWT_TEMPLATE=<JWT template name>
AICODEV_CLERK_CLI_OAUTH_CLIENT_ID=<public OAuth application client ID>
AICODEV_RELAY_URL=https://relay.example.com
```

`CLERK_SECRET_KEY` belongs only in relay secrets, never in client config. Client and bundled-server builds embed these values at build time; EAS preview/production environments need the publishable key, JWT template, and relay URL.

## Clerk setup

### CLI OAuth application

Create a public OAuth application in Clerk (authorization code + PKCE):

1. Redirect URI: `http://127.0.0.1:34338/callback`
2. Scopes: `openid`, `profile`, `email`, `offline_access`
3. Enable **Device authorization grant** (required for headless/SSH login; Clerk enables it per account on request).
4. Set `AICODEV_CLERK_CLI_OAUTH_CLIENT_ID` to its public client ID.

### JWT template

Create a Clerk JWT template named `aicodev-relay` with `{ "aud": "aicodev-relay" }`. Set `AICODEV_CLERK_JWT_TEMPLATE=aicodev-relay` on clients and `CLERK_JWT_AUDIENCE=aicodev-relay` on the relay.

### Desktop OAuth redirects

Enable Clerk's Native API, add `aicodev-dev://app/` and `aicodev://app/` to the SSO redirect allowlist, and add `aicodev-dev://app` and `aicodev://app` to `allowed_origins` via `PATCH https://api.clerk.com/v1/instance` (preserving existing entries).

### Android native sign-in redirects

In Clerk **Native applications > Allowlist for mobile SSO redirect**, allow each variant's callback:

| Variant     | Callback                                     |
| ----------- | -------------------------------------------- |
| Development | `clerk://cn.aicodev.mobile.dev.callback`     |
| Preview     | `clerk://cn.aicodev.mobile.preview.callback` |
| Production  | `clerk://cn.aicodev.mobile.callback`         |

### Restricting sign-ups

Use Clerk's allowlist or Restricted mode for new sign-ups (an enabled empty allowlist blocks all sign-ups). Ban the account in Clerk to revoke existing sessions.

### Account deletion webhook

Under Clerk **Webhooks**, add an endpoint at `https://<relay domain>/v1/webhooks/clerk` subscribed to `user.deleted`, and set its signing secret as `CLERK_WEBHOOK_SIGNING_SECRET` on the relay. Deleting a user in Clerk then records the deletion, and the relay's five-minute cron tears down their managed tunnels and deletes their relay rows, retrying until a pass succeeds after the user's relay tokens have expired. Each deletion is a row in `relay_account_deletions`: pending while `completed_at` is null (`attempts` climbing means it keeps failing), then kept as the record of which account was deleted and when. Before restoring the relay database from a backup, export `relay_account_deletions`: the backup may predate some requests. After the restore, insert the exported rows that are missing, then set `completed_at` back to null on every row so the restored data is deleted again. Without the secret the route answers 404.

Each deletion whose `user.deleted` event carries the user's primary email address gets a notice once it completes, saying the account's data will be gone within 30 days. The address is kept in `notify_email` only until then. The relay sends through Cloudflare Email Sending from `noreply@mail.<RELAY_API_ZONE_NAME>`. The `prod` stage creates that sending subdomain, and every other stage sends from it, so those stages can send only after `prod` has deployed it. A notice that keeps failing is retried on each sweep and given up after a day; `notify_email` is cleared either way.

## Android FCM push setup

The relay sends Android push notifications directly via FCM HTTP v1 (no Expo Push account required):

1. Register each Android package (`cn.aicodev.mobile.{dev,preview}` / `cn.aicodev.mobile`) in Firebase and download `google-services.json`.
2. Pass `AICODEV_ANDROID_GOOGLE_SERVICES_FILE=/abs/path/google-services.json` when prebuilding/building locally or as an EAS file variable (available to fingerprint generation as well).
3. Enable the FCM API and store the Firebase service-account JSON only in the relay's `FCM_SERVICE_ACCOUNT` secret (never in EAS app env or the repo). Set `APNS_ENABLED=false` for an Android-only relay stage.
4. For local smoke/watch verification without deploying a relay, use `vp run push:android:smoke` and `vp run push:android:watch` from `infra/relay`.

## Desktop passkeys

For a signed macOS build (`cn.aicodev.desktop`):

1. Create an explicit macOS App ID with **Associated Domains** and a matching distribution provisioning profile.
2. In Clerk Native API settings, add an iOS app with the same Apple Team ID and bundle ID, and verify `https://<frontend-api>/.well-known/apple-app-site-association` includes `<TEAM_ID>.cn.aicodev.desktop`.
3. Configure signing per [Apple signing and notarization](./03_release.md#apple-signing-and-notarization-macos). Local signed builds use `AICODEV_APPLE_TEAM_ID`, `AICODEV_MACOS_PROVISIONING_PROFILE`, and optionally `AICODEV_CLERK_PASSKEY_RP_DOMAINS`. Bump the build version after changing Associated Domains so macOS refreshes cached Shared Web Credentials.

Unsigned `dev:desktop` cannot exercise passkeys. For renderer HMR with passkeys, launch an installed signed build against `vp run dev:web`:

```sh
VITE_DEV_SERVER_URL=http://127.0.0.1:5733 AICODEV_PORT=13773 \
  "/Applications/AICodev (Alpha).app/Contents/MacOS/AICodev (Alpha)"
```

## Optional Coturn for mobile window preview

The environment server sends WebRTC settings over the existing authenticated preview connection. The mobile viewer gets credentials after desktop approval. Control events stay on that connection. Video uses ICE directly between peers or through Coturn. No Worker deployment change is required.

### Deploy Coturn

On a dedicated Linux host with a public IP, install Coturn (for example, `sudo apt install coturn` on Debian). Point a DNS record directly at that host. Generate a secret with `openssl rand -hex 32` and put the same value in both configurations below. Keep clocks synchronized. Protect the files with service-account-only read access.

Example `/etc/turnserver.conf` for a public IPv4 host

```ini
realm=turn.example.net
listening-port=3478
min-port=49160
max-port=49260
fingerprint
use-auth-secret
static-auth-secret=REPLACE_WITH_GENERATED_SECRET
no-cli
no-multicast-peers
no-tls
no-dtls
user-quota=12
total-quota=96
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=100.64.0.0-100.127.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
denied-peer-ip=fe80::-febf:ffff:ffff:ffff:ffff:ffff:ffff:ffff
```

Restrict egress to prevent access to internal services and metadata endpoints. Leave loopback peers disabled. Adjust quotas, port range and bandwidth limits to your capacity. Allow inbound UDP and TCP 3478 plus UDP 49160–49260 for relayed traffic, including when clients use TCP. Behind one-to-one NAT, configure `external-ip=PUBLIC_IP/PRIVATE_IP` and forward the same ports without remapping. Start or restart the configured service with `sudo systemctl restart coturn` and check `sudo systemctl status coturn`.

For TURN over TLS, remove `no-tls`, set `cert` and `pkey` to readable certificate chain and key paths, open TCP 5349 and add `turns:turn.example.net:5349?transport=tcp` to the environment configuration. See [Coturn configuration](https://github.com/coturn/coturn/blob/master/examples/etc/turnserver.conf).

### Configure each environment

In the desktop app, open **Settings → Environments → Video relay**. Enter one server URL per line and the Coturn shared secret. Leave the password field blank to retain the stored secret. Save before testing. The test checks candidate gathering only. Verify video on a real call.

In mobile preview, tap the network indicator to switch between the desktop default, preferred direct, direct only and relay only. Switching requests a new preview and may restart an automatically launched project. The override lasts until you leave the viewer.

Create `secrets/window-preview-ice.json` under the server state directory (normally `~/.aicodev/userdata`, or `~/.aicodev/dev` for a default development server). Keep it out of repositories, client builds and public environment variables.

```json
{
  "urls": [
    "stun:turn.example.net:3478",
    "turn:turn.example.net:3478?transport=udp",
    "turn:turn.example.net:3478?transport=tcp"
  ],
  "sharedSecret": "REPLACE_WITH_GENERATED_SECRET",
  "enabled": true,
  "policy": "auto"
}
```

New sessions read this file. Use up to eight URLs and a shared secret of at least 32 characters for TURN. For STUN alone omit the secret and TURN URLs. Without the file, preview uses local candidates only. Invalid configuration can block new previews. Check the environment log for `Cannot load secrets/window-preview-ice.json`.

ICE gathers candidates together and prefers a working direct route. TURN allocations can appear even on direct calls. To verify relaying, temporarily set `policy` to `"relay"`, open a new preview, interact with the window and check Coturn peer byte counts after closing. Restore `"auto"` for automatic selection. Use `"direct"` to omit TURN. Legacy `relayOnly` is read as a default when `policy` is absent. Mobile viewers can override the default, so it cannot enforce a privacy restriction. Removing the file restores local-only behavior for new sessions. Upgrade both endpoints before relying on relay-only behavior. Temporary credentials can be reused until expiry even after a preview closes.
