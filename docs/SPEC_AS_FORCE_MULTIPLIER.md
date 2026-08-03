# Spec as Force Multiplier

A reflection on building the planning-poker and retro-board apps with LLMs, with and without an implementation-derivable `SPEC.md`.

---

I'm pleased with the general ability of an LLM to create both of these apps purely from a `SPEC.md` file. The original code I generated in Claude took roughly **40 minutes of planning** and **20 minutes of implementation** for both. But to be fair, that was before I had a `SPEC.md` file — I only had an idea to work with.

---

## Why that comparison is uneven (and still informative)

That matches what the Agy vs Grok review suggests: once the hard decisions are written down, implementation looks almost mechanical — though see the caveat below on how far that claim actually holds.

A good `SPEC.md` is doing a lot of the work that used to live in that ~40 minutes of planning — exact status codes, no-op rules, CAS vs WATCH, dual rate-limit keys, “votes never redacted server-side,” slug shape, TTL, SSE disconnect ordering. Without that, an agent (or human) has to invent product and architecture at the same time, which is where most of the thrash and second-guessing comes from.

What came later — turning “an idea” into an **implementation-derivable** spec — is the force multiplier. Agy’s ~9m + ~3m and Grok’s comparable runs are less “LLMs got smarter at poker apps” and more “the problem was already fully specified.” Claude’s 40+20 with only an idea was partly product design, partly systems design, partly code.

### Fairer comparison frame

| Starting point | What the model must invent | Time / risk |
|----------------|----------------------------|-------------|
| Idea only | Product + architecture + API + edge cases + code | High (original Claude path) |
| Full SPEC | Code (and taste around structure/tests) | Low (Agy / Grok path) |

The interesting result from this folder isn’t just speed — it’s that **two different agents, from the same SPEC alone, both landed faithful apps**. That says the specs are strong enough to be the contract, which is exactly the point of writing them that way.

---

## Caveat: what this evidence actually supports

The convergence claim above is well-supported: reading the actual code (not just the review's prose), both agents independently landed on the *same* non-obvious architectural calls — SSE over WebSockets, Lua-script CAS for concurrency, slug-ID shape, client-side-only redaction, rate limits with `Retry-After` — purely from the spec. That's real signal that the spec, not agent taste, was driving those decisions.

Two things are worth being more careful about, though:

1. **The 40+20 vs. 9+3 comparison isn't a controlled experiment.** It's one person's memory of one earlier session, against a different model, at a different time, on a task they'd already solved once. By the time the `SPEC.md` existed, the human had already done the product-design thinking that produced it — so part of the later speedup is "the thinking was already done and written down," which is a different (if related) claim from "specs make implementation mechanical for an agent that hasn't seen the problem before." The "Natural next experiments" section below already proposes the fix (same model, spec vs. idea) — that experiment hasn't been run yet, so the causal story here is a hypothesis, not a result.

2. **The spec collapsed variance in *what* to build, not in *how carefully* to build it.** The independently-verified [`AGY_VS_GROK_REVIEW.md`](./AGY_VS_GROK_REVIEW.md) found real, confirmed engineering gaps between the two agents despite the identical spec: one implementation has a genuine rate-limiter race condition, a blocking busy-wait on startup, and meaningfully thinner edge-case test coverage on both apps (9 vs. 19 tests on poker, 16 vs. 23 on retro). So "implementation looks almost mechanical" overstates it — a fully-derivable spec appears to remove most of the *product/architecture* coin flip, but engineering rigor (concurrency correctness, hardening, test depth) still varied a lot between agents working from the exact same contract.

---

## Natural next experiments

If you ever want to push the eval further:

1. **Time-to-green with the SPEC vs a one-paragraph idea** for the *same* model — isolates “spec quality” from “agent brand.”
2. **Hand the SPEC to a weaker/faster model** and see where it still fails — surfaces which constraints are load-bearing vs merely documented.

---

## Related

- Full implementation comparison: [`AGY_VS_GROK_REVIEW.md`](./AGY_VS_GROK_REVIEW.md) — originally self-authored by Grok, since independently re-verified against source by a third party (Claude) with no stake in either codebase; corrections are logged in that doc's appendix.
- Specs: [`poker/SPEC.md`](../gemini-agy/poker/SPEC.md), [`retro/SPEC.md`](../gemini-agy/retro/SPEC.md)

---

*Recorded: 2026-08-01*
*Related-doc link corrected and cross-referenced to independent verification: 2026-08-03*
