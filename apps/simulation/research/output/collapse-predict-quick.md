# Experiment D - predicting collapse before it is visible

Generated 2026-10-31T09:44:48.887Z. 600-tick agent-engine runs; features from ticks 40-140; outcome from ticks 500-600. Collapse: late mean alive < 10; persistence: late mean alive >= 30; the interval between is reported as ambiguous and excluded from fit and scoring.

## Design

24 conditions = 3 rules (clonal x0, legacy x1, elevated x4 mutation supply) x 8 parameter regimes (metabolismBase, foodRegenRate). Training: clonal/legacy x P0,P1,P2,P6,P7 (10 conditions, seeds d.c0..d.c7). Test: elevated x all 8 (unseen rule) plus clonal/legacy x P3,P4,P5 (unseen parameter regimes), seeds d.c8..d.c15. No seed and no condition is shared between training and test.

| regime | metabolismBase | foodRegenRate | split |
| :-- | ---: | ---: | :-- |
| P0 | 6 | 0.0027 | train |
| P1 | 8 | 0.0027 | train |
| P2 | 10 | 0.0027 | train |
| P3 | 12 | 0.0027 | test (unseen parameter) |
| P4 | 8 | 0.0018 | test (unseen parameter) |
| P5 | 10 | 0.0018 | test (unseen parameter) |
| P6 | 12 | 0.0018 | train |
| P7 | 16 | 0.0018 | train |

## Features

All predictors are computed inside the early window only. Population features: level, log trend, CV, lag-1 autocorrelation, mean-crossing rate, trough/mean. Entropy: species Shannon entropy and normalised spatial entropy on a 16 x 16 torus grid. Spatial structure: Moran's I with rook weights, occupied-neighbour fraction, occupancy, largest 4-connected component, radius of gyration around the circular centroid. Energy: mean energy / capacity. No condition label or late-window value is a predictor.

| feature | family |
| :-- | :-- |
| log mean population | population / temporal |
| population trend (per 100 ticks) | population / temporal |
| population CV | population / temporal |
| population AR(1) | population / temporal |
| population flicker | population / temporal |
| population trough / mean | population / temporal |
| species entropy (bits) | entropy |
| spatial entropy (normalised) | entropy |
| Moran's I | spatial structure |
| occupied-neighbour fraction | spatial structure |
| occupied bins | spatial structure |
| largest component / occupied | spatial structure |
| radius of gyration / world | spatial structure |
| mean energy / capacity | energy |

## Training and test labels

Training: 1 labelled runs (0 collapse, 1 persist, 1 ambiguous); training base rate 0.0%. Test: 2 labelled runs (2 collapse, 0 persist, 0 ambiguous); test base rate 100.0%.

## Held-out performance

| model | features | AUC | 95% cluster CI | Brier | Brier skill | ECE | slope |
| :-- | ---: | ---: | :--: | ---: | ---: | ---: | ---: |
| full | 14 | 0.500 | [0.500, 0.500] | 1.000 | 0.000 | 1.000 | n/a |
| population | 2 | 0.500 | [0.500, 0.500] | 1.000 | 0.000 | 1.000 | n/a |
| temporal | 6 | 0.500 | [0.500, 0.500] | 1.000 | 0.000 | 1.000 | n/a |
| entropy | 2 | 0.500 | [0.500, 0.500] | 1.000 | 0.000 | 1.000 | n/a |
| structure | 5 | 0.500 | [0.500, 0.500] | 1.000 | 0.000 | 1.000 | n/a |
| noEntropy | 12 | 0.500 | [0.500, 0.500] | 1.000 | 0.000 | 1.000 | n/a |
| noStructure | 9 | 0.500 | [0.500, 0.500] | 1.000 | 0.000 | 1.000 | n/a |

## Pre-registered claims

| ID | claim | verdict | result |
| :-- | :-- | :-- | :-- |
| D-PRED-01 | The full early-window model discriminates collapse from persistence on unseen conditions (test AUC >= 0.70, cluster-bootstrap lower bound > 0.50). | **refuted** | test AUC 0.500 [0.500, 0.500] on 2 labelled runs (2 collapses). |
| D-PRED-02 | The full model beats the population-size-plus-trend baseline by at least 0.05 AUC and has Brier skill >= 0.10. | **refuted** | delta AUC 0.000 [0.000, 0.000]; Brier skill 0.000 (population AUC 0.500). |
| D-PRED-03 | The full model remains calibrated on unseen conditions (ECE <= 0.10 and calibration slope in [0.5, 1.5]). | **refuted** | ECE 1.000; calibration slope NaN, intercept NaN; Brier 1.000 vs base 1.000. |
| D-PRED-04 | Entropy alone is not a universal collapse indicator: the entropy-only model fails the same discrimination bar (AUC < 0.70). | **supported** | entropy-only test AUC 0.500 [0.500, 0.500]; full minus entropy delta 0.000 [0.000, 0.000]. |
| D-PRED-05 | Spatial structure adds predictive value beyond population and temporal features (full minus temporal AUC >= 0.05, bootstrap lower bound > 0). | **refuted** | full minus temporal delta AUC 0.000 [0.000, 0.000] (temporal AUC 0.500). |

## Reliability (full model)

| predicted bin | n | mean predicted | observed collapse |
| :-- | ---: | ---: | ---: |
| 0.0-0.2 | 2 | 0.000 | 100.0% |
| 0.2-0.4 | 0 | 0.000 | 0.0% |
| 0.4-0.6 | 0 | 0.000 | 0.0% |
| 0.6-0.8 | 0 | 0.000 | 0.0% |
| 0.8-1.0 | 0 | 0.000 | 0.0% |

## Conditions

| condition | split | unseen | n | collapse | persist | ambiguous | mean predicted | observed | early alive | late alive | late / early |
| :-- | :-- | :-- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| clonal.P0 | train | none | 1 | 0 | 1 | 0 | 0.000 | 0.0% | 45.5 | 35.1 | 0.77 |
| clonal.P3 | test | parameter | 1 | 1 | 0 | 0 | 0.000 | 100.0% | 5.0 | 0.0 | 0.00 |
| elevated.P0 | test | rule | 1 | 1 | 0 | 0 | 0.000 | 100.0% | 12.9 | 9.7 | 0.75 |
| legacy.P6 | train | none | 1 | 0 | 0 | 1 | 0.000 | 0.0% | 13.2 | 13.7 | 1.03 |

## Univariate test AUCs (descriptive, not the model)

| feature | train AUC | test AUC | test direction |
| :-- | ---: | ---: | :-- |
| log mean population | 0.500 | 0.500 | higher in collapse |
| population trend (per 100 ticks) | 0.500 | 0.500 | higher in collapse |
| population CV | 0.500 | 0.500 | higher in collapse |
| population AR(1) | 0.500 | 0.500 | higher in collapse |
| population flicker | 0.500 | 0.500 | higher in collapse |
| population trough / mean | 0.500 | 0.500 | higher in collapse |
| species entropy (bits) | 0.500 | 0.500 | higher in collapse |
| spatial entropy (normalised) | 0.500 | 0.500 | higher in collapse |
| Moran's I | 0.500 | 0.500 | higher in collapse |
| occupied-neighbour fraction | 0.500 | 0.500 | higher in collapse |
| occupied bins | 0.500 | 0.500 | higher in collapse |
| largest component / occupied | 0.500 | 0.500 | higher in collapse |
| radius of gyration / world | 0.500 | 0.500 | higher in collapse |
| mean energy / capacity | 0.500 | 0.500 | higher in collapse |

## Reading the table

- AUC is the probability that a randomly chosen collapse run scores above a randomly chosen persistence run; 0.5 is chance. The 95% interval is a cluster bootstrap over test conditions, not over runs, because runs within a condition are not independent.
- Brier skill is 1 - Brier(model) / Brier(training base rate on the same test runs); positive means the model beats always predicting the training collapse rate. ECE is the weighted gap between predicted and observed collapse frequency over five probability bins.
- Calibration slope comes from a logistic fit of outcome on the model logit on the test split; 1 is perfect, below 1 means predictions are too extreme, above 1 too timid.

## Honest reading

The run-level labels are noisy by construction: the same condition can persist or collapse on different seeds, and that seed-to-seed variation is exactly what the early features have to anticipate. The test split also changes the base rate and the mutation rule, so a model that only memorises condition-level stress will lose calibration even if its ranking survives. A positive result is therefore about transportable early structure, not about a deterministic forecast. An ambiguous label is not a hidden success: those runs are excluded and counted above.

## Pilot disclosure (exploratory, not evidence)

The condition grid and the 10/30 alive outcome thresholds were chosen after 3 pilot seeds (`d.p0`..`d.p2`) and a small number of single-seed grids. Those runs are not reused here: the confirmatory seeds `d.c0`..`d.c15` are fresh, and the split was frozen before they were opened. The pilot showed that constant high metabolism alone does not guarantee collapse within 600 ticks (some worlds settle at a low but nonzero population), which is why the outcome is an absolute late-window alive count rather than a ratio to the founder peak.

## Artifacts

`research/output/collapse-predict.{md,json,csv}` and `research/output/collapse-predict-cache.jsonl`. Reproduce with `npm run research:collapse` (from `apps/simulation`) or `-- --from-cache` to re-render without simulating.
