# Authors

## Creator

**Claudio Alexander Valdez** (Alex Valdez) - Systems Engineer, Extreme Networks

Claudio conceived FACE and is its creator and author. Claudio:

- came up with the idea and defined what FACE does;
- designed the fabric model behind it: the I-SID and VLAN numbering, the
  management addressing, the L2/L3 configuration standards for Fabric
  Engine 9.4, the onboarding gateway, the uplink and ISP routing design and
  the DHCP relay design;
- designed the Site Engine onboarding flow (config template, onboarding CSV,
  mgmt.csv) and the Excel template FACE reads;
- tested the generated configurations on Extreme switches and Site Engine
  and fed the results back into the design;
- set the requirements for every release, reviewed the output and approved
  every change before it went live.

The design decisions are recorded in the code comments (e.g. "Claudio's
rules, 2026-12-02") and in the commit history, where every release is
committed under Claudio's name.

## Built with Claude

FACE's code was written with **Claude** (Anthropic) as an AI pair-programmer,
working in Claude Code under Claudio's direction. Claude's contributions are
marked with a `Co-Authored-By: Claude ...` line in the commit messages.

## Acknowledgements

- The Site Engine workflows FACE feeds build on **XMC-LudoLib** by L. Stevens.
- FACE is built on open-source software. The main packages are listed in
  Help > About FACE, and all of them are in `package.json` and
  `frontend/package.json`. Each one keeps its own license.

Copyright (c) 2026 Claudio Alexander Valdez. See [LICENSE](LICENSE).
