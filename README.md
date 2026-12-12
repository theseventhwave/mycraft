# MyCraft · Creative World

A desktop browser game for building in a world made of blocks. Make a new world, fly over the shoreline and build a lookout. To try a finished example, choose **My Worlds → Import World** and select [Little Lodge](docs/playtest/lodge.mycraft).

![A lakeside house built in Creative World](docs/playtest/lodge.jpg)

## Run locally

Use Node.js 24, npm and a WebGL 2 browser with a keyboard and mouse.

```sh
npm ci
npm run dev
```

Open the terminal's local URL under `/mycraft/`. Use Settings to change sensitivity, view distance (3–9 chunks), and the coordinates and FPS display.

**iPad with a keyboard and trackpad, or any browser without mouse capture** — Click once inside the game, then move the pointer to look around. Keep the pointer near an edge to keep turning. Move it back toward the middle to stop. The first click activates the camera and the next click breaks a block. Press **P** to pause. Click back in after resuming or leaving the canvas.

| Input                       | Action                                                             |
| --------------------------- | ------------------------------------------------------------------ |
| WASD and mouse              | Move and look                                                      |
| Space                       | Jump, swim up or ascend in flight                                  |
| Double Space                | Toggle flight                                                      |
| Shift / Ctrl                | Sneak or descend / sprint                                          |
| Left / right / middle click | Break / place / pick a block                                       |
| 1–9 or wheel                | Select a slot                                                      |
| E                           | Open the inventory. Press a number and click a block to assign it. |
| Esc or P                    | Pause, share or save and quit                                      |

A full day lasts 15 minutes of play.

## Water

Choose **Water** in the inventory and right-click to place a source. Water falls until it lands, then spreads up to seven blocks on a level surface. Another drop starts a new stretch. Dig a channel to guide the stream. Water can wash away flowers and tall grass.

- With Water selected, left-click a water block to remove it. A gap in a lake refills from its neighbours. Remove an isolated source and its stream recedes.
- Select a solid block to aim through water at the bed. Right-click to build a dam. Water supplied from the other side will stay.
- Try [Waterworks](docs/playtest/waterworks.mycraft) via **My Worlds → Import World**. The crosshair starts on the red brick gate. Break it to fill the pool, then right-click in the same spot to stop the waterfall. If prompted to click to look, click once to activate the camera first.

![Water pouring from the opened gate into the stone basin](docs/playtest/waterworks.jpg)

Closing a dam cuts off the downstream supply immediately. It can take several ticks for the old water to clear. A second source can keep the channel wet.

Opening an older world keeps its layout intact. Generated lakes and previously placed water act as sources when nearby blocks change. Flow pauses outside loaded chunks and resumes when you return. Saves and exports include the current stream and any pending updates. Use this build or newer to open worlds with flowing water.

## Saves and sharing

The browser stores each world in IndexedDB on this device and origin. A different port, host or browser profile has its own saves. Use **Save & Quit** before leaving and export backups before clearing browser data.

- **Seed link** copies the game URL and seed. It recreates the original terrain. Spaces at either end of a seed count. For older worlds whose seeds cannot be shared by link, use **Export World** and **Import World** to keep the exact seed and terrain. Localhost links only work on a device running the game at that address.
- **Export World** downloads a versioned `.mycraft` file including edits, selected blocks, time and player position. Imports create separate copies. Files with a player outside the playable area or inside a solid block are rejected. Files are limited to 16 MiB.
- Gameplay runs entirely in the browser. There are no accounts or shared live sessions.

Autosave writes player state, changed blocks and pending water updates together every four seconds. Water updates are stored by chunk, so unchanged areas can stay on disk. If a different tab saved first, **Save My Copy** preserves this tab as a separate world. **Discard & Reload** drops this tab’s changes and opens the latest save. You can also export before choosing.

Older local worlds migrate automatically. Save and close older MyCraft tabs before opening the upgraded version. The portable file format stays at version 1. Browser settings are now specific to MyCraft and start at defaults after the upgrade.

## Verify a release

```sh
npm test
npm run build
npm run preview -- --host 127.0.0.1
```

With the preview running at [the local project path](http://127.0.0.1:4173/mycraft/), run `CHROME_CHANNEL=chrome npm run test:browser` in a second terminal using installed Chrome. Alternatively, run `npx playwright install chromium` followed by `npm run test:browser`. The browser test uses temporary profiles. For the iPad trackpad check in WebKit, run `npx playwright install webkit` and `node tests/trackpad.mjs` against the same preview. For the optional autosave check with 250,000 edits and 250,000 paused water updates, run `CHROME_CHANNEL=chrome node tests/autosave.mjs` against the same preview.

## Development and deployment

Block IDs in `src/blocks.ts` are saved in world files. Append new definitions to preserve existing IDs. The terrain generator and texture atlas are in `src/world.ts` and `src/art.ts`. A worker generates 16 × 80 × 16 chunks and batches exposed faces. The renderer prioritizes player edits and rebuilds up to two changed chunks per frame.

### How water settles

- The simulation checks up to 192 queued cells every 100 ms while there is work. IDs 239–247 describe submerged, falling and spreading water. Only Water (ID 5) supplies a stream.
- Before wetting a cell, the simulation follows existing wet blocks back to a source. Each horizontal step uses one of seven steps. Moving up to the feeder of a waterfall resets that allowance. A loop with no source runs out of steps. A batch shares the results of these checks and discards them before the next batch.
- A path can cross the view boundary. The simulation keeps up to 64 offscreen chunks for supply checks. Edits invalidate cached chunks including their one-block borders. Distant updates stay paused until the chunk loads again.
- When a stream regains its supply, even a block whose water level stayed the same passes the check downstream. Checks travel down or toward the next weaker flow level so they stop when a stream settles.
- Water spreads sideways over solid ground or a standing column that reaches a bed. A lake can fill a deeper bed from the bottom up. The renderer and underwater fog use the same surface corners and triangle diagonal, including the original lake boundary for shallow repairs.

Use feature branches and request owner review before merging into `master`. The Pages workflow is manual and restricted to `master`. It requires Pages enabled with GitHub Actions as the source. Confirm hosting and visibility with the owner before publishing.
