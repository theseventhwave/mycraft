# MyCraft · Creative World

A desktop browser game for building in a world made of blocks. Make a new world, fly over the shoreline and build a lookout. To try a finished example, choose **My Worlds → Import World** and select [Little Lodge](docs/playtest/lodge.mycraft).

![A lakeside house built in Creative World](docs/playtest/lodge.jpg)

## Run locally

Use Node.js 24, npm and a WebGL 2 browser with a keyboard and mouse.

```sh
npm ci
npm run dev
```

Open the terminal's local URL under `/mycraft/`. Click inside the game to capture the mouse if the browser asks. Use Settings to change sensitivity, view distance (3–9 chunks), and the coordinates and FPS display.

| Input | Action |
| --- | --- |
| WASD and mouse | Move and look |
| Space | Jump, swim up or ascend in flight |
| Double Space | Toggle flight |
| Shift / Ctrl | Sneak or descend / sprint |
| Left / right / middle click | Break / place / pick a block |
| 1–9 or wheel | Select a slot |
| E | Open the inventory. Press a number and click a block to assign it. |
| Esc | Pause, share or save and quit |

Select Water to target and remove water. Other blocks target the ground underneath it. Water stays where you place it. A full day lasts 15 minutes of play.

## Saves and sharing

The browser stores each world in IndexedDB on this device and origin. A different port, host or browser profile has its own saves. Use **Save & Quit** before leaving and export backups before clearing browser data.

- **Seed link** copies the game URL and seed. It recreates the original terrain. Localhost links only work on a device running the game at that address.
- **Export World** downloads a versioned `.mycraft` file including edits, selected blocks, time and player position. Imports create separate copies. Files are limited to 16 MiB.
- Gameplay runs entirely in the browser. There are no accounts or shared live sessions.

## Verify a release

```sh
npm test
npm run build
npm run preview -- --host 127.0.0.1
```

With the preview running at [the local project path](http://127.0.0.1:4173/mycraft/), run `CHROME_CHANNEL=chrome npm run test:browser` in a second terminal using installed Chrome. Alternatively, run `npx playwright install chromium` followed by `npm run test:browser`. The browser test uses temporary profiles.

## Development and deployment

Block IDs in `src/blocks.ts` are saved in world files. Append new definitions to preserve existing IDs. The terrain generator and texture atlas are in `src/world.ts` and `src/art.ts`. A worker generates 16 × 80 × 16 chunks and batches exposed faces. The renderer rebuilds affected chunks when the player changes a block.

Use feature branches and request owner review before merging into `master`. The Pages workflow is manual and restricted to `master`. It requires Pages enabled with GitHub Actions as the source. Confirm hosting and visibility with the owner before publishing.
