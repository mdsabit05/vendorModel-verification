# Scoring methodology

**No arbitrary composite score.** Four dimensions are reported separately and every state lists the reasons and evidence behind it.

| Dimension | Source | States |
|---|---|---|
| Model quality | benchmark + drift | CONSISTENT, IMPROVED, POTENTIAL_DEGRADATION, DEGRADED, INCONCLUSIVE |
| Deployment confidence | integrity | HIGH, MEDIUM, LOW, UNKNOWN |
| Quantization evidence | quantization | VERIFIED, VENDOR_DECLARED, BEHAVIORALLY_SUSPECTED, UNKNOWN |
| Service health | performance | HEALTHY, IMPAIRED, UNREACHABLE, UNKNOWN |

## Statistics
- **Wilson score interval** for proportions (z = 1.96).
- **Two-proportion z-test** (pooled) for accuracy changes; degradation requires one-sided p < 0.05 *and* ≥ 5 points drop.
- **Mann-Whitney U** (tie-corrected normal approximation) for latency sample comparisons between artifacts.
- **Jensen-Shannon divergence** (base 2, 0–1) over top-20 first-token probabilities (`exp(logprob)`, renormalised).
- **EWMA / CUSUM / moving average** for trend; CUSUM is a one-sided lower detector.
- **Robust z** (median/MAD) for performance drift.

## Known limits
- The suite is small (n≈46 scored). With n=46 the 95 % interval around 90 % accuracy is roughly ±9 points; the 5-point minimum drop and confirmation rounds exist to keep false alarms low, but small genuine regressions will not be detected. Use `samplesPerItem` > 1 and a larger suite for finer resolution.
- Samples of the same item are treated as independent trials, which overstates precision when sampling at T=0 (identical outputs). Prefer T>0 with several samples if you rely on tight intervals.
- The 0.05 JS threshold for "behavioral divergence" is a documented heuristic, not a calibrated cut-off; calibrate against two known-identical deployments of your model before trusting it.
