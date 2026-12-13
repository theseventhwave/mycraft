# Dynamic water · Design dry run

**Proposal for [issue #8](https://github.com/theseventhwave/mycraft/issues/8) · 13 December 2026**

Game baseline [5fb9138](https://github.com/theseventhwave/mycraft/tree/5fb9138) · [PR #18](https://github.com/theseventhwave/mycraft/pull/18) · [Milestone 2](https://github.com/theseventhwave/mycraft/issues/3)

**Recommendation.** Replace the part of the solver that decides which water can spread. Keep the block world, controls, renderer, terrain worker and chunked storage. First build a small, independent reference model and try to disprove it. The examples below are predictions for that model. No new solver has been implemented or benchmarked.

[Rules](#the-proposed-rules) · [Pseudocode](#reference-algorithm) · [Worked examples](#dry-runs) · [Scheduling](#from-a-settled-answer-to-a-playable-wave) · [Checks](#review-plan-before-replacing-the-solver)

## What players should see

Build a stone swimming pool, make the surface out of water sources and dig the bottom two blocks deeper. Water should fill the space, heal a hole in the surface and pour through a gap in the rim. Build the same shape in a lake and it should behave identically. Remove the last supply and the water should drain.

**One source in a very large empty pool.** Keep the existing seven horizontal steps. A wall stops a stream but adds no supply. A narrow channel and a wide pool both obey this rule. A small enclosed layer can fill completely if the water reaches every square. A large one may have dry corners. Add more sources to fill it. This keeps a single tap predictable and avoids having to search an entire valley for a distant dam. It gives up automatic filling of arbitrarily large reservoirs.

**A repaired gap consumes reach.** Removing a source leaves an ordinary, wettable space. A repair can look level without becoming a new source. A gap beyond reach of every feeder can remain dry. No upward pressure, volume conservation, infinite source creation or terrain generation changes are proposed for this issue.

## Why the current approach keeps failing

At [the reviewed revision](https://github.com/theseventhwave/mycraft/blob/5fb9138/src/water.ts#L13-L44), a block can lose standing support because its neighbour temporarily looks like a stream. That neighbour may itself need the first block to finish filling. The answer can depend on which chunk ran first. The upward check also gives different answers for identical columns depending on what the terrain generator originally placed there.

| Candidate                                                       | Decisive test                                                                                                              | Decision                                               |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Add more neighbour exceptions                                   | Reload halfway through a repair with the bend paused. The intermediate state still influences the answer.                  | Reject.                                                |
| Process all cells in a fixed order                              | A reproducible dry centre is still wrong. Unloaded neighbours also cannot participate in a global sort.                    | Use stable ordering for playback only.                 |
| Fill every enclosed region up to its highest source             | One source could fill a huge walled canal past seven blocks. Proving enclosure may require exploring an entire dry region. | Reject for this milestone.                             |
| Prove supply per cell and standing support per horizontal layer | A temporary hole can fill sideways over the floor before anything relies on the repaired layer for support.                | Prototype this rule and compare it to the tests below. |

## The proposed rules

### Separate facts that have different lifetimes

| Fact                | Meaning                                                                             | Lifetime                                 |
| ------------------- | ----------------------------------------------------------------------------------- | ---------------------------------------- |
| Solid, source, open | Current world after player edits. Plants are passable. A removed source is open.    | Authoritative until edited               |
| Remaining reach     | Best verified supply at a cell, from 0 through 7. Dry is a distinct value below 0.  | Derived for one version of the world     |
| Support             | This block can serve as a bed for the cell immediately above.                       | Derived for the same version             |
| Committed water     | What the player sees now, including stream level, falling water and submerged cells | Saved with edits and pending work        |
| Surface shape       | Standing top or sloped flow, sampled at mesh corners and at the camera              | Derived from committed, verified results |

Real sources include both generated and placed water. Treat existing flow IDs 239–247 as open space when determining the underlying geometry. Remember their previous wet positions for animation and for finding affected work. They supply no water on their own. Original terrain is still useful for pruning redundant edits and reconstructing a chunk. The proposed physics and surface rules never ask whether a wet block used to be sand.

### Rule 1 · Water needs a path

- Every real source starts with 7 steps. A downward move into an open block restores 7. A cell with 0 remaining can still fall.
- A sideways move costs one step and requires support **under the donor**. The receiving cell can be over a ledge. It must fall before continuing sideways there.
- Use four horizontal neighbours, no diagonals. Keep the best remaining reach over all paths. Another valid route can take over when a gate closes.
- A source sitting on a solid or supported column can feed sideways. A floating source can only feed down. A solid never transmits water.

### Rule 2 · A complete layer can support the next one

Start with solids and the world floor as support. A real source can support the cell above when that source has support below. A stack of floating sources cannot support itself.

At one height, consider a **pocket** of open cells connected through shared sides. Solids and real source cells form its boundary. Include all open cells at this height, even ones that are currently dry. A temporary flow level never splits a pocket. A pocket can serve as a bed only when all of these are true.

1. Every member has a verified supply and support immediately below.
2. Every exposed side ends at a solid or a grounded real source. A dry opening, an unsupported boundary source or an unknown boundary cannot certify a layer.
3. At least one member is fed directly down a continuous vertical path from a real source above, **or** the pocket is supplied from at least two distinct grounded boundary sources touching it from different horizontal directions. A source touching two faces counts once. Count only inlets that can actually feed the pocket.

Grant support to **all members together**. Keep their individual reach. A pocket never gains the power to create water. Check layers again when new support becomes available below. A surface can discharge over a rim using the layer underneath it even when that surface itself has an opening.

The third condition is a proposed gameplay choice. It lets a single tap fill a small closed basin underneath it and keeps a one-ended horizontal trench sloped. Two opposing sources can produce a level, fully covered channel. An isolated waterfall landing in the open fails the enclosure test. A waterfall into a genuinely enclosed shaft can fill the shaft. These distinctions deserve explicit playtests.

**No unbounded dry flood fill.** Start at a wet member and walk only connected, verified wet cells. At the first adjacent open dry cell the pocket is incomplete. Record that dependency and return. A complete walk with no such edge proves that the entire open component is wet. A missing chunk is unknown. Schedule a read or suspend the check. Never treat it as a wall.

### Rule 3 · A solve can add facts only

For one fixed snapshot, begin with real sources and solid support. Add reachable water, then add newly proven support, repeating until nothing improves. This computes the **least fixed point**, the facts justified starting from the real inputs alone. Two unsupported cells cannot certify each other. Old derived water cannot be the first proof.

A dam, a removed source, a dug floor or any other change that can retract a fact starts a fresh solve of the affected area. Reusing the old support flags as initial facts would reintroduce the same bug.

## Reference algorithm

Use tiny finite worlds with explicit edge conditions. For the first tests, give the model complete geometry and enable every source outlet inside the fixture. Production activation and streaming are separate checks below. A cell in `allowed` may become wet in this solve. Setting it to all open cells computes the eventual target. Restricting it to already wet positions tests which old water can still supply a stream.

```text
solve(snapshot, allowed, enabledDestinations):
    reach = DRY everywhere
    support = all solids and the world floor
    vertical = empty set
    for each real source s:
        reach[s] = 7

    repeat until a full pass adds or improves nothing:
        for each real source s:
            if below(s) in support: add s to support

        for each wet p, including real sources:
            q = below(p)
            if mayEnter(p, q):
                improve reach[q] to 7
                if source(p) or p in vertical: add q to vertical

            if below(p) in support and reach[p] > 0:
                for each horizontal neighbour q where mayEnter(p, q):
                    improve reach[q] to max(reach[q], reach[p] - 1)

        for each complete wet pocket C within one height:
            if supportsUpperLayer(C):
                add all of C to support together

    return reach, support, vertical

supportsUpperLayer(C):
    inlets = empty set of (source, direction) pairs
    for each p in C:
        if below(p) outside support: return false
        for each horizontal neighbour b of p outside C:
            if solid(b): continue
            if not source(b) or b outside support: return false
            if mayEnter(b, p): add (b, direction from b to p) to inlets
    return C intersects vertical
           or two pairs in inlets differ in both source and direction

mayEnter(p, q):
    return open(q) and q in allowed
           and (not source(p) or q in enabledDestinations or reach[q] != DRY)
```

A dry cell requires an enabled destination for its first direct source feed. Once a flow reaches it by another route, a neighbouring source can improve its reach. A source has its own supply. The path above another source can stop there. Vertical evidence records existence of a direct fall independently of which route won the reach comparison. Resolve ties in surface classification from the final facts. A work queue may change the order in which facts are found.

**Why this should settle.** In a finite fixture each open cell has at most eight reach improvements, one vertical flag and one grant of support. Geometry fixes the pocket boundaries. No rule removes evidence within a solve. Every fair schedule must eventually discover any finite proof. This argument covers the reference model with fixed inputs. It does not prove that an optimized implementation found all dependencies, that a particular frame budget is adequate or that unloaded chunks will ever return.

## Dry runs

The cross-sections show the middle row of a 5 × 5 interior. The other rows have the same stone perimeter. `S` is a real source, `o` a removed source, `~` verified water, `#` stone and `>` the opened outlet.

```text
   A · centre removed        B · deeper pool with outlet
50     #SSoSS#                       #SSSSS>
49     #~~~~~#                       #~~~~~#
48     #######                       #~~~~~#
47     #######                       #######
```

### A · Round 4 surface hole

Use Lake150, x = −2…2, z = 12…16, y = 50, with the floor and walls from [the review](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7668705301). Remove (0, 50, 14).

| Pass | Available proof                                                              | Result                                                                                               |
| ---- | ---------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------- |
| 1    | The floor at 48 is solid. Twenty-four source columns reach 49 directly.      | The centre at 49 can receive water sideways over the floor, even while the top is dry.               |
| 2    | All 25 squares at 49 are wet, grounded, walled and vertically fed somewhere. | Certify the whole layer. The temporary horizontal centre is a member.                                |
| 3    | The four top neighbours now have support.                                    | One horizontal step wets the top centre with 6 remaining, equivalent to `FLOW + 1`.                  |
| 4    | The repaired top feeds down.                                                 | The lower centre can improve to full vertical reach. It was never required to do that before pass 2. |

Delay chunk (−1, 0) for two ticks. If its facts are missing, the pocket waits. When the chunk is available, resume the pending proof even if no stored block changed. The same 25 squares must qualify. Compare the entire final edit set and empty pending queues, including after another save while waiting.

### B · Round 4 deep outlet

Keep all 25 sources. Excavate both 49 and 48. The down paths reach 48 through 49 without needing sideways support. Stone at 47 grounds 48. Certify 48, then 49. Now (2, 50, 14) has a supported bed. Opening (3, 50, 14) receives one sideways step. The wall at 49 remains intact. With only one excavated layer the same outlet gets the same reach.

**Try to break it.** Breach a side below the surface into open air. The breached layer now has a dry edge or an unsupported drop. Revoke its old certificate by recomputing. A whole connected shelf may lose support and stop feeding an upper outlet while water drains below. This is a coarse block-game rule. If that effect is unacceptable in the pool playtest, revisit the definition of a pocket before optimizing it.

### C · A top repair with no water under it

A one-block-deep lake has sand directly underneath. In the 4 × 4 patch at x = −12…−9, z = 16…19, y = 21, the neighbouring sources feed the edge and then the middle. The filled pocket has a bed and source contact on multiple faces. The top is level even where it took two steps to arrive. A one-ended channel with only one inlet retains its slope. Neither decision consults the seed.

### D · A waterfall and a closed gate

For staggered sources at (0, 51, 15) and (−1, 50, 15) above a floor at 45, the falling columns have no bed until 46. Runoff at 46 reaches a dry perimeter. It cannot prop up 47, so the upper source cannot spread at 51. Removing one source leaves only paths from the other.

Close the gate at x = −2 after two waves in the review trench. The wet cell at −1 has no path in the new snapshot. It cannot propose entry into the poppy at x = 0. Processing the flower first or last gives the same result. If a second source reaches −1 through a longer wet route, preserve that route.

## From a settled answer to a playable wave

A correct final map alone is insufficient. Computing an entire future flood and immediately deleting every plant in it would repeat the mountain failure. Keep _permission to advance_ separate from _arrival_.

### Activate locally

Opening a world preserves its existing builds. A real source can be consulted as a boundary without waking every outlet along the coast. Represent an enabled outlet by its **destination cell**. All sources bordering that destination may feed it according to Rule 1.

- Seed destinations with existing derived water, pending destinations and the changed cell, its horizontal neighbours and the cell below. Placing a source enables the four sides and the down path. Apply the same stencil when an existing donor gains or loses a bed. Follow stacked sources upward as far as their support can change.
- Include the old and new wet components touched by a split or join, including any source columns resting on them. Wake destinations beside affected donors even if a donor's stored level is unchanged. Merely reading an untouched source as a wall does not activate its other outlets.
- A verified flowing cell can advance into a new neighbour. The arrival allows neighbouring sources to contribute to that cell as well. Preserve outstanding destinations until resolved, including ones waiting for support. Discard them when the affected work is settled and no missing dependency can change that answer.

The production reference test must use the same enabled destinations as the game. A fixture with all sources enabled is suitable for checking the physics alone. Using that mode for an old creative world could flood previously inactive builds.

### Advance one edge at a time

```text
on edit or restored pending work:
    capture changed geometry, prior committed wet cells P and enabled destinations
    invalidate affected proofs, including old routes and both sides of a new wall
    live = solve(snapshot, P, enabledDestinations)
    queue work for affected live donors, changed beds and unsupported old water

on one logical wave:
    read one version of live and committed water
    collect legal one-edge arrivals from verified, already wet donors
    defer unloaded destinations by chunk
    if any required input is unknown: suspend that dependent work
    if a player edit superseded the version: discard its unpublished work and restart
    commit arrivals and drainage for the completed batch
    remove plants only at newly committed wet coordinates
    extend proofs over the new wet set before those arrivals may feed another wave
    queue downstream work for every new supply or support fact
    stop once no arrivals, withdrawals, proof changes or dependent wakeups remain
```

For a finite reference world, use a barrier between logical waves. An arrival in a wave cannot send water again in that wave. Recompute from scratch for the reference. The optimized version may reuse proven facts during pure growth. A withdrawal removes only unproven water, which no live proof depends on. If an old route and a new, longer, already wet route coexist, verify both before showing any dry frame.

**A useful cross-check.** With fixed geometry and enabled destinations, compare repeated one-edge waves to a single unrestricted reference solve. Every published arrival has a finite supply proof. Conversely, when the waves have stopped, any missing reachable cell would need a first untraversed edge from a proven donor. That edge should have scheduled another wave. Run this comparison with all dependencies available before introducing chunk pauses.

In the one-tick mountain case, the initial wave reaches just four neighbours. Remove the source before the next wave. The fresh solve has no seed reaching those four cells. They drain without a fifth arrival or a lost plant. For the delayed bend, the refill below the source is a new fact. It wakes the bend and then the outlet even if the bend ends up with the same numerical reach it had before.

**Determinism boundary.** Compare identical player edits at identical logical wave boundaries, starting with the same saved water, plants and pending work. For fixed inputs, eventual reach and support should agree after all relevant regions resume. Exact wall-clock arrival while a region is paused can differ. A flower already washed away before the player closes a gate stays gone. Two histories that differed in actual arrivals need not have identical plants. A disconnected path destroying a fresh flower in either history is a failure.

### Make the production work incremental

1. **Find the affected area.** Start from the edit and saved frontier. Follow old wet links in both directions, component memberships, support above, and real supply paths to their boundaries. Inspect the old neighbours _before_ replacing a block so that cutting a channel cannot hide the disconnected half. Record the dry boundary of incomplete pockets. New arrivals extend the area. A missed dependency is a correctness bug. Use a conservative larger area whenever the smaller one cannot be justified.
2. **Use queues of improvements.** A change to reach wakes downward and eligible side edges. A new grounded cell wakes the member above. Completion of a pocket wakes every donor resting on it. Track missing members and dry boundary contacts. Merge connected wet sets on growth and invalidate affected sets on splits. An edit to a source must also revisit the perimeter contacts used for surface shape.
3. **Pause at real dependencies.** An unloaded dry destination waits. A previously wet offscreen feeder may be checked against its saved geometry, edits and live path. Record which job depends on a missing chunk. Loading it resumes the job even with zero cell writes. Unrelated regions keep progressing. Each job carries the input version it examined. Late worker responses and old proposals cannot change blocks or plants.
4. **Bound actual operations.** Start with the current 100 ms cadence, 192 queued cells per tick and two mesh rebuilds per frame, including clicks. Count neighbour visits, component walks and cache misses separately. Slice long searches with a resumable cursor and an elapsed-time limit. Aim initially for at most 4 ms of main-thread simulation per frame and measure input latency. This is a proposed target. If necessary, transfer the scans to a worker. Never generate a cold chain of dozens of remote chunks synchronously on the main thread.
5. **Keep memory and save cost bounded.** Retain the 64-chunk offscreen cache with padding invalidation. Tag dependencies with revisions. On eviction, discard cached answers and keep the pending destination. On a cache miss read the required data asynchronously. Check that a path longer than the cache can make progress without restarting at its first cell.

The simple bound on a reference cell's improvements says nothing about the cost of discovering a large pocket. Rescanning the whole wet area after each new cell can become quadratic. Measure component visits, repeated reads, maximum queue size and worst frame time. An optimization that only improves median tick time can still produce visible stalls.

## Integration and persistence

| Area                                                                   | Proposed change                                                                                                                                                                                                                                                           |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Water](../src/water.ts)                                               | Separate source reach, pocket support and the scheduler. Retire local guesses from `submerged()` and inferred connectivity from old flow IDs once the replacement passes comparison.                                                                                      |
| [World edits](../src/world.ts) and [view](../src/view.ts)              | Supply current geometry, edits and chunk revisions. Preserve padded borders, stale-job rejection, player mesh priority and pruned air edits.                                                                                                                              |
| [Mesh](../src/mesh.ts) and [terrain worker](../src/generate.worker.ts) | Provide an explicit derived standing-surface mask, including the one-cell border. A certified top uses 0.88 block height. Keep the existing stream slope, shared corner heights and triangle diagonal for fog. Rebuild on a mask change even if the flow ID is unchanged. |
| [Saves](../src/save.ts) and [storage](../src/storage.ts)               | Keep stable block IDs, ownership by chunk, atomic edit and pending-work writes, and dirty-chunk autosave. Reconstruct transient evidence from committed cells and outstanding work. Never serialize a transient proof as a new source.                                    |

**Checkpoint exercise.** Save while a large pocket is waiting for one border. Persist the last committed wet map, the current player edits and enough destinations to restart the unfinished wave, including both sides of a cut. Leave a restart marker pending until the corresponding publication commits. Save from the same version in one transaction. Reopen with chunks arriving in reverse order. Recompute the unpublished work. No speculative plant loss or partial proof survives. Reconstruct surface masks for existing wet areas on load without enabling new outlets. Avoid publishing an unverified sloped surface for a known repaired pool.

First try representing restart destinations with the current per-chunk cell lists. Verify that pausing, restoring and exporting midway preserve the enabled outlets and any partially published wave. If two different required continuations produce the same save, the representation is insufficient. Add a versioned per-chunk continuation record with explicit migration and round-trip tests before adopting that optimization. A simpler first implementation can publish each affected logical wave atomically and resume the unfinished wave from its start. Independent jobs need separate publication boundaries so an unloaded chunk cannot freeze the world.

## Review plan before replacing the solver

Write the reference as a deliberately slow whole-fixture scan. It should not import the production reach, support, cache or scheduling logic. Use independently specified expected maps for the small examples. Matching two implementations of a mistaken rule is possible.

| Test family                                                                           | Required observations                                                                                                                                                                                                                                                           |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Issue acceptance](https://github.com/theseventhwave/mycraft/issues/8)                | Lake hole levels out, seven steps and a drop work, dam and second source work, no idle ticks, Little Lodge stays dry, Waterworks fills and drains.                                                                                                                              |
| [Round 1](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7649095198) | Four underwater repairs still support the top. Clicks respect two meshes per frame. With 250,000 paused cells, a local repair proceeds and stationary saves skip unchanged chunks. Drainage preserves mined blocks and washed plants only.                                      |
| [Round 2](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7649643682) | One-tick mountain source causes no new flooding. Gate protects the poppy in either queue order. Thirteen underwater repairs, staggered sources, deep 4 × 4 patch and shallow stream fog pass.                                                                                   |
| [Round 3](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7656728566) | Six cells refill past the paused bend. Excavated sand bed and shallow 4 × 4 patch work. Verify the 200-block spillway with a cold cache, reused chunks, border edits and a path exceeding cache capacity.                                                                       |
| [Round 4](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7668705301) | Both pool depths feed the outlet. The centre heals across the two-tick delay. Repeat after translating the pool away from the seam and onto a four-chunk corner.                                                                                                                |
| New adversarial tests                                                                 | Open a wall below the waterline, dig through the floor, make a roofed tunnel, split and join pockets, form a ring without a source, remove the last source and try the one-source oversized pool. Compare an identical built and generated basin with different edit histories. |

For each small fixture run forward, reversed and seeded random queue orders with budgets 1, 2, 191, 192 and 193. Save before and after each wave, interrupt a component scan, and delay each relevant chunk in turn. Compare final reach, support, surface corners, plants, sorted edits and empty pending work after all chunks return. Verify no new work on a further idle tick. Record the seed and minimize any mismatch into a permanent regression.

### Suggested implementation sequence

1. **Review the rules.** Try to find a shape for which a complete, supported layer should still act like a stream, or a leaking shelf should remain partly supported.
2. **Prove the small cases executable.** Add the two round-four reproductions against the existing game and an independent model under tests. Stop if the reference model cannot satisfy the expected maps. Revise the rule here first.
3. **Compare the incremental model.** Add randomized and interrupted runs, then compare the optimized scheduler to the reference with identical activation and wave inputs. Reject unexplained differences.
4. **Integrate and measure.** Preserve the existing 40 tests. Exercise the worker, save migrations, exports, interrupted autosaves and the production playtest. Measure long frames on the target devices when available. Keep automated pointer-lock tests isolated from the owner's active desktop.
5. **Return to issue #8 for review.** Include measurements, counterexamples and any rule changes. Keep the feature branch unmerged until owner review. River generation belongs to [issue #9](https://github.com/theseventhwave/mycraft/issues/9).

**Recommendation for this review.** Accept or challenge the pocket rule and the one-source limit first. The most important implementation risk is invalidating too little after a dam, a floor change or a delayed chunk. The most important performance risk is scanning an entire connected body on every wave. A small reference solver and a repeatable comparison harness are the next deliverables.
