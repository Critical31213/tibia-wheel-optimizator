<img src="assets/icon.svg" width="64" height="64" alt="">

# Tibia Wheel Optimizer

A static web app that suggests how to spend **Wheel of Destiny** promotion points in Tibia. Pick a vocation,
enter your character (level, skills), choose the fight context and the monsters of your hunting spot, set a
DPS ↔ survivability priority and add the gems you own. The optimizer recommends a wheel, gem placements
and upgrades. You can compare a saved allocation and export the wheel currently on screen.

Use Fast for a quick search, Accurate for the default search or Deep to explore more candidates.
For hunts with known monster HP, Deep compares the main build with up to three alternatives.
The scenario table ranks them separately and includes their planner codes. The main wheel stays selected.
Compare direct DPS, expected charm damage, HP, EHP and life leech. The 300-second
simulation assumes uninterrupted combat. Movement, misses from positioning and overhealing can reduce actual output.

Paste a Hunt Analyzer export in the monster picker to preview session rates and apply kill counts as
monster weights. The raw report stays in memory. An optional active duration gives a separate estimate.
Stamina consumed is only a proxy for active time.

## Development

Use Node.js 22 (the version used by CI) and npm.

```sh
npm ci
npm run dev
```

Open the URL printed by Vite. Run `npm run lint`, `npm test` and `npm run build` before shipping.
Use `npm run preview` to check the static build in `dist/`. Pushes to `master` deploy via GitHub Pages.

The app ships its datasets. Scraping and planner extraction are only needed when refreshing them.
See [architecture and data sources](ARCHITECTURE.md) for module guides and optional planner tests.

## Reading a build

- Level drives the point budget. Extra points and a manual override are available. Missing skills are estimates.
- Pick Hunt or Boss, set relative monster weights and adjust spell targets. The slider changes the ranking.
- Enter owned gems and gear for a more representative result. The app can suggest upgrades.
- Compare a planner code to evaluate its allocation with the current character, gear, rotation and gem inventory.
  Export follows the wheel on screen.
- Shared URLs carry basic inputs and spell settings. Gear, weapons and gems are local to the browser.

## Limits

The optimizer screens rotations and refines promising allocations. It can miss the global optimum.
Spell formulas are fitted, healing and some cooldowns are estimates, and monster data can be incomplete.
Combat averages depend on target counts, uptime and equipment. Treat them as predictions.

## License

The source code and documentation are licensed under the [MIT License](LICENSE). Third-party material is not:
Tibia names, texts and game data remain © CipSoft GmbH, and every other source keeps its own terms
([THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)).
