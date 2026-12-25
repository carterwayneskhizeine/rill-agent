# 001: A plausible personal answer cited a nonexistent source

Date: 2026-12-25. Affected trial: `2b5b2d7`. Status: mitigated; factual support remains an open limitation.

## What happened

During interactive use of the memory experiment, the assistant answered a personal career question with a plausible but incorrect role and an apparent source quotation. The named Markdown file did not exist in the knowledge directory. The user had an actual career record that described a different role. A confident answer with a source looked more reliable than it was.

## Cause

The language model could produce a path, a line number, and a quotation without checking them against the passages it received. A citation was formatted as evidence but was not verified. Later synthetic testing also showed that a valid source reference can accompany an incorrect paraphrase, and that an unsupported earlier model reply can survive in a resumed session. These are different from a nonexistent source: checking a path does not establish the truth of a claim.

## Fix or next step

Commit [1b3ba1d](https://github.com/carterwayneskhizeine/rill-agent/commit/1b3ba1d010591e2122b9ad84e4c38e9cacf26c16) adds source checks, discovery, and bounded retrieval. Commit [0db00e5](https://github.com/carterwayneskhizeine/rill-agent/commit/0db00e5) changes how citation errors affect replies, as described in [incident 002](002-memory-checks-interrupted-conversation.md). The checks are attribution checks, not a general fact verifier.

## Verification

- Reproduce using the synthetic sources and scripted provider in [discovery.test.ts](../experiments/memory/discovery.test.ts). Run `node --test experiments/memory/*.test.ts`.
- A separate scripted experiment on `1b3ba1d` supplied a correct synthetic career passage while returning a false role paired with that passage's actual source. The false paraphrase passed the source check. A resumed session also carried a prior unsupported answer. The experiment establishes a limitation of the checker, not that a live model will always make this error.
- The [memory trial report](../experiments/memory/README.md#acceptance-results) records the model checks and their scope. No personal records or original private quotes are reproduced here.
- On `54a52d5`, a fictional amount taken from an older passage passed with a real citation to a different amount. The [balance tests](../experiments/memory/balance.test.ts) now check the cited yuan amount and date together. The scripted Pi trial rejects the mismatched amount. The limitation for arbitrary paraphrases remains.

## Lesson

Test whether the answer follows from the retrieved evidence, not only whether the source exists. Do not treat a prior assistant assertion as a new authoritative memory.
