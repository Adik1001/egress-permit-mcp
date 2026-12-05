# egress-permit-mcp

**Website and example reports:** https://adik1001.github.io/egress-permit-mcp/

An MCP server that pre-checks **event floor plans** against fire and building codes from several countries and writes a printable **permit pack**.

An event organiser describes a venue to their AI assistant (or gives it a sketch or photo). The assistant turns it into a simple plan: room, zones, stage/bar, exits. This server then checks it:

- **Occupant load** from each country's floor-space factors (standing, dance floor, theatre rows, banquet tables, exhibition, bar, fixed seats)
- **Number of exits** for that many people
- **Exit widths**: per door and in total, using each country's own method (inches per person, capacity bands, units of passage, 0.60 m steps, 250 mm steps)
- **Losing the largest exit** where the code requires it (England, US)
- **Distance between exits** (US, Russia, Australia, France's 5 m rule)
- **Walking distance** to the nearest exit, measured **around** obstacles (stage, bar, sound desk) on a fine grid
- **Maximum capacity** for the layout and what limits it

Every result cites the code section and a source link, and says how well that value has been checked.

> **This is a pre-check, not an approval.** Codes are adopted and amended locally, and the fire authority decides. Have plans reviewed by a competent fire safety professional.

## Roadmap and support

This project is built and maintained by one student developer. To finish it and grow it into a full tool, I am looking for **sponsorship** or access to a **strong AI subscription / API credits**. That support would go directly into:

- **AI features**: turning a photo, sketch or PDF of a venue into a plan automatically, explaining failed checks in plain language, and suggesting fixes (move a bar, widen a door, add an exit) until the plan passes.
- **A catalog of plans**: ready-made, reusable layouts for common venues and event types (gala dinner, concert, conference, exhibition, wedding) that organisers can copy and adjust.
- **A 3D planning helper**: an interactive 3D view of the venue to place stages, tables and exits and see walking routes and crowd density live.
- **More countries**: the codes listed under "Planned next" below, starting with NFPA 101, Canada and the UAE, and a fully checked Kazakhstan set.
- **A web app** so organisers without an AI client can use it in the browser.

If you can help with sponsorship, credits or feedback, please open an issue in this repository or contact me through my GitHub profile.

## Countries

| Id | Country | Code | Status |
|---|---|---|---|
| `US-IBC-2021` | United States | IBC 2021 / IFC 2021 Chapter 10 | verified |
| `GB-ENG-ADB` | United Kingdom (England) | Approved Document B Vol 2 | verified |
| `DE-VSTAETTV` | Germany | Versammlungsstättenverordnung (Bavarian text of the model MVStättV) | verified |
| `AU-NCC-2025` | Australia | NCC 2025 Vol 1 Part D2 | verified |
| `IN-NBC-2016` | India | NBC 2016 Part 4 | verified |
| `FR-ERP` | France | Règlement ERP, articles CO | partial (P and T types not loaded) |
| `RU-SP1-13130-2020` | Russia | СП 1.13130.2020 section 4.2 | partial (no hall time-based calculation) |
| `KZ-SP-RK` | Kazakhstan | Tech. Regulation 405 + СП РК 2.02-101 | **provisional** (uses Russian numbers until СП РК is checked) |

You can name a country in plain words: `"Germany"`, `"UK"`, `"AU"`, `"Россия"`.

Planned next: NFPA 101, Canada, Ireland, Scotland, Wales, UAE, Saudi Arabia, Singapore, New Zealand, Spain, Italy, Netherlands, Poland, Turkey, Uzbekistan, Japan, Brazil, South Africa. Asking for one of these returns a clear "not covered yet" message. `compare_jurisdictions` gives a cautious figure: the strictest of the verified codes.

## Install

Needs Node.js 18 or newer.

```powershell
cd egress-mcp
npm install
npm test
```

### Claude Code

```powershell
claude mcp add egress-permit --scope user -- node "C:\full\path\to\egress-mcp\server.js"
```

### Claude Desktop

Open **Settings → Developer → Edit Config** and add this to `claude_desktop_config.json`, then restart Claude Desktop:

```json
{
  "mcpServers": {
    "egress-permit": {
      "command": "node",
      "args": ["C:\\full\\path\\to\\egress-mcp\\server.js"],
      "env": { "EGRESS_OUTPUT_DIR": "C:\\Users\\YOU\\Documents\\Egress permit packs" }
    }
  }
}
```

Reports go to `EGRESS_OUTPUT_DIR`, or to `output/` next to `server.js` if it is not set.

## Tools

| Tool | What it does |
|---|---|
| `list_jurisdictions` | Countries, codes, coverage status, planned codes |
| `get_jurisdiction_rules` | Density factors, main rules and sources for one country |
| `get_plan_template` | Example plan JSON and the zone use types |
| `calculate_occupant_load` | People per zone from floor-space factors |
| `check_event_plan` | Full check with pass/fail per rule and max capacity |
| `max_capacity` | Largest attendance the layout allows, and what limits it |
| `compare_jurisdictions` | Same plan against several countries (touring events) |
| `render_floor_plan_svg` | Drawing with zones, exits, the farthest walk and a distance heat map |
| `generate_permit_pack` | Printable HTML pack: drawing, calculations, checks with citations, checklist, sign-off |

There is also a prompt, `event_permit_precheck`, that walks the assistant through the whole process.

## Plan format

Origin (0,0) is the **top-left** corner. x goes right, y goes down. `units` is `m` or `ft`.

```json
{
  "name": "Annual Charity Gala Dinner",
  "jurisdiction": "GB-ENG-ADB",
  "units": "m",
  "room": { "width": 30, "depth": 20 },
  "sprinklered": false,
  "expected_attendance": 450,
  "zones": [
    { "name": "Dance floor", "use": "dance_floor", "rect": [10, 4, 10, 6] },
    { "name": "Dining", "use": "dining_tables", "rect": [0, 4, 10, 16] }
  ],
  "obstacles": [{ "name": "Stage", "rect": [10, 0, 10, 4] }],
  "exits": [
    { "name": "Main doors", "x": 15, "y": 20, "width": 2.4, "main": true },
    { "name": "Fire exit A", "x": 0, "y": 12, "width_mm": 1200 }
  ]
}
```

- `rect` is `[x, y, width, depth]`. Any shape can be a `polygon` instead.
- Zone uses: `standing`, `dance_floor`, `chairs_rows`, `dining_tables`, `exhibition`, `bar`, `stage`, `fixed_seats` (with `seats`), `excluded`.
- `occupants` on a zone sets an exact head count (for example performers).
- `default_use` counts free floor that is not in any zone.
- Exit width can be `width` (plan units), `width_mm` or `width_in`. Use the **clear** width.
- Options: `voice_alarm` (US), `outdoor` (Germany), `level_change` (Australia), `use_declared_attendance`.

The people count used for checks is the **larger** of the floor-space calculation and `expected_attendance`. Russia and Kazakhstan have no floor-area density, so they need `expected_attendance`.

See `examples/` for a metric gala dinner and a US concert in feet.

## What it does not check

Stairs and upper floors, door hardware and swing direction, aisle widths between tables, exit signs and emergency lighting, alarms, decorations, accessibility, and crowd management. The permit pack lists these as "usually also requested".

Simplifications are marked `interpretation` in the results: the 45° rule for alternative routes (England) and the "point of choice" rule (Australia) are estimated from straight-line angles; the US common path is only measured for single-exit rooms.

## How trustworthy each number is

Each reference has a `verification` field:

- `official-text`: read from the official publisher this time
- `official-copy`: official text, from a copy hosted by a third party
- `secondary`: from a secondary summary
- `interpretation`: our simplification of an official rule
- `unverified`: not yet checked

## Adding a country

Copy one file in `src/rules/`, change `uses` (density per use type) and `run(ctx)` (the checks), and add it to `src/rules/index.js`. `ctx` gives the people count, exits with widths, room diagonal, exit-to-exit distances and walking distances. Add hand-worked numbers to `test/engine.test.js`.

## Tests

`npm test` runs 21 engine tests with numbers worked out by hand from the code tables. It also starts the server and calls every tool through a real MCP client.
