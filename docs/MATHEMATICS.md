# Mathematics of the engine

> **Status: engineering contract, not evidence.**
> This page states the domains, units, update order, invariants, and measured
> properties that the simulation's mathematics actually satisfies. It is the
> reference for `apps/simulation/src/mathAudit.ts` and
> `apps/simulation/test/mathContracts.test.ts`. Per [`CLAIMS.md`](CLAIMS.md),
> engineering checks (typecheck, test counts, internal scores) are **not**
> scientific claims and cannot support one. Nothing here adjudicates T1, T2 or
> T3; it only says what the instrument is.

## 1. What this pass changed

The hardening pass was **behaviour-preserving** by construction:

| Change | Production caller? | Can it move a trajectory? |
|---|---|---|
| Rewrote `distributions.ts` (correct Poisson, multivariate normal, von Mises, guards) | no — only tests import it | no |
| `SplitMix64.nextInt` throws for non-integer or `> 2^32` bounds | only out-of-domain calls | no |
| Added read-only `Engine.audit()` + `mathAudit.ts` | no draws, no mutation, no reordering | no |
| Corrected `genomeSimilarity` docstring (`[-1,1]`, not `[0,1]`) | comment only | no |
| Re-exported `distributions` / `mathAudit` from the package index | no | no |
| Added `test/mathContracts.test.ts` (27 tests) | no | no |

The engine's own stochastic primitives are `SplitMix64.next`,
`nextGaussian`, `nextInt`, and the bounded product draw in `worldStoch.ts`
(`poissonDraw`). Their in-domain behaviour is unchanged (`nextInt` only gained a
guard for invalid bounds). Evidence that the trajectory did not move:

- the 49-file fast suite passes, including `determinism`, `reproducibility`,
  `rescueAblation`, and the inert-audit test added here;
- after the changes, a fresh run of the registered M4 arm (seed `ews.a`, ramp
  300, burn 350, tail 300) reproduced the cached Q5 population series
  element-for-element: **0 mismatches in 950 ticks**, first five values
  `282, 241, 169, 135, 121`.

The full M4 ×1 lever check (all 48 registered cells) remains the authority for
the ablation artifacts; the single-cell re-run above is the spot check that the
math edits did not perturb the stream.

## 2. State and units

The state is a finite collection of agents on a square torus plus continuous
fields on a terrain grid. Time is discrete. There is **no conservation of
energy**: the world is open, plants are injected by regeneration, and metabolism
dissipates energy as heat. Matter (soil minerals) is recycled, but that is a
model bookkeeping rule, not a physical conservation law.

| Object | Domain | Units / notes |
|---|---|---|
| `t` (tick) | `0, 1, 2, …` | integer; incremented at the **start** of `tick()` |
| `timeScale` (`ts`) | `> 0`, default `1` | rates are multiplied by `ts`; it is an explicit Euler step, not a wall-clock rescale |
| `(x, y)` | `[0, 2048)²`, torus | logical units; `WORLD_SIZE = 2048` |
| terrain grid | `128 × 128` cells | `TERRAIN_CELL = 16` logical units per cell; bilinear sampling |
| `(vx, vy)` | finite | logical units per tick; momentum with drag `0.86` |
| `energy` | `[0, cap]` for alive agents | capacity units, `cap = params.energyCapacity` (default `100`) |
| `water` | `[0, cap]` for alive agents | same capacity units |
| `age` | `≥ 0` | ticks advanced by `ts`; death when `age > agentMaxAge · longevity` |
| `genome` | `ℝ^217`, `float32` | `GENOME_SIZE = 192 + BRAIN_BLOCK_COUNT = 217`; nominally `[-1,1]` after mutation |
| brain weights | `float32` | plastic recurrent MLP + critic; learned within life |
| orbit `(zRe, zIm)` | `ℂ` | one Mandelbrot iteration per tick; escape when `|z|² > 4` |
| `meme` | `[0,1]` | cultural tag, clipped |
| population | `≤ maxPopulation` | alive agents only; dead agents are retained for `deadRetention` ticks |

Phenotypes are decoded from genes by affine maps into bounded physical ranges
(speed 0.5–4.5, sense 8–64, metabolism 0.02–0.25, size 0.5–2.5, diet `[0,1]`,
fertility 0.4–2.0, longevity 0.5–1.5, mutability 0.25–2.0). A scenario may
inject genes outside `[-1,1]` (for example `feedGenome` writes threshold genes at
±5); the decode maps clamp them, which is why the auditor checks genome
*finiteness* but not the mutation kernel's nominal range.

## 3. One tick, in order

`Engine.tick()` is the only place time advances. The order below is the
determinism contract; changing it changes every recorded run.

1. `tickNum++`; compute day/night and seasonal phase; advance optional weather,
   OU resource field, and Poisson burst process from `envSeed(seed, t)`.
2. Rebuild the spatial hash from agents with `alive === true`; snapshot their
   ids in **ascending order**; clear the birth queue.
3. For each live agent in ascending id order:
   1. `age += ts`; **early death check** (`energy ≤ 0`, `water ≤ 0`, or age).
   2. One fractal orbit step; **escape death** if `|z|² > 4` (boundedness is a
      survival pressure, not decoration).
   3. Sample 15 sensors, run the plastic brain forward, emit 7 actions.
   4. Move with momentum/drag/terrain physics, then `wrap` into `[0, 2048)²`.
   5. Evaporate/absorb water (clamped), feed on plant food and carrion
      (clamped), optionally hunt (may kill prey **mid-tick**).
   6. Pay metabolism, crowding, climb, and optional chemistry/DNA/cell-bio costs
      (all clamps are to `[0, cap]`).
   7. If the reproduction thresholds hold, build the child's genome
      (crossover → mutation → optional lateral transfer), pay parental energy and
      water, and **queue** the child. The child is not inserted into the
      iteration order of the current tick.
   8. **Late death check** (same three conditions).
   9. Learning update from the tick's net energy reward.
4. Append queued births to `aliveIds`; resource regeneration and carrion decay;
   pheromone and chemical-terrain diffusion; optional biome re-injection.
5. Auxiliary math modules (Lyapunov, replicator, vector field, cellular
   automaton, tensors); ecosystem grid; fitness; selection pressure.
6. Emit `SimStats`, including the coarse `stateHash`.

Deaths leave the agent object in the `agents` map with `alive = false` until
retention evicts it. Agents that died **this** tick stay in the spatial hash,
because neighbouring predators may still hold their ids; eviction is deferred by
`tickDeaths` (`engine.ts`, `kill()`).

New agents receive monotonically increasing ids, and iteration order is the
insertion order of the `Map` (ids were inserted in ascending order at spawn and
birth), so the update is independent of hash-table bucket order. This, plus
fixed draw counts per branch, is what makes a replay exact.

## 4. Invariants enforced by `Engine.audit()`

`auditWorld` is a *witness*: it walks the current state and returns a list of
violations, drawing nothing and mutating nothing. Call it after a tick:

```ts
const { stats } = engine.tick();
const violations = engine.audit(stats);
if (violations.length) throw new Error(describeViolations(violations));
```

| Rule | Applies to | Why it holds |
|---|---|---|
| `x, y` finite and in `[0, 2048)` | every agent | `wrap` and `stepMovement`; topology tests cover torus and sphere |
| `energy`, `water`, `age` finite | every agent | clamps on every gain/loss path |
| alive ⇒ `energy ∈ (0, cap]` | alive | late death check runs after all gains; every gain path clamps to `cap` |
| alive ⇒ `water ∈ (0, cap]` | alive | same, with water evaporation/absorption clipped |
| alive ⇒ `age ≥ 0` | alive | initialized at 0, advanced by `ts > 0` |
| alive count `≤ maxPopulation` | world | reproduction is gated on capacity |
| genome length `= 217`, all finite | every agent | `GENOME_SIZE`, float32 storage |
| all numeric `SimStats` fields finite | stats | division guards use `max(1, …)` |

`maxPopulation` is a ceiling for **births**, not for construction:
`spawnFounders` trusts `params.spawnCount`, so a world configured with
`spawnCount > maxPopulation` is correctly reported as out of domain. That is a
configuration error, not a dynamics violation.

Deliberately **not** checked: genome values within `[-1,1]` (scenario overrides),
velocity magnitude (physics caps escape speed only when a `universe` frame is
present), energy conservation (there is none), and equality of hashes (that is a
determinism test, not a state invariant). Dead agents are checked for finiteness
only; a dead agent may legitimately hold `energy ≤ 0` and a stale position.

## 5. Randomness

### 5.1 SplitMix64

All stochastic draws come from `SplitMix64`:

```
state ← (state + 0x9E3779B97F4A7C15) mod 2^64
z     ← state
z     ← ((z xor (z >> 30)) · 0xBF58476D1CE4E5B9) mod 2^64
z     ← ((z xor (z >> 27)) · 0x94D049BB133111EB) mod 2^64
out   ← (z xor (z >> 31)) mod 2^32
```

The final mask is applied **in BigInt before** converting to `Number`; converting
first loses precision above `2^53` and was the historical cause of TS/Rust
divergence. `nextFloat() = next() / 2^32` is exact in binary64 (a dyadic
rational), so the uniform stream has no rounding gap. The constructor warms up
one draw so adjacent seeds diverge immediately. A numeric seed is truncated to
32 bits (`seed >>> 0`); a `bigint` seed uses the full 64-bit state.

Streams are separated by domain:

```
streamSeed(seed, t, i) = FNV1a32(`${seed}:${t}:${i}`)
memeSeed  (seed, t, i) = FNV1a32(`${seed}:meme:${t}:${i}`)
omicsSeed (seed, t, i) = FNV1a32(`${seed}:omics:${t}:${i}`)
envSeed   (seed, t)    = FNV1a32(`${seed}:env:${t}`)
initSeed  (seed)        = FNV1a32(`${seed}:init`)
```

### 5.2 Measured quality

These are measurements, not assumptions. Reproduce them with
`test/mathContracts.test.ts` (it pins the same order of magnitude with fixed
seeds).

| Check | Sample | Measured | Reference |
|---|---|---|---|
| occupancy, 65,536 buckets | 2²⁰ draws, seed 12345 | χ² = 65,400.5 | df 65,535: mean 65,535, sd 362 |
| `nextFloat` mean / variance | 200,000 draws, seed 999 | 0.500909 / 0.083315 | 0.5 / 0.083333 |
| `nextFloat` lag-1 autocorrelation | same | 0.00183 | `0 ± 0.0022` (1/√n) |
| `nextGaussian` mean / variance | 50,000 draws, seed 7 | 0.0092 / 0.9958 | 0 / 1 |
| `nextGaussian` KS distance | same | 0.00546 | 5% critical 0.0061 |
| `nextInt(7)` | 700,000 draws, seed 3 | χ² = 3.48 | df 6: 5% critical 12.59 |

### 5.3 The 32-bit seed limit

A 32-bit stream id cannot be collision-free. Over 500,000 realistic
`(tick, agent)` pairs the birthday expectation is
`n(n−1)/(2·2³²) ≈ 29.1`; measured:

| Stream | Collisions | Rate |
|---|---|---|
| `streamSeed('ews.a')`, 1000 ticks × 500 agents | 92 | 0.0184% |
| `memeSeed` | 24 | 0.0048% |
| `omicsSeed` | 172 | 0.0344% |

The excess over the birthday baseline is FNV-1a's non-uniformity on structured
decimal strings, not a bias in the output stream. The practical consequence is
local coupling: two agents (or two ticks) that collide receive the *same* draw
sequence for that stream. It is not fixed here because widening the seed to 64
bits would change the stream for **every** recorded run and invalidate the
artifacts. It is a documented limitation of the instrument, not a silent one.

### 5.4 Samplers

Only `nextGaussian` and the engine's own bounded product draw are on the
production path. The corrected `distributions.ts` samplers are verified so the
first caller inherits a correct distribution.

| Function | Algorithm | Production use |
|---|---|---|
| `SplitMix64.nextGaussian` | Box–Muller, rejects `u = 0` and `v = 0` | mutation, OU field, meme innovation |
| `poissonDraw` (`worldStoch.ts`) | Knuth product, hard stop at `k = 1000` | optional Poisson burst process |
| `gaussianRng` | Box–Muller, rejects `u = 0` | none |
| `exponentialRng` | inverse CDF with `log1p` | none |
| `poissonRng` | Knuth for `λ < 30`; Ahrens–Dieter for `λ ≥ 30` | none |
| `gammaRng` | Marsaglia–Tsang (`k ≥ 1`), boost for `k < 1` | none |
| `betaRng` | ratio of two gamma variates | none |
| `vonMisesRng` | Best–Fisher rejection | none |
| `multivariateGaussianRng` | Cholesky `Σ = LLᵀ`, independent `z` | none |
| `logisticRng` | inverse CDF | none |
| `bernoulliRng` | threshold on `nextFloat` | none |

## 6. What was actually wrong, and why it could be fixed

These defects were in code with **no production caller**, so correcting them
cannot move a recorded result. Each is now covered by a contract test.

| Defect | Before | After |
|---|---|---|
| `poissonRng(λ ≥ 30)` | the "rejection" branch used a malformed envelope whose acceptance test practically never held at λ = 30 or 100, so the loop did not terminate (confirmed by timeout) | Ahrens–Dieter logistic envelope, exact pmf acceptance, O(1) per draw; verified against the pmf for λ = 30 and 1000 |
| `multivariateGaussianRng` | reused one shared `z` for every column and drew a second, unused normal per row; for `Σ = [[1,0.8],[0.8,1]]` it gave `var(y) = 1.973`, `corr = −0.005` | independent `z_j`; recovers a full 3×3 covariance within sampling error |
| `vonMisesRng` | `(sign·acos(f) + μ) mod 2π` could return a negative angle for small μ | positive modulo, `[0, 2π)` for every draw |
| `nextInt(n > 2^32)` | `limit = 0`, so `while (v >= 0)` never terminates | throws `RangeError`; non-integer bounds also throw |
| all samplers | silent `NaN`/`Infinity` on bad parameters | explicit `RangeError` guards |
| `wilsonCI` (`research/stats.ts`) | divided `margin` by `denom = 1 + z²/n` twice (`lo = (centre − margin)/denom` where `margin` was already `/denom`), underestimating the half-width by a factor of `1 + z²/n` (e.g. `1.48×` at `n = 8`) | single division `(centre ± margin) / denom`; verified against exact boundary (`k = 0`, `k = n`) and midpoint (`k = n/2`) formulas in `test/mathematics.test.ts` |
| `bootstrapCI` docstring (`research/stats.ts`) | labeled a percentile bootstrap (`quantile(boot, 0.025)` and `0.975`) as "Bias-corrected bootstrap confidence interval" | corrected docstring to "Percentile bootstrap confidence interval" |
| `crates/simulation/src/quantum.rs` | dead unreferenced module with literal syntax corruption (`fuum(1e-9)`, missing semicolon on `use super::*`) | syntax restored (`1e-9`, valid test module); active Phase-E quantum telemetry remains in `crates/simulation/src/omics.rs` and `apps/simulation/src/omics.ts` |
| `lyapunov.ts` dead helpers | unused `packState` and `dist4` (where `dist4` computed `a[b + k] − a[b + k] = 0`) | removed dead helpers while leaving active `dist4states` and `updateLyapunov` untouched |

`logGamma` (Lanczos, g = 7) and an exact `poissonPmf` were added as the
reference against which the Poisson sampler is tested; the pmf sums to 1 within
`1e-12` for the tested λ.

## 7. Known deviations, frozen for reproducibility

These are real mathematical limitations or model choices. Each is **not** fixed
in this pass because doing so would change children, trajectories, or stored
artifacts. They are recorded so a reader does not mistake the implementation for
the idealized model.

1. **Genome clamping.** Mutation adds `N(0, σ²)` with
   `p = min(1, 0.05·mutability·mutationScale)` and
   `σ = 0.05·mutability·mutationScale`, then clips each gene to `[-1,1]`. The
   stationary kernel is therefore *truncated* Gaussian, with mass accumulating
   exactly at the boundaries. Because `mutationLoci` counts only genes whose
   value changed, an attempted mutation that pushes an already-boundary gene
   outward is not counted. This slightly undercounts mutation supply in the M4
   manipulation check; it does not affect the M4 endpoint, which is computed
   from population series.
2. **Crossover points are not sorted.** `multiPointCrossover` draws `nPoints`
   breakpoints in draw order and advances a single cursor. A point that the
   cursor has already passed is applied at the next index instead of at its
   drawn position, duplicates become two consecutive switches (a one-gene
   segment), and a point at `GENOME_SIZE` never fires. The docstring's "segment
   switches" description is the idealized operator, not the implemented one.
   The Rust mirror has the same loop, deliberately, so fixing one side alone
   would break bit-exact parity.
3. **Empty windows return zero (`mean([]) = 0`) and empty-ramp OLS points in EWS.**
   `mean([]) = 0` and `variance(<2) = 0` in
   `packages/shared/src/criticalTransitions.ts`. Downstream statistics therefore
   have defined values on empty windows instead of `NaN`. The M4 analysis does
   not read a slope unless `detectionRate ≥ 0.2` and the bootstrap produced
   `≥ 100` resamples (`MIN_DETECTION`, `MIN_BOOTSTRAP_REPS`); otherwise the
   slope is rendered `n/a` rather than as a fabricated zero. However, in the Q5
   specification multiverse (`apps/simulation/src/research/ewsMultiverse.ts:547-550`),
   `analyzeSpec` passes `opts.ramps.map((r) => mean(perRampLead.get(r)![ind]))`
   directly to `ols()` across all 6 ramp durations $\tau \in \{300, \dots, 1050\}$
   (whereas `bootstrapSlope` on line 763 filters to non-empty ramps via `NaN`).
   Whenever a specification has zero detections at a particular $\tau$, `mean([])`
   injects $0$ into the 6-point OLS regression for that specification:
   - Across all 1,056 specifications for the variance indicator, 238 have zero
     detections across all six ramps (yielding an exact `0.0000` slope, concentrated
     in `preramp-long` and `ewma`), and 172 have $1 \le \text{detections} \le 5$
     (so at least one ramp is empty).
   - Restricting the multiverse to the 583 estimable specifications that satisfy
     the M4 gate (`detect_variance ≥ 0.20`), the share of negative lead-in-stress
     slopes rises from **59.6%** (all 1,056 specs) to **89.7%** (523/583), and
     the median slope deepens from **−0.0047** to **−0.0105** stress units/tick.
     Thus, the `mean([]) = 0` convention diluted the apparent multiverse
     prevalence of negative slopes toward zero rather than manufacturing it.
4. **Fitness is a score, not a probability.** In `computeFitness` the component
   weights are

   ```
   w_E   = 0.30·(1 − 0.3·s)
   w_S   = 0.25
   w_R   = 0.25·(0.3 + 0.4·s)
   w_Soc = 0.10·(0.1 + 0.2·c)
   w_M   = 0.10
   Σw    = 0.735 + 0.01·s + 0.02·c  ∈ [0.735, 0.765]
   ```

   for `s, c ∈ [0,1]`, so `total ∈ [0, 0.765]` and the `min(1, …)` clamp is
   inactive. It is a bounded composite used for reporting, not a convex
   combination and not a probability. Separately, the engine passes the mean
   **energy fraction** into the `meanAge` slot of `computeSelectionPressure`, so
   with the default `agentMaxAge = 4000` the derived `environmentalStress` is
   pinned near 1 instead of measuring age structure; that field is not used by
   `computeFitness` and has no dynamic effect. Fixing either without a
   registered revision would change the reported fitness composite (and the
   `SelectionState` field), so both are recorded rather than silently repaired.
5. **Toxin gene conflates two traits.** `genome[125]` scales both toxin
   production and resistance. Absorption is multiplied by `(1 − 0.7·g)`, so
   resistance can remove at most 70% of environmental toxin, and the same gene
   increases synthesis. This is a model choice, not a claim about biochemistry.
6. **State hashes are witnesses, not proofs.** `stats.stateHash` quantizes
   positions to 0.1, energy/water/velocity to 0.01, and meme to 0.001, and omits
   the genome. `fullStateHash` (research snapshot) hashes the terrain,
   chemistry, stochastic state, and full agent physiology/brain, but still omits
   the genome array. Genome-level replay is checked by tests that compare
   genomes directly; no single 32-bit digest is treated as proof of bit-exact
   state.
7. **No numerical-stability guarantee.** The integrator is explicit Euler with
   clamps. The tests bound the sampled distribution and the state domain; they
   do not prove that a chaotically diverging orbit stays close to a reference for
   all inputs. Cross-engine parity is asserted for recorded scenarios and checked
   by `test/parity.test.ts`; it is not a theorem about arbitrary arithmetic.
8. **In-engine mathematical telemetry observables (`lyapunov.ts`, `replicator.ts`, `tensors.ts`) and `outcomeFingerprint`.**
   The TypeScript engine computes four auxiliary telemetry fields every tick that
   are hashed into `outcomeFingerprint(engine)` (`apps/simulation/src/research/snapshot.ts:107`)
   and pinned in stored experiment manifests (`archetypes.json`, `emergence.json`,
   `atlas.json`, `complexity.json`). In the Rust engine (`crates/simulation/src/engine.rs:2806-2817`),
   `selection_entropy`, `fixation_index`, `price_equation_selection`, and
   `trait_total_variance` are left as `0.0` (only `lyapunov_exponent` is carried
   on the struct, initialized to `0.0`). On the TypeScript side, their implementations
   carry the following frozen deviations from textbook definitions:
   - **Lyapunov estimator (`apps/simulation/src/lyapunov.ts`):** `dist4states`
     computes Euclidean distance in $[0,1]^4$ without toroidal minimum-image
     wrapping on $(x,y) \in [0, 2048)^2$, so pairs straddling a periodic boundary
     produce artificial separation jumps. In addition, the `else if` branch runs
     at every intermediate tick $k \in \{1, \dots, 9\}$ within `RENORM_INTERVAL = 10`,
     re-queries the nearest neighbor in the snapshot among currently surviving
     agents rather than locking pairs at $k = 0$, and divides $\ln(d_1 / d_0)$ by
     `RENORM_INTERVAL * dt` rather than the elapsed sub-interval $k \cdot \mathrm{dt}$.
   - **Replicator & Price equation telemetry (`apps/simulation/src/replicator.ts`):**
     Lines 172–188 compute
     $$\text{selection} = \sum_{i=1}^{12} x_i (f_i - \bar{f})^2 = \operatorname{Var}_x(f), \qquad \text{transmission} = \sum_{i=1}^{12} x_i \dot{x}_i = \frac{1}{2}\frac{d}{dt}\sum_{i=1}^{12} x_i^2$$
     under the field name `priceEquation`. By Fisher's fundamental theorem,
     $\sum_i x_i(f_i - \bar{f})^2 = \operatorname{Var}(f)$ is the **additive fitness
     variance** (equal to $\dot{\bar{f}}$ under pure replicator dynamics $\dot{x}_i = x_i(f_i - \bar{f})$),
     whereas the Price equation for a bin trait $z_i$ is $\Delta \bar{z} = \operatorname{Cov}(w_i, z_i) + \mathbb{E}[w_i \Delta z_i]$
     (and for frequency itself, $\sum_i x_i(f_i - \bar{f}) = 0$ identically).
     Separately, when `setProjection` is called with PCA eigenvectors from
     `tensors.ts`, it sets `offset = -mean[0]` (centering projected values around $0$),
     while `binIndex` maps $[0,1)$ to bins $0\dots 11$, clamping all negative
     centered projections into bin $0$.
   - **Trait covariance tensor (`apps/simulation/src/tensors.ts`):** Despite a
     comment referencing Welford's online algorithm and sample covariance,
     `updateTensors` executes a two-pass batch computation dividing by the
     population size $N$ (population covariance $\Sigma_{ab} = \frac{1}{N}\sum_{k=1}^N (x_{ka}-\mu_a)(x_{kb}-\mu_b)$)
     rather than $N-1$, and `mahalanobisVolume` multiplies only eigenvalues
     $\lambda_i > 10^{-15}$, computing the scaled **pseudo-determinant**
     $\det_+(\Sigma)^{1/d} = \bigl(\prod_{\lambda_i > 10^{-15}} \lambda_i\bigr)^{1/d}$
     rather than $\det(\Sigma)^{1/d}$ (which vanishes whenever $N \le d = 8$).
9. **Spatial lattice wrapping in `emergence.ts` vs `collapsePredict.ts` and hexatic $\psi_6$ in `biophysics.rs`.**
   In `apps/simulation/src/research/emergence.ts` (lines 269–390), `moranI`,
   `contagionIndex`, and `radialCorrelationLength` iterate over open-boundary
   rook neighbors (`r + 1 < side`, `c + 1 < side`), whereas `spatialStats` in
   `apps/simulation/src/research/collapsePredict.ts` (lines 222–287) uses periodic
   toroidal rook neighbors (`(x + 1) % G`, `(y + 1) % G`) matching the simulation
   torus. In `crates/simulation/src/biophysics.rs` (lines 170–171), the local
   hexatic bond-orientational accumulation `psi6_re`, `psi6_im`, and `psi6_n` is
   updated only inside the upper-triangular pair loop (`id_j > id_i`) and not
   symmetrized back to particle $j$, so `rotational_order` averages the single-sided
   higher-ID neighbor bonds rather than full symmetric coordination shells.
10. **Experiment A seed-cluster dependence and Experiment B condition-salted initialization.**
    - In Experiment A (`apps/simulation/src/research/doomsday.ts:1172-1176`),
      `selectedMinusDrift` pairs the three selected arms (`weak`, `moderate`,
      `strong`) against the **same** `drift` control lineage for each of the 7
      viable ancestor seeds ($7 \times 3 = 21$ contrasts) and resamples all 21
      contrasts i.i.d. in `pairedCI`. Because 3 contrasts share each drift baseline,
      resampling at the ancestor-seed cluster level (7 clusters of 3 contrasts)
      widens the 95% confidence interval on the secondary established-offspring
      endpoint from `[-0.0594, -0.0104]` to `[-0.4443, -0.0076]` (and on the
      primary raw-births endpoint from `[-0.0278, +0.1004]` to `[-0.0342, +0.1004]`).
      In both analyses, the secondary interval remains strictly below zero while
      the point estimate (`-0.0337`) remains smaller than the pre-registered
      `-0.10` doomsday floor (`A-DOOM-02` verdict unchanged).
    - In Experiment B (`apps/simulation/src/research/selfAttack.ts:549`),
      `runSelfAttack` hashes the intervention signature into the PRNG seed
      (`fnv1a32(`${config.seed}|${SIGNATURE(config.interventions)}`)`) **before**
      calling `initialState(rng)`. Consequently, the 8 conditions sharing a nominal
      seed label (`sa.0`..`sa.7`) draw independent initial founder placements rather
      than common random numbers (CRN). Within-seed pairing across conditions is
      therefore an index pairing across independent realizations; unpairing the
      comparison (Welch/Mann–Whitney across $n=8$ vs $n=8$) yields the same
      qualitative support for `B-SELF-02c` (`signal` late propagule rate $0.632$
      vs `control` $0.170$).

---

## 8. Analytical derivations for critical transitions and out-of-regime calibration

To ground the empirical findings in `E-EWS-01..12` and `D-PRED-01..05` in
explicit mathematical theory, this section provides closed-form derivations for
three core phenomena observed in the simulation program.

### 8.1 Sustain-rule non-invariance under linear ramping ("bar rigidity", M1)

In the early-warning experiments (`ews.ts`, `ewsMultiverse.ts`), the control
parameter $\mu(t)$ (`metabolismBase`) is held at $\mu_0 = 1$ during burn-in
$t \in [0, t_{\text{burn}}]$ ($t_{\text{burn}} = 350$) and ramped linearly over
duration $\tau \in \{300, 450, 600, 750, 900, 1050\}$ toward $\mu_{\max} = 40$:

$$\mu(t) = \mu_0 + (\mu_{\max} - \mu_0)\,\frac{t - t_{\text{burn}}}{\tau}, \qquad t \ge t_{\text{burn}}.$$

Suppose collapse occurs at critical stress $\mu_c = \mu(t_c) \approx 23.7$, so the
ramp duration prior to collapse is

$$T_{\text{ramp}}(\tau) = t_c(\tau) - t_{\text{burn}} = \frac{\mu_c - \mu_0}{\mu_{\max} - \mu_0}\,\tau = \alpha\,\tau, \qquad \alpha = \frac{\mu_c - \mu_0}{\mu_{\max} - \mu_0} \approx 0.582.$$

Rolling windows of width $W = 60$ and step $\Delta = 15$ produce $N_{\text{pre}}(\tau)$
post-burn-in, pre-collapse indicator evaluations $V_1, V_2, \dots, V_{N_{\text{pre}}(\tau)}$
at stress levels $\mu_j = \mu_0 + j\,\delta\mu(\tau)$, where the stress increment
per window step is

$$\delta\mu(\tau) = \frac{(\mu_{\max} - \mu_0)\,\Delta}{\tau} \propto \tau^{-1}, \qquad N_{\text{pre}}(\tau) = \left\lfloor \frac{\alpha\,\tau}{\Delta} \right\rfloor \propto \tau.$$

Under the pre-registered detection rule (`criticalTransitions.ts:276-286`), a
warning is declared at the **earliest** window index $i \in \{1, \dots, N_{\text{pre}}(\tau)\}$
satisfying both:
1. $V_i \ge \theta$, where $\theta = \hat{m}_{\text{base}} + k\,\hat{s}_{\text{base}}$ ($k = 1.5$), and
2. the suffix exceedance fraction satisfies

$$S(i; \tau) \equiv \frac{1}{N_{\text{pre}}(\tau) - i + 1}\sum_{j=i}^{N_{\text{pre}}(\tau)} \mathbb{I}(V_j \ge \theta) \ge s_{\min} \quad (s_{\min} = 0.70).$$

**Proposition 1 (Sustain-rule dilution of early crossings).** *Suppose an
indicator $V(\mu)$ has stress-dependent exceedance probability
$p(\mu) = \Pr(V(\mu) \ge \theta)$ that is non-decreasing in $\mu \in [\mu_0, \mu_c]$.
In the continuum limit $N_{\text{pre}}(\tau) \to \infty$, the expected suffix
exceedance fraction from stress level $\mu_i = \mu(t_i)$ to $\mu_c$ is*

$$\bar{P}(\mu_i) = \frac{1}{\mu_c - \mu_i}\int_{\mu_i}^{\mu_c} p(\mu)\,d\mu,$$

*which is invariant to $\tau$. However, for finite window count $N_{\text{pre}}(\tau) \propto \tau$,
the sample variance of the suffix average $S(i; \tau)$ at fixed stress $\mu_i$ scales as*

$$\operatorname{Var}\bigl(S(\mu_i; \tau)\bigr) \approx \frac{1 + 2\sum_{m=1}^{\infty}\rho_m}{N_{\text{rem}}(\mu_i, \tau)}\,\bar{V}(\mu_i) \propto \tau^{-1}, \qquad N_{\text{rem}}(\mu_i, \tau) = \frac{\mu_c - \mu_i}{\delta\mu(\tau)} = \frac{(\mu_c - \mu_i)\tau}{(\mu_{\max}-\mu_0)\Delta}.$$

*Consequently, whenever the asymptotic suffix exceedance rate at early stress
$\mu_i$ lies below the sustain bar ($\bar{P}(\mu_i) < s_{\min} = 0.70$), the
probability of an early upward fluctuation clearing $S(\mu_i; \tau) \ge s_{\min}$
decays exponentially with $\tau$ by a large-deviations / Berry–Esseen bound:*

$$\Pr\bigl(S(\mu_i; \tau) \ge s_{\min}\bigr) \le \exp\!\left(-c\,\tau\,\bigl(s_{\min} - \bar{P}(\mu_i)\bigr)^2\right) \xrightarrow{\tau \to \infty} 0.$$

*Proof.* At fast ramps ($\tau = 300$), $N_{\text{rem}}(\mu_i, 300)$ is small
(e.g. $8\text{--}12$ windows), so moderate positive excursions above $\theta$ easily
achieve $S(\mu_i; 300) \ge 0.70$, producing large apparent leads in stress units
$\Delta\mu_{\text{lead}} = \mu_c - \mu_i$. As $\tau$ increases to $1050$,
$N_{\text{rem}}(\mu_i, \tau)$ grows by $3.5\times$ while the indicator $V(\mu)$
for raw population actually *falls* near $\mu_c$ (see §8.2 below), so
$\bar{P}(\mu_i) < s_{\min}$ over the entire ramp. The earliest index $i$ able to
satisfy $S(i; \tau) \ge s_{\min}$ is pushed into the terminal tail where
$N_{\text{rem}} \sim O(1)$ windows remain before $t_c$, yielding
$\Delta t_{\text{lead}}(\tau) = O(\Delta)$ ticks and therefore a stress lead

$$\Delta\mu_{\text{lead}}(\tau) = \frac{\mu_{\max} - \mu_0}{\tau}\,\Delta t_{\text{lead}}(\tau) \propto \tau^{-1},$$

which has strictly negative slope $\frac{d}{d\tau}\Delta\mu_{\text{lead}}(\tau) < 0$. $\square$

### 8.2 Demographic-noise variance collapse near an absorbing extinction boundary (M3)

Standard critical-slowing-down (CSD) theory models an order parameter $x(t)$ near
a saddle-node bifurcation via an additive-noise Ornstein–Uhlenbeck process

$$dx = -\lambda(\mu)\,(x - x^*(\mu))\,dt + \sigma\,dW_t,$$

where $\lambda(\mu) \to 0^+$ as $\mu \to \mu_c$ and $\sigma > 0$ is **constant**,
yielding stationary variance $\operatorname{Var}(x) = \frac{\sigma^2}{2\lambda(\mu)} \to \infty$.

In an individual-based birth–death population $N(t) \in \mathbb{Z}_{\ge 0}$,
however, $N = 0$ is an **absorbing boundary** and demographic fluctuations are
Poissonian (shot noise): over an infinitesimal interval $dt$, births $B \sim \text{Poisson}(b(N,\mu)N\,dt)$
and deaths $D \sim \text{Poisson}(d(N,\mu)N\,dt)$ have infinitesimal variance
proportional to population size $N$.

**Proposition 2 (Non-monotonicity of raw population variance under demographic noise).**
*Consider the diffusion (system-size / Kramers–Moyal) approximation of a
density-dependent birth–death process with per-capita birth rate $b(N, \mu)$ and
per-capita mortality $d(N, \mu)$:*

$$dN_t = N_t\,\bigl(b(N_t, \mu) - d(N_t, \mu)\bigr)\,dt + \sqrt{N_t\,\bigl(b(N_t, \mu) + d(N_t, \mu)\bigr)}\,dW_t.$$

*Let $N^*(\mu) > 0$ be a quasi-stationary equilibrium ($b(N^*,\mu) = d(N^*,\mu) = r^*(\mu)$)
that approaches extinction continuously or through progressive carrying-capacity
erosion ($N^*(\mu) \to 0^+$ as $\mu \to \mu_c$). Linearizing around $N^*(\mu)$
with $x_t = N_t - N^*(\mu)$ gives the local recovery rate*

$$\lambda(\mu) = -N^*(\mu)\,\frac{\partial}{\partial N}\bigl(b(N,\mu) - d(N,\mu)\bigr)\Big|_{N=N^*(\mu)} = N^*(\mu)\,\kappa(\mu),$$

*where $\kappa(\mu) = \partial_N(d - b)|_{N^*} > 0$ is the per-capita crowding
sensitivity, and local diffusion coefficient $g(N^*(\mu)) = 2\,N^*(\mu)\,r^*(\mu)$.
The quasi-stationary variance of the raw population $N_t$ is therefore*

$$\operatorname{Var}(N_t) \approx \frac{g(N^*(\mu))}{2\,\lambda(\mu)} = \frac{2\,N^*(\mu)\,r^*(\mu)}{2\,N^*(\mu)\,\kappa(\mu)} = \frac{r^*(\mu)}{\kappa(\mu)},$$

*or, more generally, when environmental and behavioral variance scale as
$g(N) = \sigma_{\text{dem}}^2 N + \sigma_{\text{env}}^2 N^2$ while recovery
rate satisfies $\lambda(\mu) \propto (N^*(\mu))^\gamma$:*

$$\operatorname{Var}(N_t) \approx \frac{\sigma_{\text{dem}}^2 N^*(\mu) + \sigma_{\text{env}}^2 (N^*(\mu))^2}{2\,\lambda(\mu)} \propto (N^*(\mu))^{1 - \gamma}.$$

*In every regime with $\gamma < 1$ (including transcritical depletion and finite-window
ramp attrition where $N_t$ falls from $221$ toward the collapse threshold $N_{\text{coll}} = 20$),
the $N^*(\mu)$ numerator damping dominates as $N^*(\mu) \to 0$, forcing
$\operatorname{Var}(N_t)$ to **decrease** prior to extinction.*

*By contrast, applying the variance-stabilizing transformations tested in the Q5
multiverse (`order = cv` or `order = log`) rescales the fluctuation amplitude by
the local mean:*

$$\operatorname{CV}^2(N_t) = \frac{\operatorname{Var}(N_t)}{(N^*(\mu))^2} \propto \frac{1}{N^*(\mu)\,\lambda(\mu)}, \qquad \operatorname{Var}\bigl(\ln(1 + N_t)\bigr) \approx \frac{\operatorname{Var}(N_t)}{(1 + N^*(\mu))^2}.$$

*Dividing by $(N^*(\mu))^2$ removes the vanishing-population numerator and restores
monotone divergence as $N^*(\mu)\lambda(\mu) \to 0$.* $\square$

This analytical result directly explains why, in the Q5 multiverse
(`ews-multiverse.md` §"By analysis axis: AUC vs tau"), switching the order parameter
from raw population (`pop`, median AUC slope $-0.00026$, 14% flattened, **not-supported**)
to the coefficient of variation (`cv`, median AUC slope $-0.00003$, 89% slope reduction,
91% flattened, **supported**) or `log(1 + N)` (`log`, median AUC slope $-0.00001$,
95% slope reduction) eliminates the AUC decline across ramp durations.

### 8.3 Logit variance inflation and recalibration slope divergence under covariate shift (Experiment D)

In Experiment D (`collapsePredict.ts`), an L2-regularized logistic regression
classifier is fit on standardized early-window features $z \in \mathbb{R}^p$
($p = 14$, $\lambda = 0.5$) from training regimes $\mathcal{D}_{\text{train}}$,
producing weight vector $\hat{w} \in \mathbb{R}^p$ and intercept $\hat{\beta}_0$,
with predicted logit $\eta(z) = \hat{\beta}_0 + \hat{w}^\top z$ and probability
$\hat{p}(z) = \sigma(\eta(z)) = (1 + e^{-\eta(z)})^{-1}$.

Calibration on the held-out test regimes $\mathcal{D}_{\text{test}}$ is evaluated
by fitting a two-parameter logistic recalibration model (`collapsePredict.ts:731-766`):

$$\Pr(Y = 1 \mid \eta) = \sigma(a + b\,\eta), \qquad \eta = \ln\frac{\hat{p}}{1 - \hat{p}},$$

via unpenalized Newton–Raphson maximum likelihood over 35 iterations.

**Proposition 3 (Quasi-complete separation and recalibration slope blow-up under covariate shift).**
*Let $\eta_i = \hat{\beta}_0 + \hat{w}^\top z_i$ be the test logits for
$i = 1, \dots, n_{\text{test}}$, standardized using the training mean $\mu_{\text{train}}$
and standard deviation $s_{\text{train}}$. Under a shift to unseen mutation supply
(`elevated` $\times 4$) and unseen intermediate metabolic regimes (`P3, P4, P5`),
suppose early population depletion shifts the standardized test feature vector by
$\Delta z = (\mu_{\text{test}} - \mu_{\text{train}}) / s_{\text{train}}$ along the
direction of $\hat{w}$ while the conditional outcome boundary shifts by $\delta_0$:*

1. *The predicted probabilities $\hat{p}_i = \sigma(\eta_i)$ saturate into the
   upper bin $[0.8, 1.0]$ (in Experiment D, 77 of 92 test runs have $\hat{p}_i \in [0.8, 1.0]$
   with mean predicted probability $0.993$ vs observed collapse rate $72.7\%$),
   yielding $\text{ECE} = 0.250 > 0.10$ and negative Brier skill ($-0.060$).*
2. *In the unpenalized 2-parameter recalibration fit $\max_{a,b} \ell(a,b) = \sum_{i=1}^n \bigl[y_i \ln \sigma(a + b\eta_i) + (1-y_i)\ln(1 - \sigma(a + b\eta_i))\bigr]$,
   the Fisher information (Hessian) matrix is*

   $$H(a,b) = \sum_{i=1}^n \pi_i(1 - \pi_i)\begin{pmatrix} 1 & \eta_i \\ \eta_i & \eta_i^2 \end{pmatrix}, \qquad \pi_i = \sigma(a + b\eta_i).$$

   *When $\hat{p}_i$ is clamped at $1 - \varepsilon$ ($\varepsilon = 10^{-6}$,
   $\eta_{\max} = \ln((1-\varepsilon)/\varepsilon) = 13.8155$) for a cluster of runs
   and a threshold $\eta^*$ nearly separates the lower-logit persistence runs
   from higher-logit collapse runs (quasi-complete separation in 1D logit space),
   the unpenalized MLE $(\hat{a}, \hat{b})$ diverges along the ray $a + b\eta^* = 0$
   with $\hat{b} \to +\infty$ and $\hat{a} = -\hat{b}\eta^* \to -\infty$. With the
   Newton step damped only by the diagonal ridge $10^{-9}$ (`collapsePredict.ts:747-749`)
   and terminated at 35 iterations, $(\hat{a}, \hat{b})$ arrests at
   $\hat{b} = 379{,}685.813$ and $\hat{a} = -15{,}268{,}131.603$ ($\hat{a}/\hat{b} \approx -40.21$).*

*Proof.* At each Newton step, $\pi_i(1-\pi_i) \to 0$ exponentially for all points
with $\eta_i \ne \eta^*$, so $H_{00} H_{11} - H_{01}^2 \to 0^+$ and the Newton
increment $\Delta b = (H_{00} g_1 - H_{01} g_0)/\text{det}(H)$ grows exponentially
until the $10^{-9}$ diagonal floor activates at iteration $\sim 25\text{--}35$.
Note that while $\hat{b} \gg 1$ reflects numerical quasi-separation in the
unregularized recalibration fit rather than timid probability predictions, the
non-parametric calibration metrics—$\text{ECE} = 0.250$ (registered threshold $\le 0.10$)
and $\text{Brier} = 0.244 > \text{Brier}_{\text{base}} = 0.230$ (Brier skill $-0.060$,
registered threshold $\ge 0.10$)—independently and robustly refute `D-PRED-03`. $\square$

## 9. Reproducing the checks

```bash
cd apps/simulation
npx tsx test/mathContracts.test.ts     # 27 contract tests
npx tsx test/mathematics.test.ts       # 22 statistical & identity tests (incl. wilsonCI)
npx tsc --noEmit
npm test -- --fast                     # 52/52 fast test files pass
```

The contract tests use fixed seeds and tolerances at roughly five standard
errors of the sampling distribution, so a pass is a statement about the
implementation rather than about luck. They cover: stream moments and
occupancy, `nextInt` bias and domain, Gaussian KS, cross-stream decorrelation,
seed-domain separation and collision order of magnitude, absence of
`Math.random` in the PRNG sources, every sampler's moments/range/pmf, parameter
rejection, exact replay from a seed, the auditor's planted-violation cases, a
120-tick nominal world, four extreme configurations, and the inertness of the
audit.

The auditor is also a useful runtime assertion in new experiments:

```ts
import { Engine, describeViolations } from '@fractal-life/simulation';

const engine = new Engine(world);
for (let i = 0; i < 200; i++) {
  const { stats } = engine.tick();
  const violations = engine.audit(stats);
  if (violations.length) throw new Error(describeViolations(violations));
}
```

## 10. What this does not establish

It does not show that the model is biologically or physically correct, that the
early-warning claims are true, or that the engine is free of numerical error. It
shows something narrower and checkable: the state stays in the domain its
equations assume, the uniform stream is uniform enough for the sampling work,
the non-uniform primitives are correct where they are used, and the known
deviations are named. Claims about the world remain in [`CLAIMS.md`](CLAIMS.md);
results and their artifacts remain in [`RESULTS.md`](RESULTS.md).
