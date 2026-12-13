# Dynamic water · Reference model and game implementation

[Issue #8](https://github.com/theseventhwave/mycraft/issues/8) · [Dry run 3](https://github.com/theseventhwave/mycraft/blob/a4b6933924e46d871d852eb4827b0986b0674d21/docs/water-design.md) · [Review](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7670841800) · [Game baseline](https://github.com/theseventhwave/mycraft/tree/5fb9138) · [PR #18](https://github.com/theseventhwave/mycraft/pull/18)

**Review scope.** The game now implements the [reviewed reference](https://github.com/theseventhwave/mycraft/blob/9c17485/docs/water-design.md). The reference remains independent under `tests/reference`. Both [round 4 pool failures](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7668705301) have regression tests in the game. See [game integration](#game-integration) for differences in storage, scheduling and migration.

## Gameplay decisions

**Water can spill over a full basin.** Open the gate at (0, 27, 15) in [Waterworks](playtest/waterworks.mycraft). The earlier game at 5fb9138 settled with 29 derived cells in a manual Node comparison. The reference and game both reach **379**. The bottom fills, carries the next layer and lets water escape over the rim. Closing the gate drains all the flow and preserves the original blocks and plants. The [scenario test](../tests/reference-scenarios.test.ts) checks the new count after a mid-flow reload and verifies the sample contains the runoff.

**Connected pools share leaks.** A tunnel joins the two rooms at that height even under a roof. Breaching one room can disable an upper outlet in the other, even with separate taps. Blocking the passage with stone restores independence. This is the cost of dropping the special pipe rule. Players can see where to put a dam, and changing the shape of a dry far end cannot drain a pool by reclassifying the passage.

## Run the workbench

From the repository root with the project's Node version and dependencies installed, run the reference tests, replay a single seed or run the whole suite.

```sh
node --test tests/reference-*.test.ts
WATER_SEED=1592590336 node --test tests/reference-properties.test.ts
npm test
```

| File                                                | What it checks                                                                                                                                                                                                                                           |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Review fixtures](../tests/reference-water.test.ts) | Hand-specified results for containment, staged edits, pauses, bounds, surface bytes and checkpoint validation.                                                                                                                                           |
| [Scenarios](../tests/reference-scenarios.test.ts)   | Lake150 repairs, the temporary mountain tap, Waterworks, built pools, a waterfall shaft, an extra spring, gates, alternate supply and a four-chunk bend. Game terrain and block definitions supply input only.                                           |
| [Properties](../tests/reference-properties.test.ts) | All 6,561 walled 2 × 2 × 2 arrangements of air, stone and armed sources, including 17,496 possible air-to-source additions. Another 4,096 seeded maps exercise shuffled order, pauses, slices, edits, plant loss and reloads. A failure prints its seed. |

The [main calculation](../tests/reference/model.ts) sends water outward and enumerates complete horizontal components. The [second calculation](../tests/reference/crosscheck.ts) gathers incoming supply in simultaneous rounds and spreads exposure inward from leaks. They share geometry and constants. They independently calculate reach and support. The [wave simulator](../tests/reference/waves.ts) uses the main calculation with limits on individual transfers. Compare its final state with the unrestricted result when all owners resume. The agreement checks implementation consistency. Hand-specified fixtures are still needed to judge the rules themselves.

## Supply and support

Each position holds air, a plant, stone or a permanent source. Derived water lives separately. The reference test box contains at most 250,000 cells. Only y = 0 has an implicit floor. Valid coordinates are −1,000,000…1,000,000 on x and z and 0…79 on y. Horizontal exits at the world limit or the edge of a test box defeat containment and have no destination, owner or pending work. The game reads missing in-world chunks before deciding.

A source has five permission bits in order +x, −x, +z, −z, down. Existing dormant sources start closed. Replaying the same source leaves its permissions and any staged wave intact. Removing it and placing a new source opens all five faces. Digging out derived water still clears it even though the underlying material stays air. Digging out stone or a source opens only adjacent source faces pointing into the cut. A wall blocks a permitted flow. Removing a tap discards its mask. Rechecking air, changing a nearby solid, receiving another stream or reloading never grants permission.

1. **Reach** starts at seven for a source and −1 for dry cells. Any wet cell can fall and deliver seven, even with zero remaining. Going sideways costs one and requires a bed under the donor. Water never rises. The strongest legal delivery wins.
2. **A bed** is the world floor, stone or supported water immediately below. A grounded permanent source supports the next layer and closes a horizontal path at its own height. A suspended source does neither. The source's permission mask separately controls discharge.
3. **Retention** applies to a whole horizontal region of ordinary cells connected by shared faces. Walk through plants, dry air, falls and flow at every distance. Every member must be wet and have a bed. Every boundary must be stone or a grounded permanent source. Roofs, inlet direction and inlet count play no role. A single dry member, open exit or unsupported member defeats retention.
4. **Overflow** follows from these rules. A complete lower layer gives the water above a bed for sideways travel. It never replenishes sideways reach. A large pool outside the tap's reach stays partially wet. A deeper pool can fill from the bottom if independently reachable falls cover the floor and the walls hold.

```text
solve(geometry, permissions, optional delivery limits):
    start from real sources and solids only
    repeat until no improvement:
        for each legal edge from a wet donor to an ordinary cell:
            amount = 7 downward, otherwise donor reach minus one
            bound amount by this edge's delivery limit when present
            raise destination reach to the better of old and offered
        grant support to grounded sources and complete retained regions
    return reach and support
```

For fixed inputs every fact grows. Each cell can gain reach at most eight times and support once. Repeating fair passes therefore finds the least solution. A fully armed source inserted into an ordinary cell can replay any previous path through that cell. It starts with seven, and any formerly retained region split by it already proved the bed underneath it. This argument assumes unchanged solids and preserved permissions elsewhere. Removing a wall or a supply requires a new proof.

## What the review examples do

| Geometry or edit                                                   | Observed result                                                                                                                                                                                            |
| ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Roofed channel from the near pool through x = 1…9                  | Water reaches 7. Placing and removing stone at 10 leaves dry space at 8 and the rim stays dry. Sealing at 8 wets the rim. Reopening dries it.                                                              |
| Five suspended taps above an open plane                            | The overlapping runoff reaches past the old search radius. All four gaps above the floor stay dry.                                                                                                         |
| Suspended taps over 0 and 2 in a narrow channel                    | The dry cell at 10 defeats support. Sealing there lets the channel overflow. A grounded spring at 2 also holds the short side.                                                                             |
| Paused owner at x = 16 with an old wet tail                        | The new arrival at z = 0 gets six. At z = 1 the reach remains zero through a reload. Its byte changes from 247 to 255 as the trough closes. Only a later departure changes it to 250, with five remaining. |
| Tap at either signed limit of x or z                               | Only the legal inward arrival is queued. The checkpoint round-trips.                                                                                                                                       |
| Empty queues with a lone 255 or an armed tap missing its discharge | Both imports are rejected before the fixture is returned.                                                                                                                                                  |
| A late breach during a staged change across 65 chunks              | The earlier proposal is discarded. The far end loses support. Sealing the breach restores it. All inputs stay in memory in this test.                                                                      |

## Committed waves

Wet endpoints alone cannot tell us whether a transfer has happened. Keep the greatest remaining reach **actually delivered along each directed edge**, initially −1. Zero is a real arrival. Even two wet neighbours may still have a better transfer pending. This dense ledger is a specification for testing. The game packs the same information into sparse records.

```text
edit:
    apply material and permission changes
    forget deliveries into the edit and invalid departures from it
    solve from scratch subject to the surviving limits
    reduce every delivery to at most the new legal offer
    invalidate unpublished work

wave:
    freeze revision, water facts and paused owners
    stage every improving offer from each active donor
    include immediate destinations in paused owners
    solve using the staged limits
    if the revision changed, discard the batch
    otherwise publish deliveries, water and washed plants together
```

Replacing flow with a new spring keeps valid outgoing deliveries. A stronger offer from the new spring waits for a wave. A paused donor can lose invalid evidence and gain support, but cannot make a new departure. The work slice can interrupt proposal collection or pause before publication. In the reference the complete solve runs synchronously. A successful wave strictly increases at least one delivery. With fixed geometry and every owner active, an empty frontier means all legal offers have been delivered.

At x = 15 the west arrival and the flower at 16 commit together, even with the east owner paused. Removing the tap before publication preserves the flower. Removing it afterwards leaves air when water drains. The second flower at 17 survives until the owner of 16 actually sends water onward. Compare irreversible plant effects at equal committed departures and player edits.

## Checkpoints and surfaces

The test-only JSON format `water-fixture-2` stores bounds, materials, source masks, flow bytes and the ordered frontier. While work remains it also stores delivery limits. A checkpoint during preparation sees the last complete wave. Restore reconstructs pending work from committed inputs. A settled checkpoint omits the ledger and rebuilds it from the unrestricted solution.

Flow byte zero means no derived water in this plane. Encode derived cells as `240 + (7 - remaining) + (supported ? 8 : 0)`. The sixteen values distinguish distance and support. At the seam between x = 15 and 16, a sealed trough saves 251 and 252. An open trough saves 243 and 244. Averaging the two saved surface heights before a fresh solve gives 0.88 and 0.63 respectively, on opposite sides of eye height 0.80. A support change alone therefore matters to a future mesh, fog query and save. Stored support never seeds a fresh proof.

Restore validates bounds, masks and vectors, then recalculates the committed state. It rejects a mismatch in water, pending transfers, unsupported deliveries or submerged plants. A partial checkpoint establishes consistency with the stated limits. It cannot prove a unique player history. The game verifies portable imports even when the world appears idle. A trusted local checkpoint may use cached surfaces only when its revision is known to be complete.

## Game integration

[Water](../src/water.ts) freezes the set of loaded chunks at the start of each wave. The [solver](../src/water-solve.ts) replays outstanding player edits in order and rechecks connected wet cells against their existing deliveries. A dry neighbour immediately disproves containment. The solver can stop there without exploring a huge empty area. It follows source stacks vertically and checks adjacent flow without walking sideways through an entire generated lake. When a dry block replaces another dry block, only water to the sides or above can depend directly on that change. Building a roof over a stream leaves the stream alone. Adding or removing water still requires checking any flow below.

After a 100 ms interval the game starts one wave. It resumes unfinished work each frame, yielding after 4,096 steps or roughly 3 ms, checking the clock every 32 steps and at the first yield after generating any missing terrain. The final publication runs synchronously so a save cannot capture half a wave. Terrain generation and a large publication can exceed the time target. Mesh rebuilding still has a separate two-chunk limit per frame. Player edits invalidate staged work. The next wave sees the edits even after a save and reload.

The [game world](../src/view.ts) reads unloaded terrain through a 64-chunk cache. Arrivals update the destination's edits, including washed plants, invalidate obsolete worker jobs and update loaded chunk borders. A donor in a paused chunk cannot forward an arrival until a later wave with that chunk loaded.

### Game saves

- Version 2 stores the visible flow bytes as block edits. Each nonzero `channels` record has a position and a packed integer. The low five bits hold the source permissions. The next five four-bit fields hold delivered reach plus one in the same direction order. Zero means no transfer. The game retains these records after settling.
- `water` lists donors to revisit. Legacy queue entries can request harmless extra checks and grant no permissions. `operations` records each player edit as position, before and after. These edits are already visible. The solver reverses them to recover the last committed inputs and then replays them in order.
- [IndexedDB](../src/storage.ts) version 4 commits the header, dirty edits, pending donors and channels together after checking the world's revision. [Portable import](../src/water-import.ts) rechecks supply, surfaces and transfers before play. File limits are 16 MiB and 4,096 distinct terrain chunks generated for water verification. The importer looks up edits separately and caches the base terrain for the duration of the check, trimming empty sky. Interleaving columns in a backup therefore costs the same number of terrain generations as grouping them by chunk. The 64-chunk gameplay cache stays separate.
- Ordinary version 1 builds keep existing sources dormant. Preview files used IDs 239–247 without enough information to recover every permission. Migration can infer permission only into existing flow and drops flow without a surviving supply. Local preview worlds with flow open as separate copies. The original stays available for export.

### Checking the integration

Run `npm test`. The [comparison test](../tests/water-comparison.test.ts) checks the game against the reference after each wave in 1,024 seeded maps, including edits, pauses, reloads and different work budgets. [Game tests](../tests/water.test.ts) cover the two built pools, cold mesh and fog, the 200-block spillway, a breach across 65 chunks with cache eviction and an interrupted publication. The reference tests above still run separately.

With a production preview running as described in the [README](../README.md#verify-a-release), run `CHROME_CHANNEL=chrome node tests/browser.mjs --water` to exercise Waterworks, migration and competing saves without pointer capture. Run `CHROME_CHANNEL=chrome node tests/autosave.mjs` to check that a local edit leaves 250,000 distant pending updates alone.

Please post review findings on [issue #8](https://github.com/theseventhwave/mycraft/issues/8) with the smallest map, edit sequence, expected result and first differing wave.
