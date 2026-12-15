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

## Club access

The published game asks for the club code before opening the menu, including when following a seed link. Enter it once per browser profile. A saved pass works across tabs and restarts until the code changes. Private browsing, blocked storage, clearing site data or switching browsers can prompt again. Your worlds stay in the browser where you built them.

Opening the published game needs a connection to check the pass. Once inside, play and saving stay local. This is a casual club check. The GitHub Pages files and public issues remain public. See [setup and rotation](docs/feedback-design.md#setting-up-the-inbox). Local development on localhost or a loopback IP works without configuring the endpoint.

## Ideas & Feedback

Open **Ideas & Feedback** on the home or pause menu. **Ideas** shows what the team is considering and building. **What’s new** highlights recent releases. When sending is enabled, choose **Share feedback** and check your message. The game uses the same club pass to send it. Only an adult sees your original message. Leave out names, school and contact details. Use **Discard** before sharing the device.

The board reads public MyCraft issues. Sending is off until the [private inbox and Vercel endpoint](docs/feedback-design.md#setting-up-the-inbox) are configured. See [how to publish an idea](docs/feedback-design.md#how-an-adult-updates-the-board). Run `CHROME_CHANNEL=chrome npm run test:feedback` to try the full flow in headless Chrome with a local test inbox and pointer lock disabled.

## Water

Choose **Water** in the inventory and right-click to place a source. Water falls until it lands, then spreads up to seven blocks on a level surface. Another drop starts a new stretch. Dig a channel to guide the stream. Water can wash away flowers and tall grass.

- With Water selected, left-click a water block to remove it. A gap in a lake refills from its neighbours. Remove an isolated source and its stream recedes.
- Select a solid block to aim through water at the bed. Right-click to build a dam. Water supplied from the other side will stay.
- Try [Waterworks](docs/playtest/waterworks.mycraft) via **My Worlds → Import World**. The crosshair starts on the red brick gate. Break it to fill the pool and watch the water spill over the rim. Right-click in the same spot to stop the waterfall. If prompted to click to look, click once to activate the camera first.

![Water pouring from the opened gate into the stone basin](docs/playtest/waterworks.jpg)

An enclosed layer can carry water above it once every block in that layer is wet and supported. If two pools share a passage, even under a roof, a leak in one can stop the other from overflowing. Seal the passage to separate the pools. Closing a dam drains water that has lost its supply on the next completed update.

Opening an older build leaves its water sources dormant. Digging out stone or a water source lets adjacent sources flow into the opening. A stream can enter an unloaded chunk but waits there until you return. Saves and exports preserve work in progress.

## Saves and sharing

The browser stores each world in IndexedDB on this device and origin. A different port, host or browser profile has its own saves. Use **Save & Quit** before leaving and export backups before clearing browser data.

- **Seed link** copies the game URL and seed. It recreates the original terrain. Spaces at either end of a seed count. For older worlds whose seeds cannot be shared by link, use **Export World** and **Import World** to keep the exact seed and terrain. Localhost links only work on a device running the game at that address.
- **Export World** downloads a versioned `.mycraft` file including edits, selected blocks, time and player position. Imports create separate copies. Files with a player outside the playable area or inside a solid block are rejected. Files are limited to 16 MiB.
- Gameplay runs entirely in the browser. There are no accounts or shared live sessions.

Autosave writes player state, changed blocks and pending water updates together every four seconds. Water updates are stored by chunk, so unchanged areas can stay on disk. If a different tab saved first, **Save My Copy** preserves this tab as a separate world. **Discard & Reload** drops this tab’s changes and opens the latest save. You can also export before choosing.

Save and close older MyCraft tabs before opening the upgraded version. Played worlds now save in version 2. Version 1 backups still open. Worlds with flowing water from the development preview open as upgraded copies, leaving the originals available for export. The preview omitted some information about outlets, so streams without a verifiable supply may disappear in the copy. Use this build or newer to open version 2 files.

## Verify a release

```sh
npm test
npm run build
npm run preview -- --host 127.0.0.1
```

With the preview running at [the local project path](http://127.0.0.1:4173/mycraft/), run `CHROME_CHANNEL=chrome npm run test:browser` in a second terminal using installed Chrome. Alternatively, run `npx playwright install chromium` followed by `npm run test:browser`. The browser test uses temporary profiles. To check water and saves with pointer capture disabled, run `CHROME_CHANNEL=chrome node tests/browser.mjs --water`. For the iPad trackpad check in WebKit, run `npx playwright install webkit` and `node tests/trackpad.mjs` against the same preview. For the optional autosave check with 250,000 edits and 250,000 paused water updates, run `CHROME_CHANNEL=chrome node tests/autosave.mjs` against the same preview.

## Development and deployment

Block IDs in `src/blocks.ts` are saved in world files. Append new definitions to preserve existing IDs. The terrain generator and texture atlas are in `src/world.ts` and `src/art.ts`. A worker generates 16 × 80 × 16 chunks and batches exposed faces. The renderer prioritizes player edits and rebuilds up to two changed chunks per frame.

### How water settles

- The game starts a wave after 100 ms of active simulation time. Each wave moves water one step. Work can continue across frames, and a new player edit cancels any unpublished wave.
- Water (ID 5) is a source. IDs 240–247 encode flow distance. IDs 248–255 also record support. The renderer and underwater fog read the same surface heights and triangle diagonal, including on the first frame after loading.
- The simulation keeps up to 64 offscreen chunks for supply checks. It records which transfers have already happened, so rechecking a supply path across unloaded chunks cannot send new water out of them.

See the [water rules and test cases](docs/water-design.md) for the executable reference model, production implementation and save format.

Use feature branches and request owner review before merging into `master`. The Pages workflow is manual and restricted to `master`. It requires Pages enabled with GitHub Actions as the source. Confirm hosting and visibility with the owner before publishing.
