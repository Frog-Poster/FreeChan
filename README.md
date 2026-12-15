# FreeChan

FreeChan is an experimental, decentralized, imageboard-style discussion application built on [Freenet](https://freenet.org/). It explores how threaded discussions, cryptographically signed posts and multimedia attachments can be implemented using Freenet contracts and delegates instead of a conventional centralized application server.

**Status:** Early development / experimental prototype. Not production-ready.

## Features

- Threaded text discussions, quick replies, post references and backlinks.
- Ed25519-signed posts with BLAKE3-derived post identifiers.
- Thread-specific pseudonymous signing identities derived by a Freenet identity delegate.
- Board-state validation and deterministic merging of valid posts.
- Multimedia selection and local previews for JPEG, PNG, GIF, PDF, WebM, MP4 and MP3 files.
- Experimental immutable attachment storage with BLAKE3 integrity verification and a 10 MiB size limit per file.
- Local Freenet development node and attachment storage/persistence test scripts.

Attachment publication and retrieval are experimental. Normal post submission currently supports text only; attachment uploads are exercised through a separate test control.

## Architecture

| Component | Purpose |
| --- | --- |
| `board/` | Rust contract for post validation, signed discussion state and state synchronization. Includes a posting CLI. |
| `identity/` | Rust delegate for identity initialization, secret storage and thread-specific post signing. |
| `attachments/` | Rust contract for immutable, hash-validated binary attachments. |
| `container/` | Rust web application container contract. |
| `src/` | TypeScript browser frontend, Freenet WebSocket API integration, identity requests and attachment handling. |
| `src/assets/` | Bundled attachment contract WebAssembly asset. |
| `Start_Test_Node.sh` | Starts a local Freenet development node. |

The board contract verifies post signatures and content identifiers before accepting state. The identity delegate derives signing keys from a locally stored master secret, using a thread-specific context. Attachments are stored separately from discussion state and validated against a 32-byte BLAKE3 digest.

These mechanisms provide specific authenticity and integrity checks; they do not establish network anonymity, confidentiality or comprehensive application security.

## Development setup

### Prerequisites

- Linux (the current development scripts assume Bash and Linux utilities).
- Git.
- Rust and Cargo, with WebAssembly build tooling compatible with the Freenet SDK.
- Node.js and npm compatible with the project's locked dependencies.
- Freenet node and `fdev` development CLI installed and available.

### Clone and build the frontend

```bash
git clone https://github.com/Frog-Poster/FreeChan.git ~/FreeChan
cd ~/FreeChan
npm ci
npm run build
```

Webpack generates `dist/bundle.js`. This is a frontend bundle build, not a complete deployment.

### Start the local test node

```bash
cd ~/FreeChan
./Start_Test_Node.sh
```

The script expects the Freenet executable at `~/.local/bin/freenet` and uses local configuration, data and log directories under `~/FreeChan/test-node/`.

| Service | Address |
| --- | --- |
| WebSocket API | `127.0.0.1:7510` |
| Local network | `127.0.0.1:31338` |

### Deployment caveats

A fresh clone is not yet a turnkey application. The current frontend expects HTML elements supplied by the development web application, but the generated `dist/` directory and its HTML assets are not included in this repository. Contract and delegate identifiers in the source also refer to the development deployment and must be configured for a new deployment.

The Rust contracts and delegate must be built and published with compatible Freenet tooling, and the web application must be authorized by the identity delegate. Complete reproducible deployment instructions and missing frontend assets remain to be documented or restored.

## Testing

The attachment test scripts are located in `attachments/`:

- `test-storage.sh`: exercises publication, retrieval and byte-for-byte integrity checks for 1, 4, 8 and 10 MiB files.
- `test-persistence.sh`: checks retrieval and integrity of previously published attachments after a node restart, from 256 KiB through 10 MiB.

These scripts require a running local node, a compiled attachment contract and locally prepared test files with matching BLAKE3 parameter files. Test fixtures and results are intentionally excluded from Git. The persistence script does not restart the node itself.

The npm test command is currently a placeholder. Automated test coverage and independent reproducibility remain development goals.

## Roadmap

- [x] Initial Rust contracts and TypeScript frontend
- [x] Signed text posts and thread-specific identities
- [x] Attachment previews and integrity-validation contract
- [x] Experimental attachment storage test tooling
- [ ] Integrate attachment publication and retrieval into normal posts
- [ ] Restore and version the complete frontend HTML/CSS assets
- [ ] Document reproducible contract builds and deployment
- [ ] Improve identity recognition, configuration and error handling
- [ ] Evaluate multi-node synchronization, persistence and scalability
- [ ] Develop moderation, abuse resistance and resource controls
- [ ] Expand automated testing and conduct security and privacy reviews
- [ ] Establish versioned releases and licensing documentation

## Security and privacy

FreeChan is experimental software. Do not rely on it for anonymity, sensitive communications or permanent data availability. Signed posts may be linkable within a thread, and network metadata or content may reveal information about participants. Immutable attachments may be difficult or impossible to remove once distributed.

Private keys, local identity files, node data, backups, logs, test fixtures and generated build directories are excluded from the repository. Never commit private keys or credentials. A comprehensive security audit has not been completed.

## Contributing

Bug reports, reproducible test results, documentation improvements and pull requests are welcome. Use [GitHub Issues](https://github.com/Frog-Poster/FreeChan/issues) to report problems or propose improvements. Avoid including private keys, credentials or sensitive personal information in reports.

## License

A repository-wide license has not yet been established. The frontend package metadata currently declares ISC; this should not be interpreted as a confirmed license for all repository contents. Vendored dependencies retain their respective upstream licensing terms. Licensing and attribution need to be reviewed before redistribution.

## Project

Maintained by [Frog-Poster](https://github.com/Frog-Poster).

Built on Freenet, Rust, WebAssembly and TypeScript.
