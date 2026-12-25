# A Hono service in production in orca

> Historical source reading for [Orca](https://github.com/stablyai/orca), written for an earlier research project. The dates, source paths, and measurements below refer to the original reading, not a new check; Rill has not repeated them. The design described is the earlier project's, not a Rill requirement.

> How orca's relay is laid out as one Hono 4 service: where its routes are registered, its middleware, how a request is authenticated and how an error is answered, how configuration is read, how the process is started, and how it is tested — then what of that fits a control plane that runs on one host under systemd and what does not. Read in the clone on 2026-11-28 at the latest head; paths are relative to the root of the `orca` repository. The design this serves is in the earlier project's architecture document, "Control plane".

## What the earlier project uses

**One package, one app factory.** `cloud/apps/relay` is the package `@orca-cloud/relay`. `cloud/apps/relay/src/index.ts` is the entry point; `cloud/apps/relay/src/relay-server.ts` composes the HTTP server and the WebSocket servers; `cloud/apps/relay/src/app.ts` exports `createRelayApp(config, operations)` and registers every HTTP route inside it. There is no route file per domain: `/health`, `/ready`, `/v1/regions`, `/v1/assign` and `/v1/resolve` are registered directly, the `/v1/admin/*` routes follow, and two groups are added by helper functions (`registerCellSeatFeedRoute`, `registerCellReserveRoutes`). The server is built with `createAdaptorServer({ fetch })` from `@hono/node-server`; WebSocket upgrades are handled on the same Node server by an `upgrade` listener and two `ws` servers, so the HTTP app and the socket path start and stop together.

**Middleware is two `app.use` calls.** One applies `bodyLimit` to every path, using `RELAY_PROTOCOL_LIMITS.maxHttpBodyBytes` (4 KiB) and answering 413 `request_too_large`; the cell-reserve paths are skipped because their bodies are streamed. The other covers `/v1/admin/*`: it reads the bearer, verifies it as an admin token, then verifies it again against the request path; three paths (`/v1/admin/cell-heartbeat`, `/v1/admin/cell-rehome-status`, `/v1/admin/cell-seats`) skip the check because their own route verifies a narrower identity.

**Authentication has two schemes and one shape.** A host-control HTTP request (`/v1/assign`, `/v1/resolve`) sends a bearer JWT. `createRelayTokenVerifier` verifies it with `jose` against the configured JWKS, ES256 only, with the configured issuer and audience, then parses the claims with a zod schema that requires `sub`, `prof`, a 16-character `relayHostId`, `purpose: "host-control"`, and `exp`. `/v1/assign` also rejects a body whose `relayHostId` differs from the token's. An admin request sends a Google service-account JWT: RS256, a Google issuer, the configured admin audience, `email_verified`, and one of six configured service-account emails. Each identity carries an allow-list of routes (`RELAY_MONITOR_ADMIN_ROUTES`, `RELAY_FENCE_ADMIN_ROUTES`, and so on in `authentication/admin-token-verifier.ts`); only `deploy` may reach every `/v1/admin/` path. A separate runtime verifier serves the cell heartbeat.

**Errors are answered per route as JSON.** A failure is `context.json({ error: "<code>" }, status)`: `invalid_token` 401, `invalid_request` 400, `request_too_large` 413, `host_identity_mismatch` 403, `director_only` 404 when a cell receives a director route. A transient database failure is a retry: 503 with `assignments_temporarily_unavailable` or `database_temporarily_unavailable` and a `Retry-After` header. `operationError` turns a caught value into its message, or `operation_failed`. The app registers no `onError` or `notFound` handler, so an uncaught throw is answered by Hono's default error response.

**Configuration is parsed once, before the port opens.** `loadRelayConfig(env = process.env)` parses one zod object, `EnvSchema`, in `cloud/apps/relay/src/config.ts`. Required values include `ORCA_RELAY_PUBLIC_URL`, `ORCA_RELAY_CELL_URL`, `ORCA_RELAY_AUTH_ISSUER`, `ORCA_RELAY_JWKS_URL`, `ORCA_RELAY_ASSIGNMENT_SIGNING_KEY` (at least 32 bytes), `ORCA_RELAY_ADMIN_AUDIENCE` and `ORCA_RELAY_DEPLOY_SERVICE_ACCOUNT`; `PORT` defaults to 8080 and the rest default or are optional. The function then applies cross-field checks — admin service accounts must be distinct, a rehome identity and its audience must be configured together, a connection hard cap and an unobserved bound must be configured together, admission concurrency must leave database-pool headroom, and cell ids must be unique — and returns one `RelayConfig` object.

**The process is one Node program.** `cloud/apps/relay/src/index.ts` runs at module top level: load the config, open the database at boot, reconcile cell admission, build the server, start the background timers, observability and heartbeat, then `server.listen(config.port)`. `cloud/apps/relay/Dockerfile` builds `relay-contract`, `postgres-schema` and the relay, then starts it as `node apps/relay/dist/index.js` under the non-root `node` user with `PORT=8080`. On SIGTERM or SIGINT the process stops its timers and feeds, drains sessions, closes the server, waits up to 9 seconds for the database pool to settle, closes the database and exits, with a 10-second exit backstop and a 5-second socket destroy.

**Tests run twice over one suite.** `cloud/apps/relay/package.json` runs `node --import tsx --conditions=orca-source ../../dev/scripts/run-relay-tests.mjs`, which runs Vitest as two projects: `relay` for the SQLite-backed tests and `relay-postgres` for the files that mention `ORCA_RELAY_TEST_POSTGRES_URL`, run serially. `vitest.config.ts` makes the same split. `cloud/package.json` builds the packages and runs every workspace's tests, the relay last. `.github/workflows/cloud-verify.yml` triggers on changes under `cloud/` (and a few related paths): a secret scan, `pnpm build` and `pnpm typecheck`, a container build whose runtime is smoke-imported as a non-root user, and `pnpm test` with a disposable Postgres service and `ORCA_RELAY_TEST_POSTGRES_URL` set. The contract package carries its own test.

### What fits the earlier project's control plane, and what does not

| Fits | Why |
|:--|:--|
| One Hono 4 app built by one factory | The earlier project's control plane is one Hono 4 service and one public entry; routes can be registered in one place |
| Node with `@hono/node-server` | The earlier project runs the service as a Node process on the host; systemd replaces the container's `CMD` |
| Configuration parsed once, with cross-field checks | A bad environment fails before the port opens, and a check is not repeated per request |
| JSON error bodies with a status, and `Retry-After` for a retryable failure | The envelope the earlier project's clients can rely on |
| `health` and `ready` endpoints | systemd and the load balancer have one answer to ask |
| SIGTERM shutdown with a bounded wait | `systemctl restart` finishes instead of killing the process |
| Tests split by database, with the database-gated files serialised | The earlier project has SQLite in the control plane and no second database yet |

| Does not fit | Why |
|:--|:--|
| The director/cell role split (`ORCA_RELAY_ROLE`), cells, admission budgets and fencing | That is the relay's own transport, which belongs to Phase 2 of the earlier project |
| The WebSocket upgrade, connection ledger, and splice forwarder | Also the transport; the earlier project's gateway speaks over a versioned protocol to the control plane |
| Google Cloud Run/GCE metadata and Google IAM service-account JWTs for admin access | The earlier project's host and its admin authentication are not designed around Google identity |
| PostgreSQL via `pg` | The earlier project's control plane owns one SQLite file, and only it writes |
| Relay assignment and credential tables | The earlier project's schema comes from its own function tables, behind a tenant-scoped data-access layer (the earlier project's architecture document, "Data and tenant isolation") |
| A thin middleware set with no request context | The earlier project's tenant middleware, request context and error envelope are hand-built |

## Where it is in orca

| Path | What it holds |
|:--|:--|
| `cloud/README.md` | The relay's place in the workspace, the packages, and local development |
| `cloud/apps/relay/src/index.ts` | The entry point: config, database, server, timers, `listen`, and shutdown |
| `cloud/apps/relay/src/relay-server.ts` | The adapter server, the two WebSocket servers, the upgrade listener, and the app's dependencies |
| `cloud/apps/relay/src/app.ts` | `createRelayApp`: every HTTP route, the body limit, the admin guard, and the error answers |
| `cloud/apps/relay/src/config.ts` | `EnvSchema` and `loadRelayConfig`, with the cross-field checks |
| `cloud/apps/relay/src/authentication/relay-token-verifier.ts` | The host-control token: JWKS, ES256, issuer, audience, claims |
| `cloud/apps/relay/src/authentication/admin-token-verifier.ts` | The admin identities and their route allow-lists |
| `cloud/apps/relay/src/authentication/stale-if-error-jwks.ts` | A cached key set that keeps answering when the JWKS endpoint fails |
| `cloud/apps/relay/Dockerfile` | The build and the non-root runtime start |
| `cloud/apps/relay/vitest.config.ts` | The `relay` and `relay-postgres` projects |
| `cloud/dev/scripts/run-relay-tests.mjs` | The runner that runs both projects |
| `.github/workflows/cloud-verify.yml` | Build, typecheck, container smoke test, and the Postgres-backed test run |

## How we know it holds

Read in orca's source on 2026-11-28: `app.ts`, `index.ts`, `config.ts`, `relay-server.ts`, the two verifiers, the Dockerfile, the Vitest configuration, the test runner, and `cloud-verify.yml`. orca's own tests and CI were not run here, because the clone carries no installed dependencies; the commands and their CI wiring are named above and were read, not executed.
