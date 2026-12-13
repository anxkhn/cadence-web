# Cadence

### Tap to identify music offline.

Cadence recognizes songs entirely inside your browser tab. Download the model and a regional song library once, and every song after that is identified on your device with no internet and no server.

**Try it live: [labs.anaskhan.me/cadence](https://labs.anaskhan.me/cadence/)**

[![Live Demo](https://img.shields.io/badge/Live%20Demo-labs.anaskhan.me%2Fcadence-111111?style=flat-square)](https://labs.anaskhan.me/cadence/)
[![PWA](https://img.shields.io/badge/PWA-Offline--First-0f766e?style=flat-square)](#browser-storage-and-offline-budget)
[![WebAssembly](https://img.shields.io/badge/WebAssembly-Rust%20%2B%20C-654ff0?style=flat-square)](./ARCHITECTURE.md)
[![WebGPU](https://img.shields.io/badge/WebGPU-CPU--Verified-005a9c?style=flat-square)](./ARCHITECTURE.md#webgpu-vs-cpu-wasm-verification)
[![Zero Dependencies](https://img.shields.io/badge/Dependencies-0-16a34a?style=flat-square)](./package.json)

[![Cadence: tap to identify music offline](./docs/screenshots/desktop.png)](https://labs.anaskhan.me/cadence/)

<table>
  <tr>
    <td align="center" width="50%"><img src="./docs/screenshots/mobile-ready.png" alt="Cadence ready to listen on a phone" width="280"><br><sub>Ready to listen</sub></td>
    <td align="center" width="50%"><img src="./docs/screenshots/mobile-result.png" alt="Cadence showing an identified song with YT Music and Spotify buttons" width="280"><br><sub>Song identified, open it in YT Music or Spotify</sub></td>
  </tr>
</table>

The fingerprinter runs in WebAssembly (with a CPU-verified WebGPU path), the song index lives in the Origin Private File System, and the whole thing installs as a PWA. Your audio never leaves the tab.

> [!NOTE]
> Everything runs inside your browser tab. No audio leaves the device, no recognition backend exists, and no native code executes. After the one-time regional library download, Cadence works completely offline.

## Using the app

1. Open the live demo and tap **Download library**. This fetches the model and your regional library, and it is also when the browser asks for microphone permission.
2. Tap to listen. A live leaderboard updates every second from 5 s to 12 s, and recording stops early once one song is clearly ahead.
3. No match? The result links straight to the **Library** view, where you can install or switch to another region and try again.

While listening, Cadence plays one of 9 Canvas animations. A new one is picked at random on each refresh, and you can lock your favorite in the **Library** view.

## Architecture overview

```mermaid
flowchart LR
  A["Microphone / Tab / Audio File<br/>16 kHz Mono PCM"] --> B["11,025 Hz Resampler<br/>resample.wasm (libresample)"]
  B --> C["Music Gate<br/>CPU WASM (5 s, FFT 512)"]
  C -- "Music detected" --> D["NNFP v3 Fingerprinter<br/>WebGPU (CPU-verified) or CPU WASM"]
  C -- "Silence / speech / noise" --> X["Skip search (NOT_MUSIC)"]
  D --> E["OPFS SSTable Matcher<br/>20 partitions, 2-pass rerank"]
  E --> F["Per-second Leaderboard<br/>& Result Card Morph"]
```

For the full sequence diagram, storage layout, matcher math, and animation pipeline, read [ARCHITECTURE.md](./ARCHITECTURE.md).

## Recognition policy

In the main Listen view, Cadence runs cumulative, music-gated probes starting at 5 seconds and continuing once per second up to 12 seconds.

| Parameter | Value | Behavior |
| --- | --- | --- |
| Probe schedule | `5 s, 6 s, 7 s, 8 s, 9 s, 10 s, 11 s, 12 s` | Cumulative from capture start, no zero padding |
| Music gate | Always on in Listen mode | Runs in CPU WASM (`nnfp.wasm`) on every probe before search |
| Early stop (confidence) | `confidence >= 85%` and `margin >= 5` | Stops recording early when the leader is clear of second place |
| Early stop (vote share) | `share >= 80%` with a runner-up and `score > 0` | Stops early when one track dominates the visible leaderboard |
| Score threshold | `15` (default) | Local acceptance threshold; confidence is `75%` at threshold and `94%` at `2x` |
| End-of-window fallback | Top-ranked candidate at 12 s | Returns the highest-scoring track as `Best match` if candidates exist |
| Leaderboard size | Up to 8 unique tracks | Deduplicated by track ID, ranked by score with softmax vote shares |

> [!TIP]
> If recognition finishes on the first 5-second probe, the result card displays an `Identified in 5 s` badge along with the matched timestamp window in the song.

## Browser storage and offline budget

Cadence keeps all runtime state local to the browser origin using strict size caps and atomic pointer updates.

| Layer | Storage mechanism | Key / directory | Budget and retention |
| --- | --- | --- | --- |
| App shell | Service Worker `CacheStorage` | `cadence-static-<sha256>` | All allowlisted static assets (~250 KB); old caches pruned on activate |
| Regional library | OPFS (or session memory fallback) | `vector-music-v3/` | Core + up to 27 regional shards (~280 MB for US + core; 64 MiB max per shard) |
| Active index | OPFS + `navigator.locks` | `active-corpus.json` (`vector-music-active-corpus`) | Atomic commit after every shard passes SHA-256 verification |
| Model weights | OPFS (or session memory fallback) | `vector-music-model-v3/` | User-supplied or self-hosted `libsense_nnfp_v3.so` + `v3_config_tah` |
| Matcher RAM cache | In-memory LRU (`ByteCache`) | Per-recognition session | 32 MiB decoded tree leaves, 8 MiB reference routes |
| UI hints & history | `localStorage` / `sessionStorage` | `cadence-ready-hint`, `cadence-history` | Skips onboarding flash on reload; keeps last 20 matches per session |

Cadence supports 17 regional catalogs (`AR`, `AU`, `BR`, `CA`, `CH`, `DE`, `ES`, `FR`, `GB`, `IE`, `IN`, `IT`, `JP`, `MX`, `NL`, `RU`, `US`), automatically picking a default from your timezone and browser locale. You can install, switch, or delete regions from the **Library** (`#debug`) view.

## Audio tester controls

Open the **Library** (`#debug`) tab to test local audio files, capture browser tab audio, and inspect matcher metrics.

| Control | Options | Purpose |
| --- | --- | --- |
| Audio file | `WAV`, `MP3`, `M4A`, and browser-decoded formats (up to 32 MB) | Exact 16 kHz mono 16-bit PCM WAV uses the verified frontend directly; other formats decode via Web Audio |
| Tab audio | `Test tab audio` (`getDisplayMedia`) | Captures audio from another browser tab after explicit user permission |
| Backend | `Auto` (default), `CPU WASM`, `WebGPU` | `Auto` and `WebGPU` verify the first frame against CPU WASM (`max err <= 4e-5`) and fall back automatically on failure |
| Music gate | `On` (default), `Off` | `On` requires at least 5 seconds and skips non-music; `Off` runs ungated search |
| Length | `5 s`, `8 s`, `12 s` (default) | Amount of audio read from the selected clip or stream |
| Threshold | Numeric input (default `15`) | Minimum match score required to report `MATCH` in the inspector |

## Local development

Requires Node.js 24 (see `.nvmrc`). There are zero npm runtime dependencies to install.

```sh
# Optional: match the pinned Node version
nvm use

# Run the full test suite (Node built-in test runner)
npm test

# Start the static loopback server on http://127.0.0.1:8793/
npm run serve
```

The loopback server (`tools/serve.mjs`) only serves allowlisted public files from `static-assets.mjs`, enforces a strict Content Security Policy (`wasm-unsafe-eval`, no `unsafe-eval`), accepts only `GET`/`HEAD` requests from `127.0.0.1` or `localhost`, and exposes no server-side recognition endpoint.

### Static build

To generate a deployable static bundle with a content-hashed Service Worker cache version:

```sh
node tools/build-static.mjs dist
```

This writes only the public static assets and a stamped `sw.js` into `dist/`. No model weights or user data are included unless you explicitly pass `--model-dir`.

### Rebuilding WebAssembly modules

Prebuilt `nnfp.wasm`, `distance.wasm`, and `resample.wasm` binaries are committed in the repository. To test or rebuild the Rust kernels or C resampler from source:

```sh
# Run host unit tests for the Rust kernels (uses Blaze when installed, otherwise cargo)
npm run test:kernels

# Rebuild distance.wasm from kernels/ (requires Rust + wasm32-unknown-unknown target)
npm run build:wasm

# Rebuild resample.wasm from vendored BSD libresample (requires clang + rust-lld)
npm run build:resampler
```

Because `kernels/` has zero external crate dependencies, [Blaze](https://ix.dev/blaze/) (`blaze check kernels`, `blaze test kernels`) reuses cached test passes and reruns affected checks quickly after edits (verified with Blaze `0.20261202.1` on Apple Silicon macOS; set `NO_BLAZE=1` to force `cargo`). Blaze does not target `wasm32`, so production `wasm32-unknown-unknown` builds still use `cargo` via `npm run build:wasm`.

> [!IMPORTANT]
> Model parameter files (`libsense_nnfp_v3.so` and `v3_config_tah`) are **not** included in this repository. Cadence never executes native `.so` code; it only reads pinned weight tensors and configuration tables as data.

<details>
<summary>Model hosting and self-hosting notes</summary>

When Cadence starts, `datasets.mjs` checks OPFS (`vector-music-model-v3`) first and then checks same-origin `./model/libsense_nnfp_v3.so` and `./model/v3_config_tah`.

You have two ways to supply the model files locally or on your own host:

1. **In-browser file picker (default)**: If `./model/` is not hosted, Cadence shows a one-time file picker. Select `libsense_nnfp_v3.so` and `v3_config_tah` together. The browser verifies their pinned SHA-256 digests and ELF data regions, then stores them in OPFS.
2. **Self-hosted `/model/` directory**: Supply a local directory containing both files via `--model-dir` or the `CADENCE_MODEL_DIR` environment variable:

```sh
# Local dev server with /model/ enabled
node tools/serve.mjs 8793 --model-dir /path/to/your/model-files

# Static build including /model/ and Cloudflare-style _headers
node tools/build-static.mjs dist --model-dir /path/to/your/model-files
```

Do not commit proprietary model files to a public repository. Keep them in a local `model/` folder (already listed in `.gitignore`) or serve them from your own private deployment pipeline.

</details>

## Related

- Live PWA: [https://labs.anaskhan.me/cadence/](https://labs.anaskhan.me/cadence/)
- Technical deep dive: [ARCHITECTURE.md](./ARCHITECTURE.md)
- Native/core engine: [anxkhn/cadence-core](https://github.com/anxkhn/cadence-core)
