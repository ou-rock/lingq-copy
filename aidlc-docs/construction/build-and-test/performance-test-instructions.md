# Performance Test Instructions

## Scope
No dedicated load-test tool or performance threshold is defined in the current package scripts. This run therefore covered build completion and deterministic test execution time only; it is not a load or stress test.

## Recommended Future Run
- Start isolated backend and frontend services.
- Exercise lesson listing, reader loading, vocabulary lookup, review queue, and statistics endpoints with representative data.
- Record p50/p95 latency, throughput, and error rate.
- Keep the database isolated from `backend/data/`.

## Current Result
Performance testing: not executed (N/A).
