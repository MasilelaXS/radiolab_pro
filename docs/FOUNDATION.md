# Application foundation

## Scope and completion gate

- npm workspaces for apps and packages, strict TypeScript, pinned compiler with npm v3 lockfile.
- Node 22/npm 10 runtime policy and cross-platform commands.
- Local application host with validated port, timezone and absolute data directory.
- Versioned read-only health API; UI reflects actual service state.
- Graceful process shutdown and startup diagnostics.
- Explicit static routes, loopback-only binding, Host header validation, CSP, no public media or credential routes.
- Minimal responsive startup screen, semantic colour tokens and keyboard focus.
- Source hygiene, JSON and JavaScript syntax checks plus strict TypeScript compiler checks (not a full ESLint rule suite).
- GitHub Actions workflow for Windows and Linux clean installation and checks.
- Existing scheduler and playlist packages retained without modification.

## Verification status at initial foundation commit

Locally, Node 22.16.0/npm 10.9.2 and installed TypeScript 5.8.3: strict typecheck, build, syntax and hygiene checks, 12/12 tests, and real HTTP startup and SIGTERM shutdown passed on Linux. npm accepted the lockfile in offline package-lock-only mode. A fresh npm ci and Windows execution require network-enabled CI or a Windows machine; this environment cannot reach the registry directly. Do not mark the foundation release verified until both CI matrix jobs pass.

## Runtime boundary

The startup page is a dependency-free browser shell, not the final React management UI. No Electron dependency or Windows installer is needed yet. It is a client of /api/v1/health and does not own broadcast state. Introduce the React interface during management development and desktop packaging during release work. The small Node bootstrap uses native ESM JavaScript; domain packages remain strict TypeScript.

The foundation host is read-only and local-only. Remote management requires authenticated access, TLS or a secure private network, authorization and audit logging. Do not expose this build to a network.

## Development rule

Finish and verify one phase before expanding the next. Intelligent radio automation is the next phase only after foundation acceptance. Existing scheduler and rotation tests form regression coverage; do not treat those modules as the complete automation engine.
