# Architecture

The [README](../README.md) owns the product definition. The server owns the state of a task. The runner does the work in a separate workspace. The desktop and phone clients show the same task and send the user's decisions to the server. A client can disconnect without stopping work on the cloud runner.

The [first acceptance test](phase.md) defines the behavior to prove. [External references](reference/README.md) explain what other products do. A reference does not select a dependency or approve a design.
