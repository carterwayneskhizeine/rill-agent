# code-offline

[Public repository](https://github.com/opensecurity/code-offline). The repository packages the Pi coding agent and a local llama.cpp server in a small Docker Compose stack. Its stated purpose is to run a local model and the agent without external model APIs, keeping code and data on the local machine. The stack is a deployment example, not a client or a new harness.

Read on 2026-12-28 from the local clone at commit `eff4c008bbf5dab3b9190ccd31c339afe5363853`, the latest commit (`main` matched `origin/main`). The repository has **no LICENSE file**; the public source grants no reuse license by default. Only the README, Dockerfiles, Compose files, Makefile, `.env.example`, and `agent_data` were read. The stack was not built or run. Paths are relative to the repository root.

## 1. What the stack contains

| File | Purpose |
|---|---|
| [`Dockerfile.agent`](https://github.com/opensecurity/code-offline/blob/eff4c008bbf5dab3b9190ccd31c339afe5363853/Dockerfile.agent) | Builds a Node 22 image, installs Git, GitHub CLI, and the Pi coding agent globally, creates `/home/node/.pi` and `/workspace`, drops to user `node`, and uses `pi` as the entry point. |
| [`Dockerfile.llama.cpu`](https://github.com/opensecurity/code-offline/blob/eff4c008bbf5dab3b9190ccd31c339afe5363853/Dockerfile.llama.cpu) and [`Dockerfile.llama.gpu`](https://github.com/opensecurity/code-offline/blob/eff4c008bbf5dab3b9190ccd31c339afe5363853/Dockerfile.llama.gpu) | Clone llama.cpp from GitHub, build it with CMake (CUDA off or on), and run `llama-server` as user `llamauser`. |
| [`docker-compose.cpu.yml`](https://github.com/opensecurity/code-offline/blob/eff4c008bbf5dab3b9190ccd31c339afe5363853/docker-compose.cpu.yml) and [`docker-compose.gpu.yml`](https://github.com/opensecurity/code-offline/blob/eff4c008bbf5dab3b9190ccd31c339afe5363853/docker-compose.gpu.yml) | Define an `llm` service and an `agent` service under the `interactive` Compose profile. |
| [`Makefile`](https://github.com/opensecurity/code-offline/blob/eff4c008bbf5dab3b9190ccd31c339afe5363853/Makefile) | Selects the CPU or GPU Compose file through `MODE=cpu|gpu` and exposes `build`, `upgrade`, `start`, `stop`, `agent`, `logs`, and `clean`. |
| [`agent_data/agent/models.json`](https://github.com/opensecurity/code-offline/blob/eff4c008bbf5dab3b9190ccd31c339afe5363853/agent_data/agent/models.json) and [`settings.json`](https://github.com/opensecurity/code-offline/blob/eff4c008bbf5dab3b9190ccd31c339afe5363853/agent_data/agent/settings.json) | Preconfigure the Pi provider `llama-cpp`, pointing at `http://llm:8001/v1`, and the default model. |

```mermaid
flowchart LR
    W["./workspace"] -->|"/workspace"| A
    D["./agent_data"] -->|"/home/node/.pi"| A
    Mo["./models"] -->|"/models"| L["llm service<br/>llama-server :8001"]
    Env[".env values<br/>model, context, port"] --> L
    subgraph Agent["agent service (profile interactive)"]
        A["node:22 image<br/>@mariozechner/pi-coding-agent<br/>user node, entrypoint pi"]
    end
    subgraph LLM["llm service"]
        L
    end
    A -->|"OpenAI-compatible HTTP<br/>http://llm:8001/v1"| L
    L -->|"127.0.0.1:${LLAMA_PORT}"| HostPort["host loopback port"]
```

## 2. Relationship to Pi

The repository predates the current Pi npm scope. Its README links the old `badlogic/pi-mono` coding-agent path ([`README.md`](https://github.com/opensecurity/code-offline/blob/eff4c008bbf5dab3b9190ccd31c339afe5363853/README.md#L3)), and `Dockerfile.agent` installs `@mariozechner/pi-coding-agent` globally with no version ([`Dockerfile.agent`](https://github.com/opensecurity/code-offline/blob/eff4c008bbf5dab3b9190ccd31c339afe5363853/Dockerfile.agent#L13)). It does not reference `@earendil-works/pi-*`. Because nothing is pinned, the package installed at image build time can differ from the version the example was written for; the checkout does not record an installed Pi version. The provided `settings.json` carries `lastChangelogVersion: "0.55.4"`, which is evidence of an older CLI generation, not a pin on the build.

The code is only a process and container layout around the Pi CLI. It adds no agent loop, tools, session format, or interface of its own. The agent's history, settings, and auth persist in the host `agent_data/` directory through the `/home/node/.pi` bind mount; the project files persist in `workspace/` through `/workspace`. Both directories are ignored by Git except for `.keep` files, and `.env` is ignored ([`.gitignore`](https://github.com/opensecurity/code-offline/blob/eff4c008bbf5dab3b9190ccd31c339afe5363853/.gitignore)).

## 3. Run path and configuration

`make start` creates `workspace`, `models`, and `agent_data`, runs `chmod 777` on the latter two, then starts the chosen Compose file detached. The `llm` service starts llama.cpp with `-hf` and the model name from `.env`, binds container port `8001` to `127.0.0.1:${LLAMA_PORT:-8001}`, and uses `./models` as the Hugging Face cache. `make agent` runs `docker compose -f docker-compose.$(MODE).yml run --rm agent`; the `agent` service therefore mounts the same workspace and agent data, starts only through that interactive run, and passes no `--host` or port to the host. `make stop` downs the selected stack; `make clean` runs `down -v` for both Compose files. The host `models/` and `workspace/` directories are bind mounts, so `down -v` does not delete their contents.

The CPU and GPU Compose files differ in model default, context length, and GPU reservation. CPU defaults to `LLAMA_CTX_SIZE=16384` and `unsloth/Qwen3.5-9B-GGUF:UD-Q4_K_XL`, passing `--alias unsloth/Qwen3.5-9B-GGUF` to llama.cpp. GPU defaults to `128000`, asks Compose for an NVIDIA device reservation, and passes `unsloth/Qwen3.5-35B-A3B-GGUF:UD-Q4_K_XL` without an `--alias`. The README shows a third pair of model IDs in `agent_data`: `unsloth/Qwen3.5-4B-GGUF` as the default and `unsloth/Qwen3.5-35B-A3B-GGUF` as the second model. Thus the committed default model (`unsloth/Qwen3.5-4B-GGUF`) is not the model either Compose file starts by default, and the CPU alias (`unsloth/Qwen3.5-9B-GGUF`) is absent from `models.json`; this is a source-visible configuration mismatch that was not tested. `.env.example` also defines `OPENAI_API_KEY`, but neither Compose file passes it to the `agent` service and `models.json` sets `apiKey` to `none`.

[`Makefile`](https://github.com/opensecurity/code-offline/blob/eff4c008bbf5dab3b9190ccd31c339afe5363853/Makefile#L34-L58) is the only orchestration layer. `docker compose run` starts the `agent` container after creating the `llm` dependency, but Compose does not wait for a health check; the user must wait for llama.cpp to load the model before the first request. Model files download on first `llm` start, so the first run needs network access to Hugging Face even though inference then stays local. Building the images clones llama.cpp and installs the agent from public registries; the source records no image digest or Git commit for either download.

## 4. Isolation and operational observations

The runtime boundary is the Docker container: the agent runs as the unprivileged `node` user with only the workspace and its own `.pi` directory mounted, and llama.cpp runs as `llamauser`. The `llm` port is bound to host loopback only. The agent image contains `build-essential`, `python3`, `git`, and `gh`, and the Pi CLI runs with whatever tools it exposes inside that container; there is no separate sandbox inside the agent container in this repository. `make start` makes `models/` and `agent_data/` world-writable on the host, and the agent's session files and possible credentials live in `agent_data/`; these are plain bind mounts, not access-controlled volumes. There is no health check, restart policy for the one-shot agent, or documented support for multiple concurrent agent containers sharing `agent_data`.

## 5. Relevance to Rill

This repository is useful as a minimal deployment reference, not as an integration candidate:

- It shows one simple split: run the model server on a loopback-only service, put the agent in a separate container with only the workspace and its own home mounted, and configure the model through an OpenAI-compatible endpoint. That shape is close to how a future Rill installation could keep a local model server separate from the agent.
- It also shows the limits of that shape. The source is unpublished under any reuse license, the Pi package and llama.cpp are unpinned, the preconfigured model names drift from the Compose defaults, and the Compose files rely on the container as the only security boundary. Rill should not copy the setup as-is or treat it as a verified offline deployment.
- The local-inference part is outside Rill's current terminal-and-personal-assistant scope. It is worth revisiting only if a later requirement asks for local model serving, and then with an explicit version policy, a health check, and a documented host-data protection rule.

## 6. Research limits

Only two commits exist in the clone (`init` and a README capitalization fix), and the repository contains no tests. Nothing was built or executed. All statements above come from the committed configuration files; the actual behavior of the old unscoped Pi package, llama.cpp model loading, and the model-name mismatch remain unverified.
