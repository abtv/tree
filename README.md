# Tree

Tree is a keyboard-first outliner whose primary application is built with Electron for macOS. Write notes, break ideas into branches, and focus on a branch while keeping the surrounding structure within reach.

## Availability

**macOS desktop:** Tree is built for Apple Silicon Macs. The signed application is tested on macOS 15 in CI; compatibility with earlier macOS versions has not been verified. Published installers appear on [GitHub Releases](https://github.com/abtv/tree/releases). Draft releases are visible only to repository maintainers.

To install a published release, download its `Tree-<version>-arm64.dmg`, open it, and drag **Tree** to **Applications**. Then open Tree from Applications. See [macOS releases](docs/releasing.md) for signing, verification, and publication details.

**Browser:** Open <https://tree-editor.github.io>. It keeps notes in the current browser profile, separately from the desktop application, without automatic synchronization or desktop recovery generations. Export and import transfer notes between versions. See [Browser version](src/web/README.md) for compatibility, backup, offline access and storage limitations.

## Tour

[Watch the demo video](https://abtv.github.io/tree/tree-demo.webm)

<img src="https://abtv.github.io/tree/tree-overview.png" width="860" alt="Tree in the light appearance, showing reading club, work, learning, and ideas branches, with some branches expanded and others folded.">

Keep projects, notes, and ideas in one outline. Expand the branches you are working on and keep other details folded away.

<img src="https://abtv.github.io/tree/tree-focus-dark.png" width="860" alt="Tree in the dark appearance, focused on the first meetup branch with its location path and Vim Normal mode indicator visible.">

The same outline, focused on “Plan the first meetup”: the node text and expanded branches are unchanged. The location path shows where it sits in the larger project. Here, the dark appearance and Vim Normal mode are enabled.

<img src="https://abtv.github.io/tree/agenda-light.png" width="860" alt="Agenda in the light appearance, showing editable notes under the days of a week.">

Agenda keeps its own notes by day, separate from the Tree outline. Select a day and press `Enter` to add a note. Edit notes in the week or open a day with `Cmd+.` to focus on it. Use Up or Down at the edges of the week to reach the previous or next week. Dates typed into Tree do not add notes to Agenda. Global Search finds notes in both views. On desktop, it reuses a matching workspace tab or opens a new one. In the browser, it opens results in the same browser tab.

<img src="https://abtv.github.io/tree/tree-search.png" width="860" alt="Tree search in the dark appearance, with two matches for book highlighted in the meetup branch.">

Press `Cmd+F` to find text in the current view. In standard editing, `Enter` and `Shift+Enter` move between matches while Find has focus. The arrow buttons do the same. `Escape` closes Find at the last match. In either editing mode, `Cmd+G` and `Cmd+Shift+G` repeat the search. `Cmd+;` searches for nodes and keywords throughout the document. Vim Normal also supports `/`, `n` and `N` for local search.

<img src="https://abtv.github.io/tree/tree-commands.png" width="860" alt="Tree command panel in the dark appearance, showing application commands and their keyboard shortcuts.">

The command panel keeps application commands and their shortcuts within reach. Press `Cmd+Shift+P` in either editing mode, or `:` in Vim Normal mode, then type to filter the list.

## Features

* **Nested outlines.** Edit text inline, expand branches, or enter a node to focus on its children.
* **Flexible editing.** Use standard text editing or enable Vim-inspired editing with Normal, Insert, Visual, and Replace modes.
* **Easy organization.** Use `Tab` and `Shift+Tab` to move a node and its subtree one level in or out. Drag nodes to reorder them or move them to another parent. Undo or redo edits.
* **Keywords.** Mark a word or phrase once with `toggle-keyword` (`<Leader>tk` in Vim); every occurrence turns bold. `Cmd`+click on a keyword or select it in Global Search to open it as a parent of every node that mentions it.
* **Image attachments.** Paste images into nodes and open them in a larger preview.
* **Local storage.** Documents and images stay on your machine, with automatic saving. The desktop application can automatically recover from retained document versions.
* **Notes export and import.** Export notes and their images to a ZIP archive, or import an archive from either the desktop or browser version. Import replaces the current notes after confirmation.
* **Appearances.** Choose Light, Dark, Gray, or White, or follow the system appearance.

Tree has no cloud document service and sends no telemetry. The desktop updater and the hosted browser version download application updates without sending your notes. Opening external links, searching with Google, using macOS Look Up, and asking Claude about a node (experimental and off by default) can contact external services at your request; see the [Security Policy](docs/SECURITY.md#network-egress-and-content-disclosure).

Detailed behavior and editing commands are described in [Product Requirements](docs/PRODUCT.md).

## Running from Source

On macOS, install the toolchain listed in the [Development Guide](docs/DEVELOPMENT.md#2-prerequisites), clone this repository, and run these commands from its directory:

```bash
npm install
npm run dev
```

To build and run the production output locally:

```bash
npm run build
npm run start
```

The build produces unpackaged output, not an installable `.app` or `.dmg`. See the [Development Guide](docs/DEVELOPMENT.md) for setup details, checks, and troubleshooting.

The local browser version runs with `npm run dev:web` at <http://127.0.0.1:5174/>.
Its source, checks and current limitations are in [Browser version](src/web/README.md).

## Documentation

* [Product Requirements](docs/PRODUCT.md) — user-visible product behavior and requirements.
* [Glossary](docs/GLOSSARY.md) — the canonical project terms, their rejected synonyms and their code identifiers.
* [Open Questions](docs/OPEN_QUESTIONS.md) — non-normative product and technical questions that are still open, with their evidence and decisions.
* [Architecture](docs/ARCHITECTURE.md) — technology stack, technical architecture, boundaries, and design principles.
* [Development Guide](docs/DEVELOPMENT.md) — development environment, commands, testing, validation, and repository conventions.
* [Development Reference](docs/DEVELOPMENT_REFERENCE.md) — CI, container tests, README media, and other development reference material.
* [macOS Releases](docs/releasing.md) — signing, installer verification, and publication.
* [Agent Roles](docs/AGENT_ROLES.md) — the formal definition of each agent role, shared by every coding-agent tool's config.
* [Security Policy](docs/SECURITY.md) — the security model and the tests that verify it.
* [Agent Instructions](AGENTS.md) — instructions for AI coding agents working on the repository.
* [Active Plans](plans/README.md) — multi-session initiatives and review follow-up batches, with their next tasks.
* [License](LICENSE) — MIT License.

## Development

Implementation code lives under `src/`. See [Architecture](docs/ARCHITECTURE.md) for its structure and [Architecture Decisions](docs/decisions/README.md) for recorded technical choices. [Working with the Coding Agent](docs/WORKING_WITH_AGENT.md) explains the development workflow and the `menu` request; [Agent Instructions](AGENTS.md) define repository rules.

## License

Tree is licensed under the [MIT License](LICENSE).
