# Changelog

All notable changes to **dsh-knowledge-base-local** are documented here.
This project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

[简体中文](CHANGELOG.zh.md) | English

## [1.2.24](https://github.com/xrundaLab/dsh-knowledge-base-local/releases/tag/1.2.24) - 2026-12-08

### Fixed
- The PDF extractor now walks nested `/XObject /Form` content streams and recovers truncated `FlateDecode` streams with `Z_SYNC_FLUSH`; NCCN Chinese PDFs that previously yielded only a cover or watermark now extract ~100% of the body.
- Local TF-IDF vectorization skips non-finite weights, and `df` lookup no longer falls back to the prototype chain; documents containing terms such as `constructor` no longer produce NaN vectors that poison search.
- `extractPdf` exposes per-page `pageEntries` for page-level cleaning pipelines.

### Added
- `tools/`: corpus cleaning, macOS Vision OCR (`tools/ocr-vision.swift`), table line detection and img2table hybrid extraction, manifest import, and table compendium builder.
- `docs/guideline-cleaning-plan.zh.md`: a cleaning plan for the hospital guideline corpus (extract, clean, OCR, tables, acceptance).

## [1.2.23](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.23) - 2026-12-06

### Added
- **Shared settings for Web gateways.** `loadSettings` now reads a deployment-wide file before the per-user one: `DSH_KB_CONFIG` if set, `%ProgramData%/dsh/knowledge-base/settings.json` on Windows, or `/etc/dsh/knowledge-base/settings.json` on POSIX. The per-user `<DSH_HOME>/knowledge-base/settings.json` still overrides it, and conversation scopes stay per-user. This lets one DSH Web gateway serve the same knowledge root to every user without seeding a settings file per user.

## [1.2.22](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.22) - 2026-12-06

### Changed
- Removed the `↑ vX.Y.Z` update pill from the composer toolbar. Update entries remain in **Settings → Overview** and on the **Plugins detail page** (badge/head action/section); the composer now only hosts the knowledge-scope chip.

## [1.2.21](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.21) - 2026-12-06

### Removed
- Removed `tools/simulate-pdf-failure.mjs`. It was a local diagnostic aid, not a runtime feature. The PDF extractor root-cause work (NCCN object-stream/indirect `/Length`) is deferred pending a real sample; failure handling, `tools/pdf-debug.mjs` and the regression tests remain.

## [1.2.20](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.20) - 2026-12-06

### Fixed
- A PDF whose content streams failed and whose result is cover-only is now **refused at import**: `store.add` throws, `kb_import` reports `failed: 1` / `imported: 0`, and no document is created. Previously it was stored as an attachment placeholder, which still counted as an imported document.

### Added
- `tools/simulate-pdf-failure.mjs`: generates local synthetic PDFs for `/Contents` arrays, one corrupt stream, ref-to-array, indirect `/Length`, and the cover-only failure case; prints the `pdf-debug` and `kb.mjs import` commands to run.

## [1.2.19](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.19) - 2026-12-06

### Fixed
- PDF content-stream handling: `/Contents` arrays are joined with a newline so adjacent streams cannot merge tokens; each stream's decode failure is counted and warned with its page/object context; a cover-only result with failed streams is returned as an extraction failure, so `store.add` marks `extract.failed` instead of indexing the cover as body text.

### Added
- `tools/pdf-debug.mjs`: per-page `/Contents` type, stream object/filter/length/start, first bytes, decode status and text length, with `--json`/`--max-pages`. It does not print document text unless `--text` is passed.

## [1.2.18](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.18) - 2026-12-05

### Changed
- Rename is now in-place: a pencil button beside the collection name turns the name itself into an underlined input (auto-focused, text selected). Enter or ✓ saves, Esc or ✕ cancels. The separate "new name" form is gone.

## [1.2.17](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.17) - 2026-12-05

### Added
- **Rename a collection** from the same "Manage collections" dialog. `store.renameCollection` (also exposed as `kb_manage { action: "rename_collection", collection, renameTo }` and `POST /kb-api/collection { rename: true, from, to }`) updates the manifest, every document's metadata and frontmatter, RBAC grants, and saved conversation scopes. Document ids do not change; the default collection cannot be renamed.

## [1.2.16](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.16) - 2026-12-05

### Added
- **Manage collections** in the Docs tab: list every collection with its document count, delete an empty collection, or pick a move target and then delete a non-empty one. The default collection is protected. Deleting a collection never deletes documents; moved documents keep their ids and the runbook documents the flow.

## [1.2.15](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.15) - 2026-12-05

### Documented
- `docs/hospital-kb-update-manual.zh.md`: hospital operations runbook — roles, yearly guideline update, import/evaluation commands, distribution options, rollback, plugin updates, acceptance checks, and the constraints a future Agent must follow. The `docs/` directory now ships with the package so installed Agents can read it.

## [1.2.14](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.14) - 2026-12-05

### Added
- `tools/import-guidelines.mjs`: imports a folder of guideline PDFs into the configured knowledge base with each file's title and tags derived from its name (`2026版CSCO结直肠癌诊疗指南.pdf` → title + `指南, CSCO, 2026, 结直肠癌`). Supports `--dry-run`, `--home`, `--root`, `--no-copy`, and a JSON report; warns when existing documents are deduped instead of rewritten.
- `tools/guideline-name.mjs`: the shared file-name parser used by the importer and the retrieval evaluation.

## [1.2.13](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.13) - 2026-12-05

### Fixed
- A document whose extracted title is a publisher or template placeholder (for example every CSCO guide's `中国临床肿瘤学会（CSCO）`) now falls back to the file name. Citations and search results can identify the guideline again.

### Added
- Guideline collection guidance: one disease per collection, or a disease tag per document; `kb_search` can then filter with `tags`.
- `tools/eval-guidelines.mjs` and a 24-question set for document-level retrieval evaluation. On the 17-document CSCO 2026 corpus: global hit@5 37.5%, disease-tagged hit@1/hit@5 100%.

### Notes
- Documents already ingested keep their old titles; delete and re-import the collection (or import into a new collection) to pick up the fallback.
- Guideline tables are still flattened by the text layer; recommendation text and `[1A类]` evidence classes survive, the `Ⅰ/Ⅱ/Ⅲ级推荐` column does not. Curate key tables as Markdown when the level must be shown.

## [1.2.12](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.12) - 2026-12-05

### Notes
- Maintenance release to exercise the in-plugin update path end to end (badge, head action, and detail-page section on a pending update). No functional changes.

## [1.2.11](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.11) - 2026-12-05

### Added
- The update entry now lives on the **Plugins detail page**, where the version is shown: a `Update vX.Y.Z` badge beside the title, a primary action before the page's switch/uninstall, and a "Plugin update" section after the source info with current/latest versions. All three share one status cache and open the same confirm → download → swap flow.

## [1.2.10](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.10) - 2026-12-05

### Changed
- The composer's update check refreshes every 15 minutes, so a release published while DSH stays open surfaces as the `↑ vX.Y.Z` pill without a restart. The Settings → Overview row still has an immediate **Check for updates** button.
- Panel build marker bumped so an applied update is visible before the next page load.

## [1.2.9](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.9) - 2026-12-05

### Added
- **In-plugin updates.** The Host checks the release manifest shortly after startup and then every `update.checkIntervalHours` (default 6), and publishes the verdict at `GET /kb-api/update`. A newer release shows as a compact `↑ vX.Y.Z` pill beside the composer scope chip and as a row in Settings → Overview. `POST /kb-api/update` downloads the release ZIP, verifies the package name and version, filters it through `files`, and atomically swaps the installed package while keeping a backup. **No uninstall/reinstall is involved; restart DSH to load the new Host code.**
- The update source is configurable for intranet mirrors via `settings.update.manifestUrl` / `tarballUrl` or `DSH_KB_UPDATE_MANIFEST` / `DSH_KB_UPDATE_TARBALL`. Defaults point at this repository.

### Notes
- The updater cannot update a version that does not contain it yet: the first installation of 1.2.9 still needs the usual Git install; 1.2.9 and later can update themselves.

## [1.2.8](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.8) - 2026-12-05

### Added
- **Per-conversation knowledge scope.** A compact picker in the DSH composer toolbar (`conversation.input.left`, between the permission control and the model selector) lets you select one or more collections for the current conversation. The selection is stored per SessionId (`<DSH_HOME>/knowledge-base/sessions.json`) and exposed through `GET/POST /kb-api/selection`.
- `kb_search` and `kb_list` now default to the session's collections when the model names none, refuse an explicit collection outside that scope, and the system-prompt section declares the active scope for the turn.

### Changed
- **Text-only ingestion.** This build refuses image files and PDFs without a text layer (scans, image-only exports) with an actionable message instead of indexing an attachment placeholder. OCR remains out of scope. The Import panel states the supported formats and the file picker filters them.

## [1.2.7](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.7) - 2026-12-05

### Fixed
- Installing from Git (`pnpm add github:xrundaLab/dsh-knowledge-base-local`, or the DSH plugin manager) no longer fails to activate with `Cannot find module '.../lib/index.js'`. The package now ships its sources directly: `exports`, `bin` and `files` point at the committed files instead of a `lib/` build output that is `.gitignore`d and therefore absent from Git installs.

### Removed
- The `lib/` build step (`scripts/build.js`, `prepare`, `prepublishOnly`). It is no longer needed, and installing no longer depends on an allowed build script.

## [1.2.6](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.6) - 2026-10-26

### Fixed
- Panel drop zone now takes over file drags in the capture phase (native listeners on the element, `dropEffect = 'copy'`, propagation stopped), so the shell's document-level handler can no longer rewrite the drop effect or claim the dropped files.

### Documented
- The desktop app rejects external file drops for the whole window: the cursor stays "no drop" and no `drop` event reaches the page, so drag-and-drop upload cannot work there even with the capture-phase takeover. Recorded under Known limitations with three alternatives — the **Browse…** picker, `<root>/inbox/`, and `node kb.mjs import <folder>`.

### Changed
- Panel footer reads `dsh-knowledge-base-local · v1.2.6 · 2026-10-26`.

## [1.2.5](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.5) - 2026-10-18

### Fixed
- Fixed some visual cues in the settings interface.
  
## [1.2.4](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.4) - 2026-10-18

### Changed
- Added Node.js build script (`scripts/build.js`) that copies all distribution files to `lib/`.
- Updated `exports`, `bin`, and `files` fields in package.json to reference `lib/` output.
- Added `.gitignore` rule for `lib/` directory (generated artifact).

## [1.2.3](https://github.com/CodfishYao/dsh-knowledge-base-local/releases/tag/1.2.3) - 2026-10-18

### Fixed
- PDF parser extracts content from ObjStm-compressed objects in PDF 1.5+ files correctly (index offset and whitespace handling).
- Embedding API calls retry with exponential backoff on HTTP 429/5xx responses (up to 3 attempts with `Retry-After` header support).

### Changed
- Default `embedding.batchSize` reduced from 32 to 10 for DashScope API compatibility (gateway limit is 20).

## [1.2.2] - 2026-10-18

### Fixed
- DashScope native embedding API uses correct request format (`input.texts` instead of `input.contents`) and endpoint path (`/api/v1/services/embeddings/text-embedding/text-embedding`).
- Embedding format detection improved: endpoints under `/api/v1` or models containing `text-embedding` are treated as DashScope; OpenAI-compatible endpoints retain `{"input": [...]}` format.
- `bin` field rewritten to npm-accepted format (`kb.mjs`) to prevent auto-removal during publishing.

## [1.2.1] - 2026-10-18

### Fixed
- Initial DashScope embedding support (request/response shape). Superseded by 1.2.2 with corrected field names and endpoint paths.

## [1.2.0] - 2026-10-17

### Added
- Bulk delete (`bulkRemove`), empty-trash (`emptyTrash`), and full wipe (`wipe`) operations with permission controls: bulk operations require delete permission plus collection scope and ownership; wipe requires security (owner) role and typed `WIPE` confirmation. All operations refused when library is locked.
- Danger zone section in panel Documents tab, corresponding `kb_manage` actions, `/kb-api` routes, and `kb.mjs` commands.
- `dsh-kb` CLI binary and `prepublishOnly` test gate.
- Bilingual documentation (`README.md` / `README.zh.md`), `SECURITY.md` / `SECURITY.zh.md`, `CONTRIBUTING.md` / `CONTRIBUTING.zh.md`, this changelog, `LICENSE`, `.gitignore`.

### Changed
- Package renamed to `dsh-knowledge-base-local` (formerly private `@local/dsh-knowledge-base`); plugin id, loader id, and i18n namespace synchronized.
- Panel UI rewritten as a flat, theme-token-driven settings form (segmented control, hairline field rows, elevation-based surfaces) following shell palette; no literal colors.
- Locale tracking follows shell's active locale (`LocaleSnapshot.active`) instead of browser language; panel re-renders on locale change.
- Documentation and examples no longer reference private absolute paths; settings path documented portably as `~/.dsh/...`.

## [1.1.0] - 2026-10-17

### Added
- PDF / Office body extraction (`.pdf`, `.docx`, `.xlsx`, `.pptx`) with zero dependencies; original attachments retained and extraction status recorded.
- MCP server for external clients over stdio and Streamable HTTP; tools mirror agent-side implementation exactly with token-driven RBAC.
- At-rest encryption (AES-256-GCM per document; scrypt-wrapped data key) and role-based multi-user access (`owner/admin/editor/reader`) with per-collection grants and API tokens. Both features disabled by default.
- Browser upload and folder-import routes for the panel.

## [1.0.0]

### Added
- Markdown-first local store, six agent tools, standalone CLI, Web settings panel, hybrid BM25 + vector retrieval, three vector modes, collections, tags, trash, versions, inbox watcher, and URL import.
