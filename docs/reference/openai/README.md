# OpenAI Dot, ChatGPT desktop, and Codex

**Reading date:** 2026-12-16. **Status:** reference only; Rill does not depend on any of these products.

The three useful ideas are different. **Dot stays responsible for an ongoing task. ChatGPT Work produces something the user can review and use. Codex makes changes in a project and shows the evidence.** Rill can learn from all three without making its first release three products.

This report separates OpenAI's published behavior, observations from the owner's Dot, and suggestions for Rill. Availability varies by account, region, plan, workspace policy, client and rollout. A feature in the desktop app does not necessarily run on the desktop computer. Public sources do not establish the private implementation of Dot or ChatGPT, and this report does not guess it.

## 1. Choose the right product and machine

| Surface | What the person does | Where the work runs | What the person gets back |
|---|---|---|---|
| Dot | Give an ongoing responsibility, ask for help, or follow up in the same conversation | Dot's cloud computer, connected services, or an authorized computer, depending on the task | A message, result, question, approval request, or Activity entry |
| ChatGPT Chat | Ask, discuss, search, analyze an upload, or write something together | ChatGPT and the tools available in the conversation | An answer, cited findings, or an output such as a file or image |
| ChatGPT Work | Ask for a task with a finished result | A cloud environment, or a selected desktop computer when available and permitted | A report, editable document, spreadsheet, presentation, or other work product |
| Codex local or remote | Ask for work in a development project; review changes or respond from another device | The selected project host; a phone controlling that host does not move the files or shell | Diffs, tests, command results, worktrees, or changes the user can review |
| Codex Cloud | Run a development task without keeping a laptop on | A cloud task workspace, with its own setup and access rules | Changes, checks, and a follow-up or pull request where supported |

[Desktop app overview](https://help.openai.com/en/articles/20001276-moving-to-the-new-chatgpt-desktop-app) · [Work and Codex](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex) · [Dot overview](https://learn.chatgpt.com/docs/dots) · [Codex Cloud](https://learn.chatgpt.com/docs/cloud)

## 2. Dot: a personal assistant that follows up

### Conversation and ongoing work

- A personal Dot has its own conversation. A person can give it a goal, attach context, answer a question, or change direction without starting again. Activity shows the task timeline, progress, results and requests for input.
- Dot can do work directly or ask ChatGPT Work to make an artifact or Codex to work on a project. A delegated task can have its own conversation. The user's Dot conversation remains a place to ask for progress or give feedback; it is not the delegated task's log.
- Dot can use relevant ChatGPT memory and its own saved context about preferences, decisions and responsibilities. It does not publicly promise that every fact from one chat appears in another. Context available to the assistant is not permission to repeat it to a different audience.
- Background research can surface suggestions. The public guide distinguishes research from taking action: the research itself does not send messages, edit connected services, or operate a browser or computer. Keep a suggestion separate from an authorized task.
- The user can inspect work, change direction, stop a delegated task, or pause Dot. Select Activity for task-specific progress rather than treating every task update as a message.

[Getting started](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot) · [Tasks and memory](https://learn.chatgpt.com/docs/dots/tasks-and-memory) · [Controls](https://learn.chatgpt.com/docs/dots/controls) · [Delegating to Work or Codex](https://developers.openai.com/training/walkthroughs/dots/work-and-codex)

### Channels, scheduling, and connected apps

| Feature | What it does | What it does not imply |
|---|---|---|
| ChatGPT messages | Talk to the same Dot on supported web, desktop, iOS and Android surfaces | Every ChatGPT or Codex conversation is part of the Dot conversation |
| Slack and email | Where enabled, work with Dot through a connected channel or its assigned address; the public guides describe setup and audience controls | Connecting a messaging channel automatically grants access to the user's whole Slack workspace or inbox |
| Calls and texting | Open the Dot conversation to call on a supported client; eligible users can set up the documented texting beta | Phone calls and texting are the same feature, or SMS and every account are supported |
| Reminders and recurring tasks | Ask for a later reminder or repeated check; inspect and pause it in Activity or Scheduled | A reminder authorizes future external actions beyond its instructions |
| Plugins and connected apps | Read permitted information or perform supported actions using account and workspace permissions | Every integration can write, or installing a plugin removes the approval decision |

[Messaging channels](https://learn.chatgpt.com/docs/dots/channels) · [Getting started and eligibility](https://help.openai.com/en/articles/20001530-getting-started-with-your-dot) · [Dot privacy, security and permissions](https://help.openai.com/en/articles/20001529-dots-privacy-security-and-safety-faqs)

### Cloud computer, connected computer, and browser

- Dot has its own cloud computer and a cloud browser. For supported browser work the user can see a preview, take over, and return control. A cloud browser sign-in is not the user's local Chrome profile.
- A user may separately connect a computer from the desktop app and grant access. A task that depends on that machine needs the machine online and the app available. It cannot recover a file that exists only on an offline machine by running somewhere else.
- Connecting a computer grants only the allowed access. File access, app connections, browser sign-in, action approval, and direct operating-system login are different things.
- Public docs explain what the user can do. They do not establish a public shell address, root access, a specific virtual-machine design, or access to private assistant state.

[Connect computers and apps](https://learn.chatgpt.com/docs/dots/computers-and-apps) · [Cloud browser](https://help.openai.com/en/articles/20001280-using-cloud-browser-in-chatgpt)

### What the owner's Dot actually did

Project conversations provide two direct checks: the owner messaged Dot from another device while Dot worked on an authorized checkout on a separate Linux computer, and Dot separately worked with a Git checkout on its own cloud computer. It also used a separate cloud browser for a user-completed sign-in. These examples establish distinct places to work and distinct browser sessions for this account. They do not establish the private implementation or show that every user has the same access. A direct shell connection from outside into the Dot computer was not established.

## 3. ChatGPT desktop: Chat and Work

The current desktop app lists ChatGPT and Codex as separate views on **macOS and Windows**. In ChatGPT, Chat and Work may appear as separate choices, or as a single conversation that can take on a task where the combined experience has rolled out. Do not infer native Linux desktop support from Linux browser access or Codex CLI support.

[Desktop app migration and compatibility](https://help.openai.com/en/articles/20001276-moving-to-the-new-chatgpt-desktop-app) · [Work and Codex Help](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex) · [Release notes](https://help.openai.com/en/articles/6825453-chatgpt-release-notes)

### Chat: tools inside a conversation

- **Writing and reasoning:** ask questions, draft or translate text, compare ideas, and continue the same conversation. Canvas provides an editable surface for supported writing and coding tasks.
- **Search and research:** Search is for fresh web answers with sources. Deep research gathers and synthesizes multiple sources into a longer report, with connected sources available where permitted.
- **Images, files and analysis:** analyze an uploaded image or document, inspect a spreadsheet, run supported analysis, make charts, and generate or edit images where the feature is available. An upload is not access to a whole directory.
- **Voice and shared context:** supported clients offer voice. Other modalities, shortcuts, screenshot capture, screen sharing and app context are client-specific; the presence of voice does not establish all the others.
- **Projects and memory:** Projects group related chats, files and project instructions. Memory keeps selected context under account and workspace controls. Neither is a clone of the desktop file system.
- **Apps and plugins:** apps connect to permitted services for search, reference, supported writes or interactive results. Plugins can package an app, instructions or templates. An installed plugin and an authorized account connection are separate.

[ChatGPT capabilities](https://help.openai.com/en/articles/9260256-chatgpt-capabilities-overview) · [Projects](https://help.openai.com/en/articles/10169521) · [Memory](https://help.openai.com/en/articles/8590148-memory-in-chatgpt) · [Apps and plugins](https://help.openai.com/en/articles/11487775-connectors-in-chatgpt)

### Work: instructions that lead to a deliverable

- Give Work a task such as comparing files, preparing a spreadsheet, writing an editable deck, or making a report. Where supported it can use connected apps and the browser, and present results alongside the conversation. Sites are a separate way to make a shareable interactive result, not a remote desktop.
- A cloud task can keep working after the user leaves and can be continued on another supported device. A local task works with selected files or apps under the access rules for that computer. Reopen a local-only task on its host unless a supported remote feature explicitly provides access. “Runs locally” does not mean every message or item of context stays off the cloud.
- Scheduled tasks can run from a saved prompt or continue a particular conversation. Where enabled, a connected Gmail, Slack or GitHub event can trigger eligible ChatGPT tasks; the public guide assigns event-trigger creation and editing to supported web or mobile surfaces rather than the desktop app. A scheduled task that needs local files still needs the computer available.

[Work and Codex Help](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex) · [Scheduled tasks](https://learn.chatgpt.com/docs/automations?surface=app) · [Release notes](https://help.openai.com/en/articles/6825453-chatgpt-release-notes)

### Three browser paths, plus desktop app access

| Path | When to use it | Boundary |
|---|---|---|
| Cloud browser | The task should run away from the user's desk, or needs its own web session | Separate browser state; the user may need to sign in or take over |
| Built-in desktop browser | Review a site inside the app, open a development preview, or share a visible page with Work or Codex | Does not automatically inherit the normal Chrome profile; supported sites may provide their own tools |
| Chrome extension | Work needs a permitted tab or already signed-in site in the user's Chrome profile | Does not give the cloud browser the same profile or grant unrestricted desktop access |
| Local files or desktop apps | The task depends on permitted files, app windows, or actions on a connected computer | Availability and permissions vary; not all apps, operating systems or contexts support the same controls |

Computer History is a separate, optional capability described for eligible macOS users. It can provide permitted app and website activity as context. It is not a universal screen-control feature. There is no need to implement it to test task continuation.

[Cloud browser](https://help.openai.com/en/articles/20001280-using-cloud-browser-in-chatgpt) · [Built-in browser and Chrome extension](https://help.openai.com/en/articles/20001277-using-the-built-in-browser-in-the-chatgpt-desktop-app) · [Website tools](https://help.openai.com/en/articles/20001423-using-site-tools-in-the-chatgpt-desktop-app) · [Release notes](https://help.openai.com/en/articles/6825453-chatgpt-release-notes)

## 4. Codex: project work, review, and control

### What the desktop and mobile user can do

| Feature | What it buys the user |
|---|---|
| Projects and conversations | Keep separate jobs in separate conversations; choose a project and where it runs |
| Read, edit, and run checks | Ask Codex to explain a code path, implement a change, run tests or build commands, and explain what passed and what was not run |
| Branches and Git worktrees | Give parallel tasks separate working directories; review changes before combining them with ongoing work |
| Diffs, reviews, and pull requests | Inspect changed lines, add feedback, or prepare commits and a pull request when repository access permits; review and merge are distinct actions |
| Running-task control | Check progress, steer active work, queue a follow-up, interrupt a turn, or respond to a question or permission request |
| Plans, Goals, and side chats | Inspect an approach, give an ongoing objective where offered, or discuss a detail in a separate conversation; the controls are not synonyms |
| Browser and previews | Use supported browser tools for app previews or site work where available; shell access does not grant browser sign-in |
| Remote from the phone | Open supported desktop work, see progress, answer prompts, or steer work from ChatGPT mobile; the selected host still holds the local project and execution |
| Scheduled tasks | Run repeated work in a project or a separate worktree. Local runs require the desktop app and project host to be available |
| Skills, plugins, and instructions | Reuse workflow instructions, add supported tools, and apply project guidance such as AGENTS.md; these do not bypass permissions |

A worktree keeps edits separate; **it is not a security sandbox**. Assess file, network and external-service access independently. When a command needs approval, the client should show what will run and where rather than ask the user to approve an unexplained label.

[Remote engineering from the phone](https://developers.openai.com/blog/mastering-codex-remote-for-engineering) · [Worktrees](https://learn.chatgpt.com/docs/environments/git-worktrees) · [Scheduled tasks](https://learn.chatgpt.com/docs/automations?surface=app) · [Work and Codex Help](https://help.openai.com/en/articles/20001275-chatgpt-work-and-codex)

### Codex Cloud is not remote control of a workstation

A cloud task uses its own workspace. It can start from an available default environment or a published environment with the project's setup, dependencies and permissions. Where connected and supported, select a GitHub or GitLab repository. Network access and credentials are environment settings. A laptop can sleep while cloud work continues; uncommitted local files are not thereby copied into the task. Inspect changes and tests before applying or publishing the result.

[Codex Cloud and environments](https://learn.chatgpt.com/docs/cloud)

### What the public harness exposes

OpenAI documents the Codex CLI, SDK, and App Server as distinct integration routes. A CLI invocation fits a straightforward noninteractive job. The SDK fits programmatic agent workflows. The App Server gives a client a documented protocol for managing conversations, starting or resuming turns, streaming work and answering approvals. Its public examples distinguish **thread** (conversation), **turn** (one request and its execution), and **item** (a message, command, tool call or file change within a turn). It supports specific operations such as `thread/start`, `thread/resume`, and `turn/start`. A product protocol is more than the model's token stream.

This is a useful reference for designing Rill's own runtime. It is not evidence that Dot delegates every interaction to Codex, or that Rill should import Codex's private implementation.

[Codex App Server reference](https://learn.chatgpt.com/docs/app-server) · [Codex as a platform](https://developers.openai.com/blog/codex-as-a-platform)

## 5. What to use in Rill

These are design suggestions, not findings about OpenAI and not accepted implementation tickets. The [Rill acceptance test](../../phase.md) owns the first-release boundary.

| Borrow the idea | How to tell it works |
|---|---|
| Dot's single conversation and Activity | A question that blocks work is visible in the task; the assistant does not send routine progress as repeated messages |
| Work's separate cloud and local choices | Before starting, a person can tell where the task runs, which files it can reach, and what must stay online |
| Codex's structured execution and review | The phone and desktop display the same task and approval. On reconnection, they request newer events without duplicating finished work |
| A finished, inspectable result | The user opens the actual file from the task, sees its source task and can tell whether writing it needed approval |
| Explicit control and recovery | Cancel stops new steps; if the provider may already have accepted an external action, recovery asks for confirmation instead of issuing it again |

A useful early screen has three visible answers: **where the work is running, what is happening, and what needs the user's decision.** “Waiting for you to approve writing the checklist” is a better status than a new technical name for the waiting state. Leave background research, multi-agent work, remote desktop streaming, and broad connector coverage out of the first test. Comparison research is complete; Rill's first test has not been run.
