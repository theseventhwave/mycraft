# Dynamic water · Design dry run 2

**Proposed rules for [issue #8](https://github.com/theseventhwave/mycraft/issues/8) · 13 December 2026**

[First design](https://github.com/theseventhwave/mycraft/blob/294f44d749d01f79bbbf238ff6c61f4e4525991d/docs/water-design.md) · [Five design findings](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7669878601) · [Game under review](https://github.com/theseventhwave/mycraft/tree/5fb9138) · [PR #18](https://github.com/theseventhwave/mycraft/pull/18)

**Recommendation.** Prototype a local rule for support. Keep the fixed-point calculation of supply. Remove whole-layer certification, inlet counts, compass directions and the requirement for a straight line to a tap. Give each source explicit permission to discharge through particular faces.

This is a paper design. The examples predict what the independent reference model should do. The game still has the two [round 4 failures](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7668705301). Build and challenge the reference model before work on the production scheduler.

[Properties](#properties-to-test) · [Local rule](#a-local-rule-for-support) · [Pseudocode](#reference-model) · [Five counterexamples](#review-counterexamples) · [Tests](#implementation-gates)

## What changes for the players

- A single tap still reaches seven blocks across level ground. A drop renews its reach. A closed, fully wetted trough can settle level even if it has only one inlet. A long, partly dry trench slopes toward its dry end.
- Water arriving over a lip can fill a narrow stone shaft from the bottom up. An open waterfall spreads on the ground and keeps falling above it.
- A leak can affect the water near it. An independently replenished pool can keep its outlet working across a connecting passage.
- Replacing a wall with another solid block leaves a nearby dormant tap alone. Digging out the block directly against the tap opens that face.

These rules trade physical realism for predictable building. There is no conserved water volume, upward pressure or automatic creation of new sources. A level repair still spends reach.

## Properties to test

| Property                       | Exact claim                                                                                                                                                                                                                        | What would disprove it                                                              |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| More supply cannot drain water | With fixed solid geometry and existing permissions preserved, add a source at an open cell and enable its outgoing faces. Old wet cells stay wet, their best reach cannot fall, and old support survives.                          | A new tap dries even one formerly wet square.                                       |
| Enclosed depth                 | Lower the solid floor of a sealed, flat-bottomed pool uniformly, keeping walls, inlets and headroom intact. If fixed entry points over the footprint can cover the floor within reach, the original surface and outlet still work. | An extra enclosed layer cuts off the rim.                                           |
| Equivalent worlds              | Equal current geometry, sources and enabled faces give the same settled water. Origin, previous flow IDs, seed history and update order have no vote.                                                                              | Rebuilding a natural basin by hand changes the result with those inputs held equal. |
| Local independence             | With the beds fixed, a band of grounded full feeds across every connection isolates the local coverage checks on its near side. The near side must retain its own supply.                                                          | A distant dry square revokes support solely through connected-component membership. |
| Safe activation                | Inspection, chunk loading and saving cannot grant a source a new outlet.                                                                                                                                                           | A cosmetic edit starts a stream.                                                    |
| Determinism and rest           | For fixed inputs, all fair orders converge to the same least solution. After outstanding regions resume and settle, there is no idle simulation work.                                                                              | Queue reversal changes the final map or leaves recurring ticks.                     |

Two qualifications matter. Digging through a floor into a cave changes containment. It is outside the depth claim. Also, preserving dormant outlets requires an explicit input beyond the visible blocks. A legacy tap and a newly placed tap can look identical and have different permissions. Without that distinction, unconditional history independence and protection of old builds conflict.

## Choosing a support rule

| Rule examined                                                                                     | Counterexample or cost                                                                                                        | Decision                         |
| ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | -------------------------------- |
| Every connected cell must qualify together                                                        | One breach revokes an entire connected shelf.                                                                                 | Drop it.                         |
| Check only the four immediate neighbours                                                          | A fall's own runoff surrounds its landing after one step. A false floor can then climb up a waterfall.                        | Drop it.                         |
| Count sources or compare their directions                                                         | A bend before a chamber changes its classification. Adding a source can split the region being measured.                      | Drop it.                         |
| Check for an exposed edge within one more step than a stream can travel, stopping at fresh supply | A bounded, positive check. Its distance threshold and behaviour under broad sheets of falling water need adversarial testing. | Try this in the reference model. |

## A local rule for support

### Supply

Use current solids, real sources and open cells. Plants are passable. Existing derived water is open geometry. Treat the world floor as solid. Use shared faces only.

Each cell has a best remaining reach from **0 to 7**. Dry is below zero. Every source has 7. A verified downward move restores 7, including after lateral travel. A horizontal move costs one and requires a bed under the **donor**. A recipient may be over a ledge. A cell with zero reach can still fall. Approved paths compete by maximum remaining reach.

A **bed** under a cell means that the block immediately below is solid or has already proved it can support water. A source over a bed supports the block above it. A floating source may fall but cannot spread sideways or prop up another source.

### Containment

For a wet, non-source cell on a bed, look outward along the four horizontal directions. Check every path until it reaches one of these conditions.

1. A solid closes this path.
2. A wet cell on a bed with full reach closes this path. It has a fresh supply from a source or an actual downward arrival. Its own ability to hold up water is a separate question.
3. A dry square or a missing bed exposes this path. The starting cell does not earn support from this check.
4. After checking eight horizontal steps, stop. A path whose eight steps all have wet, grounded coverage passes.

All paths must pass. Start with the neighbours, so a falling column cannot end the check at itself. A wall blocks a path through it. An open route around it still counts. An unknown cell suspends the dependent decision until its inputs are available. It supplies no evidence either way.

**Why eight?** Seven steps of runoff can be produced by a single landing on an open floor. Checking only seven would let that stream certify its own landing. The eighth square on a straight, unbounded floor is dry. Eight is the smallest radius that catches this case under the current reach rule. It is a gameplay choice, with a visible threshold, and does not describe real water pressure.

The fresh supply condition limits the effect of a leak. A cell can continue receiving a fall onto a solid bed even if its own exposed side prevents it from supporting the next layer. Another cell can rely on that continuing delivery. There is no requirement that an entire connected area share one status.

### Rendering

A source or supported top is level at 0.88 above the cell base. Other top faces use the existing stream slope for their remaining reach. Preserve full height where water continues above. Compute corner heights once by the same rule for both meshes and fog, including diagonal interpolation and chunk padding. A support change can require a mesh refresh with no change in reach. A flat surface does not reset reach.

## Reference model

Use small, finite maps in memory with explicit edges. First solve the entire fixture repeatedly, ignoring production queues and caches. Let R be 7. The input contains current geometry and per-source permissions. For eventual settlement all open cells are candidates. For checking which previously wet donors remain live, restrict candidates to their committed positions.

```text
solve(world, candidates, permits):
    reach = DRY everywhere
    reach[each real source] = R
    holds = all solids and the world floor

    repeat until no fact improves:
        for each wet cell p, including sources:
            if canEnter(p, below(p)):
                raise reach[below(p)] to R
            if bed(p) and reach[p] > 0:
                for q in sides(p) where canEnter(p, q):
                    raise reach[q] to at least reach[p] - 1

        for each wet p with bed(p):
            if source(p) or every q in sides(p) passes covered(q, R):
                add p to holds

    return reach, holds

bed(p) = below(p) in holds

canEnter(p, q):
    return q is open and q in candidates
           and (p is derived flow or permits[p, direction(p, q)])

covered(q, k):
    if solid(q): return true
    if dry(q) or no bed(q): return false for this pass
    if reach[q] == R or k == 0: return true
    return every n in sides(q) passes covered(n, k - 1)
```

The first call already moved one step. Seven more steps remain. The last square must still be checked for water and a bed. Cache checks by position and remaining depth for one immutable pass only. A failed check is provisional. Revisit it as soon as supply or support improves. In the reference, copying the previous pass into the next before adding facts makes this explicit.

### Arguments to challenge

**Termination and order.** The test for coverage uses positive facts. More water, more reach and additional beds can only make a check easier. A former failure starts no permanent veto. In a finite world each open cell has at most eight reach improvements and one support grant. The depth counter decreases on every horizontal check. Starting from the real inputs, every fair order must eventually establish each finite proof. Circular claims with no starting evidence never start. This argument concerns one fixed snapshot.

**Adding a source.** Replay the previous proofs. Any old incoming path at the replaced cell can stop at the new source with reach 7. Its bed is preserved by the earlier proofs it depended on. The new source has permission for every outgoing edge the old flow used, and can hold whenever the old flow could. All other proofs remain valid by induction. This would fail if the new source inherited a closed outlet in place of a former flow edge. Include that transition explicitly in tests.

**Deepening a pool.** In the stated fixture, follow the fixed inlets down to the new floor. Falls reach it without needing intermediate support. The floor can be covered within seven steps of the landing points. Every square now has a bed, and every horizontal path stays over wet ground or hits a wall. Grant support, repeat one level higher and restore the original surface. This argument needs the actual inlet paths and floor coverage. It cannot justify a blanket claim for an arbitrary excavation.

**Locality.** One coverage check reads at most the 145 distinct horizontal positions in a radius-eight diamond, including the centre. A bed can in turn depend on lower layers. A supply path can travel far over many drops. This bounds one horizontal check only.

**A sufficient isolation condition.** At one height draw a dividing line across every passage between two basins. Each crossing must hit a solid or a square with its own reach-7 feed and a bed that survives the breach. Every horizontal check beginning strictly on the near side then stops by the line. If the near side has its own delivery paths and its beds remain grounded independently, all its original supply and support proofs can be replayed without examining the breach. For multiple depths, establish this condition from the floor upward. If an opening undermines the dividing line on a lower storey, there is no such guarantee. This is a testable limit on the rule.

## Review counterexamples

These are hand-worked expectations. In the diagrams, numbers are remaining reach, the floor is solid and walls are closed unless stated.

### 1 · Adding a bottom source

A five-cell trough has a tap above the left end, a bottom layer and an upper layer.

```text
                           floor lower bound     settled floor    settled upper
before adding source       7 6 5 4 3             7 7 7 7 7        7 6 5 4 3
after adding source        7 6 5 4 3             7 7 7 7 7        7 6 5 4 3
```

Using just the first column and the stone floor gives the lower bound shown. That alone is enough to prove coverage across the bottom. The upper layer can then spread and feed down at every position. The table compares two fresh solves and assumes no particular order of discovery. Replacing its first cell with a source loses no evidence. Neither calculation asks whether the other four squares still have a tap inside their group.

### 2 · Two pools and a distant breach

Test two 5 × 5 pools with top sources at height 50, water at 49 and floors at 48. Use columns 0…4 and 6…10 with a one-cell connection at 5 on the middle row at 49. Open the far wall at 11 into a drop. Keep a rim outlet and a removable centre source in the left pool.

```text
height 49     left pool    passage    right pool    breach
x             0 1 2 3 4       5       6 7 8 9 10      11
reach         7 7 7 7 7       6       7 7 7 7  7       6
bed           yes throughout the pools and passage     no
```

Column 10 cannot support the next layer on the exposed row. Column 4 checks 5, then stops at 6, which still receives water directly over its bed. Paths along the passage sides hit stone. The left rim keeps working. When the left centre source is removed, the square under the hole gets 6 sideways over the floor. Its neighbours see wet ground there and full feeds around it. They support the remaining top sources, which restore the hole. Repeat with deeper pools and longer passages. Removing the independent right-hand feeds can remove that protection.

### 3 · Parallel feeds, a bend and a dead end

For side-by-side west inlets into a completely wet, grounded, enclosed chamber, expect level water. Turn one entrance through a corner while preserving coverage and expect the same classification. A closed, fully wetted dead-end trough also settles level, even with both taps at the same end. Extend the trough past reach. The dry end prevents nearby support along paths that reach it before another fresh feed. The exposed reach slopes. Rotating an inlet alone has no effect. Changing path length enough to lose coverage legitimately changes the answer.

### 4 · Water arriving sideways above a shaft

A source steps sideways to the lip with 6 remaining. The drop reaches the bottom with 7 regardless of the earlier turn. Four walls close the bottom check. The next square up now has a bed, and the same reasoning repeats. Once the lip has a bed, its outlet receives **5**. A source directly at the lip sends **6**. Both shafts fill. Their outlet reaches differ by the actual horizontal step. Remove a wall into an open drop and recheck. Also test an open landing where the eighth square is dry. It must never grow a supporting column.

### 5 · A dormant tap beside an unrelated edit

At x = 0 a legacy source faces dry air at 1 and stone at 2. Its east permission is off. Changing stone to brick at 2 preserves the geometry. Even if 1 is checked, saved, unloaded and restored, the east edge stays closed. A positive control places a block at 1 and then removes it. That directly opens the face, so water can enter 1. Repeat with an old tap on the other side of the same destination. Only a face actually opened by the edit may gain permission.

## Activation and saving

Store permissions on the **source** as five directional bits, one for each side and one below. A permission means the source may use a route if geometry and support allow it. It says nothing about whether a route is wet. A queue entry means only that work needs checking.

| Event                                                                            | Permission change                                                                                          | Work                                                              |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Open an untouched old world or create a natural lake                             | Default closed for outward flow. Sources remain water and can support a grounded stack.                    | No sweep of the coast.                                            |
| Place a new source, including over flowing water                                 | Arm its five faces. Geometry still blocks solid destinations.                                              | Check its neighbours and column.                                  |
| Remove a solid or source to make an open cell                                    | Arm only the faces of real sources directly beside or above the newly opened cell, pointing into it.       | Recheck the opening, dependent beds and old paths.                |
| Close a gate or temporarily remove support                                       | Existing permissions can stay armed behind the obstruction.                                                | Retract invalid flow. Reopen only when geometry and supply allow. |
| Remove a source                                                                  | Delete its mask. Apply the opening rule to any surviving adjacent sources if the destination becomes open. | Recheck both sides of the former path.                            |
| Replace one solid with another, update a mesh, reload, enqueue or inspect a cell | None.                                                                                                      | Skip unchanged hydraulic geometry.                                |
| Flow arrives from another route                                                  | None. A wet destination never grants a dormant neighbouring source permission.                             | Propagate only the proven flow.                                   |

Removing derived water leaves open geometry. Recheck its existing feeds. Do not grant a nearby tap a new outlet merely because a flow ID changed. For a direct opening across a chunk seam, determine the neighbouring source from the versioned edit snapshot, reading saved terrain if needed. Persist the face event or finish classifying it before checkpointing the edit. Never reconstruct it later from the fact that a chunk loaded.

**Two saves that must differ.** In one world x = 1 has always been air and is queued for inspection. In another the player first placed a block in that air cell and then excavated it beside the tap. Both can have identical visible cells and pending coordinates. Only the second has the east-facing bit. Saving the queue alone loses information. Test the two files with the destination unloaded, then restore in both orders. Add a second test where two sources face one destination and only one source is newly placed. Remove that supplier and confirm the dormant one does not take over.

**Proposed data changes.** Store sparse masks by owning chunk in the same transaction as block edits, pending work and the revision. Include them in a versioned portable save. Validate coordinates, unique ownership, source identity and valid bits. Preserve per-chunk deletion, concurrent-save acknowledgement and header-only idle autosaves. Keep generated-air pruning. The mask cannot disappear merely because some flowing water drained.

- Existing v0.1 builds have no dynamic flow. Read them with dormant sources. Digging into a lake still enables the adjacent faces.
- An unversioned preview queue cannot prove intent. For preview saves with derived flow, a conservative migration candidate enables only source faces into existing committed flow. Pending dry cells remain rechecks. This can lose a tap saved just before its first arrival or enable a neighbouring source beside someone else's flow. Retain the original backup, test both ambiguities and get a migration decision before shipping. Never claim a lossless reconstruction from a coordinate list.
- The reference model needs only an in-memory permission map and fixture serialization. Leave [IndexedDB](../src/storage.ts) and [portable saves](../src/save.ts) untouched until the behavioural tests pass.

## Settlement, animation and streaming

The reference result is the eventual answer for a fixed map. Do not publish a whole future flood on the first tick. Plants are removed only where water actually arrives.

```text
after an edit or restore:
    apply authoritative geometry and permission changes together
    invalidate affected old proofs, including the disconnected side of a cut

one reference wave:
    P = committed derived-water positions after player edits
    live = solve(world, P, permits)
    survivors = positions in P reached by live
    arrivals = legal one-edge destinations from live into open cells outside P
    next = survivors union arrivals
    verify next against the same world and permission revision
    discard superseded work if a newer edit intervened
    commit the verified wave and plant changes together
    stop when positions, levels and support are stable and nothing is pending
```

An arrival may send water on the following wave. For arrivals, apply the same edge tests with all open destinations eligible and only verified donors allowed to send. For a fixed finite world, every retained position has a proof using retained positions. Each new arrival extends such a proof. After stale cells are removed, the verified wet set grows monotonically. Once it stops, a missing reachable square would require a first untraversed edge from a proven donor. Compare that final map with the unrestricted reference solve. This is a useful check on the relationship between the rules and their animation.

For the production design, use the following constraints after the reference passes.

1. **Invalidation.** Record old routes before a cut. Include neighbours that used a formerly fresh cell as a stopping point, cells up to eight horizontal steps away along relevant paths, and the beds above them. Propagate those dependencies transitively. Rebuild from real inputs on retraction. Never assume an eight-block edit radius suffices.
2. **Timing.** A tick budget is a work slice, not a change to the simulated rules. Keep a barrier for each dependent wave. A long scan may yield across frames. Discard stale results before publication. A restored path must wake downstream work even if the feeder's stored ID stayed the same.
3. **Missing data.** Check previously wet upstream cells against versioned terrain and edits without advancing dry offscreen destinations. Defer those destinations by owner chunk. A missing bed or neighbour means unfinished work. Leave restart markers until the corresponding commit and resume on chunk availability. Independent regions must keep progressing.
4. **Checkpoints.** Freeze committed water, permissions, edits and unfinished wave seeds together. Restart an unpublished wave after reload. If partial publication is introduced, persist its exact continuation and test that export/import cannot advance one branch twice.
5. **Performance.** Preserve the 100 ms cadence, starting budget of 192 cells and two mesh rebuilds per frame. Count coverage visits, cache misses and the worst main-thread frame independently. Share coverage results within immutable passes. Evaluate the recurrence in depth order instead of enumerating walks. Keep the 64-chunk cache, border invalidation and asynchronous cold reads. Never block on a whole waterfall synchronously.

For identical edits at the same logical wave boundaries, compare plant loss as well as water. A player closing a gate before an arrival is a different history from closing it after a flower has washed away. Paused regions can change wall-clock arrival times. The fixed-point argument alone gives no guarantee about interleaved edits or irreversible effects.

## Where this proposal could still fail

| Challenge                                              | Paper prediction and decision                                                                                                                                                                                                                                                                                               |
| ------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A suspended 3 × 3 sheet falls onto an open flat floor  | At landing height, an outer feed sees a dry eighth square straight outward. Only the centre has four grounded full feeds for neighbours. One layer up those neighbours lack beds, so the centre cannot keep climbing. Repeat with a 5 × 5 sheet and irregular holes. Reject support that produces an unwanted upper outlet. |
| A closed trough is extended by one dry square          | The formerly level surface can slope when the first dry square enters the check. Test lengths 7, 8 and 9 measured from the inlet and inspect both surface and upper discharge. A change in height must never create a new source.                                                                                           |
| A long, deep lake crosses many seams                   | Ground checks can depend on other layers. Count every visited cell and dependency. A local horizontal rule alone gives no whole-frame bound.                                                                                                                                                                                |
| A hole has to fill before its own supply can exist     | The least solution leaves a circular dependency dry. Require bottom-up progress on actual lake and pool fixtures. An expected wet result with no finite proof is a design failure.                                                                                                                                          |
| A paused branch and a live branch touch the same plant | No branch may commit a speculative arrival using stale evidence. Compare snapshots immediately before and after the gate shuts, including save and reload mid-wave.                                                                                                                                                         |

## Implementation gates

**1. Write expectations first.** Reproduce the two [game failures](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7668705301) at 5fb9138. Specify wet maps, reach, support, armed directions, surface heights and plant outcomes for the five design cases above. Pin the following earlier findings as permanent tests.

| Earlier review                                                                        | Required checks                                                                                                                                                                                                                                                        |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Round 1](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7649095198) | Underwater repairs support the top. Mesh work stays bounded. 250,000 distant pending cells cost no local ticks or idle rewrites. Drainage prunes redundant air edits.                                                                                                  |
| [Round 2](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7649643682) | Four mountain neighbours after one tick drain without further spread or plant loss. Gate preserves the poppy. A longer route stays wet. Staggered falls stay unsupported. Test deep repairs and sloping fog.                                                           |
| [Round 3](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7656728566) | Six outlet cells refill past a paused bend. Deepened and shallow lake repairs stay level. Profile the 200-block spillway with a cold cache, a warm cache, edits and eviction.                                                                                          |
| [Round 4](https://github.com/theseventhwave/mycraft/issues/8#issuecomment-7668705301) | In the 5 × 5 pool the lower centre fills sideways over the floor. Its surrounding direct falls close the local checks. The surface centre receives 6. Both depths feed an outlet with 6. Delay one chunk two ticks, save again and translate onto a four-chunk corner. |

**2. Challenge the reference before optimizing.** Use a slow whole-fixture model independent of [the existing solver](../src/water.ts). Compare a literal bounded-path search with the coverage recurrence. Enumerate small walled maps with openings, taps and holes. For each open square add a source and assert no losses. Rotate, reflect, translate across zero, vary tap positions, deepen sealed basins and compare built versus generated layouts with equal permissions. Use longer fixtures for reach boundaries. Save the smallest failing map and seed. A failed property sends the design back here.

**3. Only then compare a scheduler.** Run the reference, one-edge animation and eventual incremental engine with the same inputs. Shuffle queue order, use budgets 1, 2, 191, 192 and 193, delay every relevant chunk and checkpoint around every wave. Require identical settled maps, armed faces and empty queues. Include a spillway exceeding cache capacity. Preserve the existing 40 tests, Little Lodge and Waterworks. Verify migration and frame times on target devices before release. Keep pointer-lock automation off the owner's active desktop.

**Review request.** Try to break the local coverage rule with a small map. In particular, should a fully covered dead end become level, and can a curtain of fresh falls support an unintended shelf? Record counterexamples on [issue #8](https://github.com/theseventhwave/mycraft/issues/8) before any production rewrite.
