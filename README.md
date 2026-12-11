# FACE - Fabric Auto Configuration Engine

**Created by Claudio Alexander Valdez** · Built with Claude (Anthropic)

FACE turns a fabric design into ready-to-load Extreme Fabric Engine 9.4 switch
configurations and Site Engine onboarding files, and checks the design before
anything is generated. You describe the sites, VLANs, I-SIDs and switches once,
in the FACE Excel template or in the app, and FACE builds every L2 and L3 config
for the district.

Production: https://fabric-automation-project-production.up.railway.app
(sign-in required; customer accounts come from an invite link sent by an
Extreme Networks SE).

## What it does

**Start → Design → Review & Validate → Topology (optional) → Serials & Download**

- **Start** - design a new fabric, upload a FACE Excel file (the template can be
  downloaded in the app), try the sample, or open a project saved on your PC.
- **Design** - how the sites connect (one fabric, siloed or Fabric Extend),
  onboarding gateway and uplinks, ISP routing (static / OSPF / RIP / BGP),
  DHCP relay (one server set for the district or one per site), web-server
  password, wireless and camera environment, login banner, Segmented VRF.
- **Review & Validate** - I-SID, VLAN, subnet, management-address and DHCP
  checks. Errors block the download; warnings need one confirmation.
- **Topology** - an interactive diagram of the fabric with PDF export.
- **Serials & Download** - one package: a config per switch, the Site Engine
  config template and onboarding CSV, plus mgmt.csv and a serials CSV when
  serial numbers are entered.

Anything FACE can't fill in (an uplink without an IP, a site without a DHCP
server) is left out of the config with a `#` comment listing the commands to
add later.

A command builder (header toolbar) produces one-off commands for running
switches: SNMP, adding or removing a VLAN, ports, core pair, verify pack.

## Data handling

Excel files are read in memory and not stored. Projects and generated
configs stay on the user's PC. The server's database holds only accounts,
invites and an activity log - never network data. See [SECURITY.md](SECURITY.md).

## Running it locally

Requires Node.js 18+.

```
npm install
cd frontend && npm install && cd ..
npm run dev                    # API on http://localhost:3001
cd frontend && npm run dev     # app on http://localhost:3000 (proxies /api), hot reload
```

Copy `.env.example` to `.env` first (`VALID_USERS`, `JWT_SECRET`, ...).
To run it the way production does (one server for app and API), build the
frontend (`npm run build` in `frontend/`) and start the backend with
`NODE_ENV=production`.

## Releasing

Every push to `main` is a production release (Railway deploys it
automatically). The rules are in [CLAUDE.md](CLAUDE.md); in short:

1. Build and verify locally; the owner approves each release.
2. `npm run check` must pass. It regenerates every config, Site Engine
   file, CSV, parse and validator result and compares them with what is
   live, builds the frontend and tests the server in production mode. The
   pre-push hook runs it (`git config core.hooksPath .githooks`).
3. Tag the live commit `vX.Y-stable`, stamp the version
   (`vX.Y (VYYMMDDseq)`) in `frontend/src/App.jsx` and
   `frontend/src/pages/Login.jsx`, then push.

Railway setup: [RAILWAY_SETUP_STEPS.md](RAILWAY_SETUP_STEPS.md). Release
history: the git log and the `vX.Y-stable` tags. Early design documents
(August 2026) are archived in [docs/history](docs/history/).

## Project layout

```
backend/
  server.js                 Express app, security headers, rate limits
  routes/                   upload, template, generate, validate, auth, accounts
  services/
    excelParser.js          Excel -> switches
    configGenerator.js      L2 / L3 Fabric Engine configs
    siteEngineTemplate.js   Site Engine config template + CSV
    fabricValidator.js      design checks
    attribution.js          creator / copyright wording for generated files
frontend/src/
  pages/                    the workflow steps
  components/               Help, command builder, validation, ...
  utils/about.js            creator / copyright wording shown in the app
scripts/check.mjs           release check (npm run check)
```

## Authors and license

FACE was conceived, designed and tested by **Claudio Alexander Valdez**, and its
code was written with Claude (Anthropic) as an AI pair-programmer. See
[AUTHORS.md](AUTHORS.md).

Copyright (c) 2026 Claudio Alexander Valdez. All rights reserved - see
[LICENSE](LICENSE). The source being publicly viewable does not grant a license
to use or copy it.
