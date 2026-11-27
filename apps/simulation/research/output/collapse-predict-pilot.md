> **EXPLORATORY PILOT, NOT EVIDENCE.** Pilot seeds were used to choose the grid; the confirmatory split uses fresh seeds.

# Experiment D - predicting collapse before it is visible

Generated 2026-10-31T09:50:51.966Z. 600-tick agent-engine runs; features from ticks 40-140; outcome from ticks 500-600. Collapse: late mean alive < 10; persistence: late mean alive >= 30; the interval between is reported as ambiguous and excluded from fit and scoring.

## Design

24 conditions = 3 rules (clonal x0, legacy x1, elevated x4 mutation supply) x 8 parameter regimes (metabolismBase, foodRegenRate). Training: clonal/legacy x P0,P1,P2,P6,P7 (10 conditions, seeds d.p0..d.p2 (3)). Test: elevated x all 8 (unseen rule) plus clonal/legacy x P3,P4,P5 (unseen parameter regimes) (14 conditions, seeds d.p0..d.p2 (3)). Exploratory reuse: 3 seed(s) appear on both sides (d.p0, d.p1, d.p2); this artifact is not the registered split.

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

Training: 27 labelled runs (10 collapse, 17 persist, 3 ambiguous); training base rate 37.0%. Test: 37 labelled runs (15 collapse, 22 persist, 5 ambiguous); test base rate 40.5%.

## Label gate

**Passed.** Training 27 labelled (10 collapse / 17 persist); test 37 labelled (15 collapse / 22 persist). The gate requires at least 8 labelled runs and at least 3 of each class in both splits.

## Held-out performance

| model | features | AUC | 95% cluster CI | Brier | Brier skill | ECE | slope |
| :-- | ---: | ---: | :--: | ---: | ---: | ---: | ---: |
| full | 14 | 1.000 | [1.000, 1.000] | 0.015 | 0.937 | 0.037 | 14.423 |
| population | 2 | 0.912 | [0.797, 0.979] | 0.113 | 0.534 | 0.080 | 1.258 |
| temporal | 6 | 0.982 | [0.947, 1.000] | 0.057 | 0.763 | 0.108 | 1.545 |
| entropy | 2 | 0.664 | [0.519, 0.803] | 0.225 | 0.072 | 0.120 | 0.639 |
| structure | 5 | 0.991 | [0.950, 1.000] | 0.052 | 0.784 | 0.042 | 1.517 |
| noEntropy | 12 | 1.000 | [1.000, 1.000] | 0.015 | 0.937 | 0.037 | 14.417 |
| noStructure | 9 | 0.997 | [0.984, 1.000] | 0.019 | 0.921 | 0.036 | 3.613 |

## Pre-registered claims

| ID | claim | verdict | result |
| :-- | :-- | :-- | :-- |
| D-PRED-01 | The full early-window model discriminates collapse from persistence on unseen conditions (test AUC >= 0.70, cluster-bootstrap lower bound > 0.50). | **supported** | test AUC 1.000 [1.000, 1.000] on 37 labelled runs (15 collapses). |
| D-PRED-02 | The full model beats the population-size-plus-trend baseline by at least 0.05 AUC and has Brier skill >= 0.10. | **supported** | delta AUC 0.088 [0.021, 0.203]; Brier skill 0.937 (population AUC 0.912). |
| D-PRED-03 | The full model remains calibrated on unseen conditions (ECE <= 0.10 and calibration slope in [0.5, 1.5]). | **refuted** | ECE 0.037; calibration slope 14.423, intercept 21.377; Brier 0.015 vs base 0.242. |
| D-PRED-04 | Entropy alone is not a universal collapse indicator: the entropy-only model fails the same discrimination bar (AUC < 0.70). | **supported** | entropy-only test AUC 0.664 [0.519, 0.803]; full minus entropy delta 0.336 [0.197, 0.481]. |
| D-PRED-05 | Spatial structure adds predictive value beyond population and temporal features (full minus temporal AUC >= 0.05, bootstrap lower bound > 0). | **inconclusive** | full minus temporal delta AUC 0.018 [0.000, 0.053] (temporal AUC 0.982). |

## Reliability (full model)

| predicted bin | n | mean predicted | observed collapse |
| :-- | ---: | ---: | ---: |
| 0.0-0.2 | 22 | 0.022 | 0.0% |
| 0.2-0.4 | 1 | 0.278 | 100.0% |
| 0.4-0.6 | 0 | 0.000 | 0.0% |
| 0.6-0.8 | 0 | 0.000 | 0.0% |
| 0.8-1.0 | 14 | 0.987 | 100.0% |

## Conditions

| condition | split | unseen | n | collapse | persist | ambiguous | mean predicted | observed | early alive | late alive | late / early |
| :-- | :-- | :-- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| clonal.P0 | train | none | 3 | 0 | 3 | 0 | 0.011 | 0.0% | 42.4 | 206.3 | 5.00 |
| clonal.P1 | train | none | 3 | 1 | 2 | 0 | 0.309 | 33.3% | 30.8 | 126.2 | 3.74 |
| clonal.P2 | train | none | 3 | 1 | 2 | 0 | 0.344 | 33.3% | 19.5 | 85.8 | 4.10 |
| clonal.P3 | test | parameter | 3 | 1 | 2 | 0 | 0.363 | 33.3% | 11.5 | 58.9 | 4.55 |
| clonal.P4 | test | parameter | 3 | 1 | 2 | 0 | 0.338 | 33.3% | 28.6 | 85.1 | 2.61 |
| clonal.P5 | test | parameter | 3 | 1 | 2 | 0 | 0.372 | 33.3% | 17.9 | 47.0 | 2.27 |
| clonal.P6 | train | none | 3 | 1 | 1 | 1 | 0.492 | 50.0% | 10.2 | 40.7 | 3.42 |
| clonal.P7 | train | none | 3 | 2 | 1 | 0 | 0.680 | 66.7% | 5.7 | 17.1 | 2.47 |
| elevated.P0 | test | rule | 3 | 0 | 3 | 0 | 0.008 | 0.0% | 39.7 | 266.4 | 7.25 |
| elevated.P1 | test | rule | 3 | 1 | 2 | 0 | 0.322 | 33.3% | 27.4 | 168.3 | 5.25 |
| elevated.P2 | test | rule | 3 | 1 | 1 | 1 | 0.499 | 50.0% | 17.1 | 105.4 | 4.38 |
| elevated.P3 | test | both | 3 | 1 | 1 | 1 | 0.500 | 50.0% | 10.0 | 75.9 | 5.55 |
| elevated.P4 | test | both | 3 | 1 | 1 | 1 | 0.485 | 50.0% | 25.8 | 81.8 | 2.69 |
| elevated.P5 | test | both | 3 | 1 | 1 | 1 | 0.500 | 50.0% | 15.6 | 80.8 | 3.58 |
| elevated.P6 | test | rule | 3 | 2 | 1 | 0 | 0.424 | 66.7% | 9.5 | 55.4 | 4.61 |
| elevated.P7 | test | rule | 3 | 2 | 1 | 0 | 0.679 | 66.7% | 5.5 | 24.3 | 3.33 |
| legacy.P0 | train | none | 3 | 0 | 3 | 0 | 0.009 | 0.0% | 42.5 | 207.3 | 5.01 |
| legacy.P1 | train | none | 3 | 1 | 2 | 0 | 0.316 | 33.3% | 30.2 | 128.7 | 3.80 |
| legacy.P2 | train | none | 3 | 1 | 2 | 0 | 0.344 | 33.3% | 19.7 | 110.8 | 5.08 |
| legacy.P3 | test | parameter | 3 | 1 | 2 | 0 | 0.361 | 33.3% | 11.6 | 76.1 | 5.83 |
| legacy.P4 | test | parameter | 3 | 1 | 2 | 0 | 0.336 | 33.3% | 28.3 | 74.9 | 2.31 |
| legacy.P5 | test | parameter | 3 | 1 | 1 | 1 | 0.499 | 50.0% | 17.7 | 50.8 | 2.42 |
| legacy.P6 | train | none | 3 | 1 | 1 | 1 | 0.497 | 50.0% | 10.3 | 44.3 | 3.72 |
| legacy.P7 | train | none | 3 | 2 | 0 | 1 | 0.992 | 100.0% | 5.7 | 12.7 | 1.88 |

## Univariate test AUCs (descriptive, not the model)

| feature | train AUC | test AUC | test direction |
| :-- | ---: | ---: | :-- |
| log mean population | 0.197 | 0.330 | lower in collapse |
| population trend (per 100 ticks) | 0.053 | 0.091 | lower in collapse |
| population CV | 0.900 | 0.909 | higher in collapse |
| population AR(1) | 0.676 | 0.861 | higher in collapse |
| population flicker | 0.174 | 0.255 | lower in collapse |
| population trough / mean | 0.176 | 0.188 | lower in collapse |
| species entropy (bits) | 0.500 | 0.500 | higher in collapse |
| spatial entropy (normalised) | 0.200 | 0.336 | lower in collapse |
| Moran's I | 0.218 | 0.261 | lower in collapse |
| occupied-neighbour fraction | 0.165 | 0.252 | lower in collapse |
| occupied bins | 0.176 | 0.326 | lower in collapse |
| largest component / occupied | 0.571 | 0.397 | lower in collapse |
| radius of gyration / world | 0.024 | 0.039 | lower in collapse |
| mean energy / capacity | 0.029 | 0.006 | lower in collapse |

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
