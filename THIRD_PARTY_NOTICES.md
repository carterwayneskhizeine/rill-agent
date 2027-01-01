# Third-party notices

Rill includes code adapted from other open-source projects. Each adapted part keeps its license and attribution.

## Letta Code

The memory format and frontmatter helpers in `packages/midi/memory-format.ts` are adapted from Letta Code
(`https://github.com/letta-ai/letta-code`) at commit `848d10a22efb17e52b270106920a8920bb6bca11`, version 0.34.126,
licensed under the Apache License, Version 2.0. The adapted source files are `src/agent/memory-format.ts`,
`src/memory-frontmatter.ts` and the MemFS v2 compilation rules in `src/backend/local/system-prompt-compilation.ts`.
Rill changed path validation, file layout limits, frontmatter handling and index rendering for its own store.
The Apache-2.0 license text is in `LICENSES/Apache-2.0.txt`.

The [port study](docs/reference/letta-code/port.md) identifies the Letta Code 0.34.141 sources used for comparison. The Reflection and Recall instructions are original Rill text. The study adds no bundled Letta prompts, Skills, dependency or third-party benchmark assets.
