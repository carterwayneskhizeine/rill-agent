# Hermes Agent

The [midi-loop source notes](https://github.com/carterwayneskhizeine/midi-loop/tree/main/docs/reference/hermes-agent) describe two separate responsibilities in the [Hermes Agent repository](https://github.com/NousResearch/hermes-agent).

- Background review can turn a lesson from a completed turn into a new Skill or a revision to an existing one. See `agent/background_review.py`.
- A curator uses records of Skill usage to maintain eligible Skills, including archiving and restoring them. See `agent/curator.py`, `tools/skill_usage.py`, and `hermes_cli/curator.py`.

These mechanisms inform the [Skill learning research questions](../../behavior.md#learning-skills). The [Pi extension with a similar name](../pi-hermes-memory/README.md) has its own behavior to test. The [reference index](../README.md) records the scope and date of the source reading.
