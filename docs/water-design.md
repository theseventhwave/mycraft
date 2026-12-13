# Dynamic water · Design dry run 3

**Design proposal for [issue #8](https://github.com/theseventhwave/mycraft/issues/8) · 13 December 2026**

[Second dry run](https://github.com/theseventhwave/mycraft/blob/86b0dd690cfb46eee3f827aa9d38523680e3bea3/docs/water-design.md) · [Review under consideration](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7670287007) · [Game baseline](https://github.com/theseventhwave/mycraft/tree/5fb9138) · [PR #18](https://github.com/theseventhwave/mycraft/pull/18)

**Recommendation.** Keep the fixed-point supply calculation. Replace the eight-step containment test with a search for an actual opening. Save the result of support separately from how far water can still travel. Commit every immediate destination of a donor in the same wave, including a destination just outside the view.

This document is a dry run. The outcomes below are hand-worked predictions. No replacement model or game code has been written. The original [round 4 game failures](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7668705301) remain open.

[Containment](#containment) · [Reference algorithm](#reference-algorithm) · [Airborne outlets](#airborne-outlets) · [Cold loads](#cold-loads) · [Wave boundaries](#wave-boundaries) · [Review gates](#review-gates)

## The four decisions

| Review finding                                | Decision                                                                                             | Observable test                                                              |
| --------------------------------------------- | ---------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Five waterfalls cover the old search radius   | Follow the wet floor to its real perimeter. Any dry opening defeats retention.                       | All four gaps one layer above the landing stay dry.                          |
| A second fall hides a channel's dry end       | Traverse every derived fall exactly like other flow, including cells with maximum reach.             | No bridge at x = 1 and no water on top of the wall.                          |
| Identical reaches can have different surfaces | Encode eight distances times two support states in the saved cell byte.                              | Load the inlet alone. The closed trough is level and the open trough slopes. |
| A flower's survival depends on chunk arrival  | A wave is indivisible across its immediate destinations. Delay the next step from an offscreen cell. | Once the west arrival commits, the eastern flower is already gone.           |

The main trade-off is cost. A valid enclosure can extend arbitrarily far. A fixed search radius cannot prove it. We can limit work per frame and resume the search, but cannot promise every decision will complete in a single tick.

## Containment

### Three separate questions

1. **Can water arrive?** A source has seven horizontal steps. A down step from any verified donor restores seven. A sideways step consumes one and requires a bed under the donor. A cell with zero remaining can still fall. Use the greatest verified remaining reach. Water never moves up.
2. **Can it carry the next layer?** A bed is a solid immediately below or water below that has proved support. A real source on a bed supports the next layer. Derived water needs a bed and a retained layer. Even a fresh waterfall with seven remaining must pass the containment test.
3. **How high should it look?** Render a source or a supported surface level at 0.88 blocks. Use the existing distance slope for unsupported flow. A level surface still consumes reach. Water with another wet cell above it fills the block visually. Use the same corner heights, diagonal and padding for mesh and camera fog.

A real source is a permanent, player-removable block at a specific height. A fall is water delivered from above. They can have the same reach but have different lifetimes. Classify by the current block, never by its original terrain, its inlet direction or its distance score.

### A horizontal slice

At a fixed height, walk through non-solid, non-source cells connected by shared horizontal faces. Every encountered cell must be wet and have a bed. Explore through bends, junctions, falling columns and squares with zero reach. A single dry cell or missing bed encountered before a valid boundary leaves the slice open. A missing chunk means the answer is pending.

Three kinds of boundary can close a path.

- **A solid wall.** No water crosses it.
- **A grounded permanent source at this height.** This square stays full in its own right and has a proven bed. It is a fixed water level at the boundary. Its outward flow still needs permission. An unsupported source cannot close the path.
- **A flooded entrance to a covered passage** satisfying the exact geometry below.

When every path closes, grant support to the whole visited set together. Do not require an existing upper layer, a particular number of inlets or any minimum remaining reach. These requirements used to make an upper repair depend on itself. A newly filled lower square can receive water sideways over stone before the layer earns support.

There is an intentional difference between a spring **placed in** the floor-level channel and a tap suspended above it. Placing a grounded source at x = 2 in the channel can hold the short reach on its closed side. Suspending the source over x = 2 cannot. This is a gameplay decision about the persistent source block. Include this comparison in review.

### Linked pools and covered passages

A wall pierced by a submerged pipe presents a choice. If every submerged connection joins the two surface checks, a distant leak can once again disable a separately supplied pool. If any wet connection divides them, ordinary waterfalls become retaining walls. Use one explicit building rule for a pipe.

For this proposal a pipe is a straight, one-block-wide, one-block-high passage through solid material. Compute its shape using **solids alone**.

- Every interior cell has solid floor, roof and both transverse side walls. The two axial neighbours are passable. Follow the maximal straight run, even across chunk seams.
- Both ends must open into wider spaces. At the first cell beyond each end, both transverse neighbours must be passable. A roof placed across an otherwise one-wide trench fails this test. Air, plants, real sources and derived water all count as passable for shape.
- At a room's entrance, the first cell inside the pipe must actually be wet and grounded for that room to close its surface check there. A dry entrance fails. A missing far end delays a positive pipe classification. If the walk can already prove closure by traversing the entire passage without a cut, that stronger proof suffices. A pipe cell with a solid roof never needs to carry water above it.
- Flow still travels along the entire pipe at the normal cost. No reach is renewed. Each room must independently prove its own wet area. A wet entrance cannot supply a dry room on the other side without a real path.

This is a deliberately narrow convention for continuously supplied pools. It models a flooded pipe mouth as a controlled outlet. It does not simulate pressure or finite tank drainage. In a long pipe, one end can be wet while the middle is dry. This never permits flow to jump the gap.

**Limit.** An open cut, a missing roof, a wide gap or a bend does not get this exemption. Two basins sharing an unbroken open layer can lose support together. This narrows the second draft's independence claim to an actual separating structure. Test both versions of the linked-pool example. If players expect a different boundary, settle that choice before adding more exceptions.

### Why these boundaries

| Alternative                                            | Disqualifying example                                                                                                        |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------- |
| Increase the search radius                             | More taps can cover any fixed radius. The second fall in the channel also ended the old search before the radius mattered.   |
| Count downward arrivals as walls                       | A pair of falls in a narrow trench can build an airborne bridge.                                                             |
| Treat a chunk edge as a boundary                       | A camera movement changes whether the basin is closed.                                                                       |
| Require a single sealed component across every passage | A submerged connection transmits failure through two otherwise separate rooms.                                               |
| Use current material and passage geometry              | The proposed search can inspect a large area. It has a concrete failure witness or a complete boundary to show the reviewer. |

## Reference algorithm

Use finite fixtures with explicit walls or open exits. In a fixture an open edge leads to a designated dry exterior. Never seal a fixture by silently truncating its coordinates. In the game an unread neighbour is unknown. Keep old flow positions for animation, but start each fresh proof from current solids, sources and outlet permissions only.

An open cell is a passable cell other than a real source. Plants and old derived flow count as open. For an eventual solve all open cells are candidates. For revalidating currently wet donors, only committed derived cells are candidates. A dry candidate outside that set cannot be used as a shortcut through a basin.

```text
solve(snapshot, candidates):
    reach = DRY everywhere except real sources, which have 7
    holds = solids and the world floor
    classify pipe geometry from solids

    repeat until a pass adds no facts:
        read the previous pass and accumulate improvements
        for each wet p, including sources:
            if mayEnter(p, below(p)): offer 7 below p
            if bed(p) and reach[p] > 0:
                for each side q where mayEnter(p, q):
                    offer reach[p] - 1 to q
            if source(p) and bed(p): grant support to p

        for each wet ordinary cell p:
            result = inspectSlice(p)
            if result is CLOSED: grant support to every visited cell

        take the maximum reach offered and union all support grants

    return reach, holds

bed(p) = below(p) in holds
ordinary(p) = passable(p) and not source(p) and not pipeInterior(p)
mayEnter(p, q) = q is open and q in candidates and
                 (not source(p) or permitted(p, direction to q))
```

```text
inspectSlice(start):
    queue = [start]
    visited = empty
    while queue is not empty:
        p = take one cell
        if p in visited: continue
        if p or a required fact is unavailable: return WAIT with dependency
        if solid(p): continue
        if dry(p) or not bed(p): return OPEN with witness p
        if source(p) or pipeInterior(p): continue
        add p to visited
        enqueue all four horizontal neighbours of p
    return CLOSED with visited
```

Pipe interiors may receive and transmit water exactly like other cells. They are excluded only from the surface walk. If a source lies in a pipe, apply its source permissions in the supply calculation. Never use `reach == 7` as a termination condition. For an open result, record the witness and retry when that fact changes. A failed check cannot permanently veto a later proof.

**Unknown and dry differ.** The finite reference has all inputs. For streamed evaluation, an incomplete dependency can neither grant support nor justify an irreversible withdrawal. Resolve it asynchronously, validate its revision and repeat the affected work. Do not treat an empty ready queue with outstanding dependencies as settlement.

### Properties to challenge

- **Termination.** In a finite snapshot, each cell has at most eight reach improvements and one support grant. Pipe shape and source identity are fixed for that solve. A complete enclosure stays complete as facts grow. Every fair order finds the least solution. Walls removed or sources withdrawn require a fresh proof of the affected area.
- **Adding a source.** Place a fully armed source in an open square without changing solids. Any old supply path through it can restart there with seven steps. Pipe geometry stays unchanged. If that square belonged to a previously closed slice, it already had a bed. The new boundary can split the old proof into smaller valid proofs. No inlet count or directional witness can be lost. Replay old proofs in order to check this claim.
- **Depth.** Lower a sealed pool's floor uniformly, preserve the walls and entry paths, and require that the falling inlets can cover the new floor within reach. The bottom fills first. Repeating the same argument restores each higher layer. A hole into a cave changes the premise.
- **Independence.** A room whose entrance stays flooded and whose own supply, floor and enclosing structure survive can keep its support when the far room leaks. If it depended on water arriving through the pipe, losing that supply can legitimately drain it.

## Airborne outlets

### Five taps above an open floor

Use stone at y = 0. Suspend taps at y = 4 over (0,0), (±2,0) and (0,±2). At y = 1 the previous eight-step check passed even though the floor extends into dry space.

```text
east from the centre, z = 0
x                  0  1  2  3  4  5  6  7  8  9  10
remaining at y=1   7  6  7  6  5  4  3  2  1  0  dry
```

The square at 2 is a landing. Traverse it. The dry square at 10 defeats the claim at 0. This one path suffices even though every square in the old diamond is wet. At y = 2 all four gaps (±1,0) and (0,±1) remain dry. Add more falling taps and move the witness farther away. The search must still reach an opening, or show a real enclosure.

### Two falls in a one-wide channel

At y = 1, x = 0…12 has a solid floor, side walls and a west end wall. Leave the tops of those walls exposed. Drop water at x = 0 and 2 from y = 4.

| Setup                                 | First dry square        | Predicted result at y = 2                                                       |
| ------------------------------------- | ----------------------- | ------------------------------------------------------------------------------- |
| Only the first fall                   | 8                       | Gap at 1 dry. Wall tops dry.                                                    |
| Both falls                            | 10                      | Walk through 2 to 10. Same dry gap and wall tops.                               |
| Both falls, end sealed by stone at 10 | None in the fed section | Cells 0…9 are wet over stone. The trough can fill, bridge the gap and overflow. |
| Both falls, only a roof placed at 2   | 10                      | The straight channel has no widened mouths. No pipe boundary.                   |

For the sealed positive control, 0 at y = 2 has seven remaining, 1 receives six and a wall top beside 1 can receive five. Test this arrival as well. An algorithm that simply forbids overflow would pass the negative cases for the wrong reason.

## Cold loads

### Save both reach and support

Use the remaining range of the existing unsigned cell byte for derived water in a **new version**. Store distance spent as `7 - remaining`. Use the low three bits for distance and bit 3 for committed support.

| Saved value | Meaning                                                                                          |
| ----------- | ------------------------------------------------------------------------------------------------ |
| 5           | Real source. Its permissions live separately. Its bed is always rechecked before simulation use. |
| 239         | Legacy preview value only. Reclassify during migration.                                          |
| 240…247     | Derived, unsupported. Distance 0…7.                                                              |
| 248…255     | Derived, supported. Distance 0…7.                                                                |

```text
encode(remaining, supported) = 240 + (7 - remaining) + (8 if supported else 0)
distance(id) = id AND 7
remaining(id) = 7 - distance(id)
supported(id) = (id AND 8) != 0
```

Decode only after checking the version and the derived range. Current [block definitions](../src/blocks.ts) and [save validation](../src/save.ts) do not implement this table. Version 1 must continue rejecting 248…255. Reserve 255 as valid water in the new version, never an unknown-cell sentinel. Reject all flow IDs in the inventory. Audit any subtraction from FLOW and any check for FILLED. Test all sixteen encodings and every version boundary.

The saved bit records **appearance at a committed wave**. It cannot authorize a new arrival. Recompute supply and support before advancing. A support-only toggle changes the cell byte and must dirty the owner, the corresponding mesh borders, and the save even if distance did not change.

### Trough across a seam

Place the source at world x = 12. Use local offsets 1…7 for flow and 8 for a wall or dry opening. The wall is at world x = 20, beyond the inlet chunk's one-cell padding. Load only the inlet chunk and its stored border. Keep the pending queue empty.

| Offset | Remaining | Wall at 8 | Dry opening at 8 |
| ------ | --------- | --------- | ---------------- |
| 1      | 6         | 249       | 241              |
| 2      | 5         | 250       | 242              |
| 3      | 4         | 251       | 243              |
| 7      | 0         | 255       | 247              |

At the middle of offset 3, the closed case is level at 0.88. The open case slopes between 0.78 and 0.68. An eye at 0.80 is submerged only in the closed case. Compare the first mesh, camera fog and border vertices against the pre-save view. The renderer needs no distant geometry for this read. An empty queue stays empty.

Also open the distant wall after a settled save. A topology edit must invalidate affected old and new slices, including their offscreen members. Keep the last committed visual snapshot until the revised result publishes. A mid-recheck save must preserve the unfinished work. Reloading the inlet after publication must see the new bytes even if its mesh was absent at the time.

## Wave boundaries

### Commit all immediate arrivals together

Choose a shared commit boundary for dependent arrivals. If a tap at the edge of a chunk can send water both east and west, those arrivals are siblings. Both count as wave 1. Ownership determines where a change is stored. It cannot decide which sibling commits first.

**Proposed change to streaming.** An active donor may write its immediate arrival one cell into an unloaded chunk. The next step **from** that new cell waits for its owner to resume. This allows a flower just outside view to be washed away. It prevents a continuing simulation of distant terrain. A strict freeze at the last visible cell would require either holding the west side indefinitely or adopting different histories for the two sides.

Take the full active affected set as one batch in the reference fixture. In production, separate jobs only if their reads, writes, support proofs and opening events are independent. Merge jobs sharing a destination or dependency before publication. If independence is uncertain, wait. No unrelated remote backlog belongs to the active wave.

```text
prepare(input revision, committed water P, active donors):
    verify current paths with solve(world, P)
    stage withdrawal of unproven old flow in the affected set
    for each active verified donor:
        collect every permitted one-edge arrival, including offscreen siblings
        obtain current target material and original block for each owner
    if required data is missing: suspend the batch with its restart seeds
    combine arrivals by best reach and remove duplicate plant effects
    re-solve over survivors and arrivals for the committed support bytes
    stage changed cells, lost plants, border updates and next-wave seeds
    never forward a new arrival during this wave

publish(batch):
    if any input revision changed: discard unpublished work and re-evaluate
    otherwise swap the affected world state together at one wave boundary
    put newly offscreen donors in their owners' paused queues
    expose exactly this committed revision to saving and export
```

A read of an offscreen owner needs current terrain and edits, not a rendered mesh. The current [Landscape.write](../src/view.ts) assumes a resident owner. The new path must stage the owning edit against its generated base, update [Changes](../src/world.ts) and every resident halo, and invalidate cached terrain and obsolete worker replies. Never delete a washed-away plant's air override on drainage. The existing two-mesh frame budget can delay drawing. Simulation and saving observe one logical commit regardless of when each mesh is drawn.

### Flower at the boundary

Put an armed tap at x = 15 with an open west neighbour at 14 and a flower at 16. Keep the other sides closed and the floor solid. For both schedules, remove the tap, checkpoint and then let all work settle.

| When the tap is removed                                                | East loaded                                                | East unloaded or slow                                                                |
| ---------------------------------------------------------------------- | ---------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Before wave 1 publishes                                                | Neither arrival commits. Flower survives.                  | Cancel both staged arrivals, even if west was computed first. Flower survives.       |
| After wave 1 publishes                                                 | Both arrivals committed. Flower stays gone after drainage. | East's owning edit is already committed. Flower stays gone after drainage.           |
| Save while east is being read, restore, then remove before publication | Same pre-wave outcome.                                     | Restore the pre-wave snapshot and restart seeds. No west-only state can be restored. |

In the last row, force a pause immediately before publication in the loaded control. In the post-wave case, checkpoint once before removal and again after removal. Both saves must show the plant already gone. At rest the original plant position is an explicit air edit.

**Limit of the guarantee.** A second flower at x = 17 needs a second departure from x = 16. With the owner paused, that departure has not happened. Comparing histories merely by counting west-side ticks would be invalid. Compare the same committed donor batches and player edits when testing irreversible plant loss. For fixed geometry require the same final water and support after every pending region resumes. Test the second flower separately with removal before and after its own departure batch.

## Activation and persistence

Keep the second draft's five permission bits per real source, one for each horizontal face and one below. Newly placed sources arm all faces. Existing dormant sources start closed. Digging a solid or removing a source opens only those adjacent source faces pointing directly into the newly open cell. Closing a path blocks flow but preserves permission. Removing a source deletes its mask. A recheck, another stream's arrival, a cosmetic wall replacement or a reload grants no permissions.

The original counterexample still matters. Place a dormant tap at x = 0, air at 1 and a wall at 2. Replace the wall with a different solid. Even if 1 is pending, saved and resumed, it must stay dry. In the positive case build and remove a block at 1 itself. The tap can then flow east. Resolve a cross-border face change against the edit's own snapshot or persist that explicit event before acknowledging the edit.

### Checkpoint contract

- Propose portable format **2**, separate from an IndexedDB upgrade from **3 to 4**. Store encoded water in the ordinary edit chunks. Store sparse permissions, restart seeds and any outstanding opening events by owner. Keep a revision with each affected batch. Do not serialize an uncommitted write set as settled cells.
- Freeze player state, changes, masks, paused work and restart records at the same commit boundary. Write the dirty owners and world revision in one [IndexedDB transaction](../src/storage.ts). Fence concurrent saves and preserve changes made after the snapshot. Export the same revision. A failed save leaves the previous complete checkpoint.
- Saving during preparation retains the last committed state and enough input to restart the entire unpublished batch, including siblings and offscreen destinations. On restore, resume the saved batch even if chunk load order changes. A subsequent authoritative edit cancels superseded proposals.
- On a settled version-2 load, decode the committed bytes and padded border edits before the worker's first mesh and the camera's first fog query. Use those same bytes for both. A stored support bit never seeds a new physics proof. Validate version, coordinates, ownership, masks, source identity and range on import. Inconsistent imported evidence must be revalidated before it can cause a new write.
- Old v0.1 worlds with no derived water remain unchanged and dormant. Preview saves with flow IDs 239–247 lack at least one piece of evidence. Reconstruct support and distance together in a separate migration pass before publishing affected surfaces. A single FILLED value cannot recover the old distance. Read dependency chunks as needed. Do not infer permission from pending coordinates.
- **Unresolved legacy choice.** A preview save can lack the information to distinguish an armed outlet before its first arrival from a dormant outlet awaiting inspection. Preserve the original file. Trial migration on a copy with only direct source faces into committed flow enabled. This can miss a pending first discharge or falsely authorize a neighbouring tap. Report ambiguous cases and agree a policy before shipping. No lossless recovery claim is justified.

## Tests carried forward

| Fixture                                                                                                                         | Expected result under this design                                                                                                                                                                                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [First design review](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7669878601) · five-cell, two-layer trough | The lower layer fills over stone with remaining reaches at least 7, 6, 5, 4, 3. Walls close it. Adding a grounded bottom source under the tap cannot drain the other four. The upper layer fills, then every lower square receives 7 from above.                                                                                                                                                                                       |
| Two linked pools                                                                                                                | Use 5 × 5 rooms at y = 49 with solid floors at 48 and a source surface at 50. At x = 5 on the centre row leave a flooded passage with stone roof, floor and side walls. The two mouths open into the rooms. Breach the far wall into a drop. Only the far room loses containment. The near outlet still works and a centre hole refills. Remove the pipe roof and expect shared failure if there is now a continuous path to the drop. |
| Converging trenches and shaft                                                                                                   | Equal fully wetted closed shapes settle alike regardless of inlet compass directions. A closed shaft fed sideways gains support one layer at a time from the bottom. A lip reached in one step sends 5 to the next cell. A source directly at the lip sends 6.                                                                                                                                                                         |
| [Round 4](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7668705301) · built pool                              | At 49 the lower centre receives 6 sideways over the stone floor. All 25 members are wet and the walls close the layer. The missing top receives 6, then the lower centre improves to 7. With an extra layer, prove 48 before 49. Both rim outlets get 6. Repeat with a two-tick delay, a save during the wait and a four-chunk corner.                                                                                                 |
| [Round 3](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7656728566)                                           | Refill the six squares beyond the paused bend. Repair the excavated lake bed and the shallow 4 × 4 patch. Verify the 200-block spillway under cold reads, eviction and border edits.                                                                                                                                                                                                                                                   |
| [Round 2](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7649643682)                                           | A one-tick mountain source leaves four neighbours, then no further arrivals or plant loss. A shut gate protects the poppy. Independent supply survives. Check staggered falls, submerged repairs, deep surfaces and sloped fog.                                                                                                                                                                                                        |
| [Round 1](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7649095198)                                           | Preserve the two-mesh frame budget, 250,000 paused-cell isolation, dirty-only autosaves and generated-air pruning. Keep Little Lodge dry and Waterworks playable.                                                                                                                                                                                                                                                                      |

## Review gates

1. **Attack the boundaries first.** Test the two airborne failures and their positive controls. Move a permanent spring from the channel floor to one block above it. Open a second path around a pipe. Remove a side wall, roof or floor. Try two chambers plus a narrow roofed drain into a broad flat area. Check whether the proposed difference between a submerged pipe and an open cut is acceptable gameplay.
2. **Then build an independent reference.** Specify expected maps by hand. Compare a complete horizontal component enumeration against the wet walk. Exhaust small rooms, holes and source insertions. Rotate, reflect and translate fixtures. Reject any loss on adding a fully armed source. Compare final reach and support after wave-by-wave growth with the unrestricted solve. Keep the smallest failing maps. Do not import the production solver into the reference.
3. **Verify persistence separately.** Round-trip all 16 flow bytes, masks, empty and paused queues, concurrent saves and each interruption point of the flower example. Test cold mesh and fog on both sides of zero. Confirm an idle reload emits no edits. Retain all 40 existing test scenarios. Where a raw ID changes, assert decoded reach and support explicitly and retain separate legacy format tests.
4. **Only then optimize.** Make the horizontal walk iterative and resumable. Stop on a witnessed opening, remember the dependency and avoid a scan of dry terrain. Cache complete boundaries per input version. Invalidate old and new sides on a split, merge or change to any part of a pipe. Share work across a slice. Never restart a large scan at its first cell after a yield.
5. **Measure the worst case.** A fully wet enclosed floor may require visiting every cell. A 192-cell work slice every 100 ms cannot by itself guarantee responsiveness. Budget neighbour visits and elapsed time, move heavy work off the main thread, preserve the 64-chunk cache and measure first arrival, time to settle, input delay, memory and longest frame. Verify progress beyond cache capacity. Keep browser input automation off the owner's active desktop.

**Request for the next reviewer.** Please post concrete counterexamples on [issue #8](https://github.com/theseventhwave/mycraft/issues/8). Include the starting geometry, player edits, expected result and the first rule that disagrees. The highest-risk decisions are the fixed level at a permanent source, the covered-passage convention and the offscreen commit boundary.
