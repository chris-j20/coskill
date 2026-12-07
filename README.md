# Coskill

<img src="public/coskill.svg" width="64" height="64" alt="">

Coskill is Cosuite’s read-only local library for agent skills. It finds `SKILL.md` files, searches their names, descriptions and contents, and opens them in a Markdown reader with an outline and the original file path.

## Screenshots

All screenshots use fictional data.

| Desktop skill reader | Mobile library | Mobile skill reader |
| --- | --- | --- |
| <a href="docs/screenshots/coskill-example-skill.png"><img src="docs/screenshots/coskill-example-skill.png" width="540" alt="Coskill desktop library and pilot-readiness skill with a table and outline"></a> | <a href="docs/screenshots/coskill-mobile-library.png"><img src="docs/screenshots/coskill-mobile-library.png" width="170" alt="Coskill mobile library with All personal skills selected and a starred skill"></a> | <a href="docs/screenshots/coskill-mobile-skill.png"><img src="docs/screenshots/coskill-mobile-skill.png" width="170" alt="Coskill mobile preview of the pilot-readiness skill"></a> |

## Run locally

Requires Node.js 20 or later.

```sh
npm ci
npm start
```

Open [Coskill](http://127.0.0.1:4175). The server listens on the loopback address. Press Ctrl+C in the terminal to stop it.

## Choose where to look

By default Coskill scans:

- `~/.codex/skills` and `~/.codex/plugins/cache`, honoring `CODEX_HOME` if set
- `~/.agents/skills` and `~/.claude/skills`
- `skills`, `.agents/skills`, `.codex/skills` and `.claude/skills` in the current project

For plugins, Coskill indexes the newest version with a skills directory in each cached collection. Symlinks to the same file and identical mirrors of the same plugin release share an entry that lists their locations. Distinct files with the same skill name stay visible.

Pass any number of `--workspace` flags to include more projects, or `--root` flags to scan specific directories. For example:

```sh
npm start -- --workspace ~/projects/example --root ~/shared-skills
```

Use `--no-defaults` to scan only the paths you pass explicitly. Change the port with `--port` or the `PORT` environment variable.

In the browser, press `/` to search, use the source filter to narrow the list, and click **Rescan** after adding or editing skill files. The reader can open relative Markdown links and raster images inside indexed skill directories. Other supporting files are available from their source folder, whose path you can copy in the reader.

Coskill reads skill content and paths from your filesystem. Keep the server on loopback for local use.

Run the library checks with `npm test`.

## Cosuite

<img src="docs/cosuite.svg" width="48" height="48" alt="Cosuite icon">

Cosuite is a collection of local tools for working with AI agents.

- <a href="https://github.com/chris-j20/coside"><img src="https://raw.githubusercontent.com/chris-j20/coside/main/src/favicon.svg" width="24" height="24" alt="">&nbsp;Coside</a> — Find and resume AI chats, read transcripts side by side, and see activity in a calendar.
- <a href="https://github.com/chris-j20/coop"><img src="https://raw.githubusercontent.com/chris-j20/coop/main/public/coop.svg" width="24" height="24" alt="">&nbsp;Coop</a> — Review messages and commitments, draft replies, and approve agent handoffs from a local inbox.
- <a href="https://github.com/chris-j20/cospeak"><img src="https://raw.githubusercontent.com/chris-j20/cospeak/main/static/cospeak-32.png" width="24" height="24" alt="">&nbsp;Cospeak</a> — Record live dictation, transcribe audio, and generate speech with custom voices on your Mac.
- <a href="https://github.com/chris-j20/codash"><img src="https://raw.githubusercontent.com/chris-j20/codash/main/web/mark.svg" width="24" height="24" alt="">&nbsp;Codash</a> — Monitor local services, open their Tailnet or local links, and start or stop configured macOS services.
