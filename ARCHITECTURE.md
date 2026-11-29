# Architecture

This document describes the runtime pipeline, browser storage layout, compute verification, SSTable matcher, and UI motion system in `cadence-web`.

## Progressive gated recognition loop

When the user taps the microphone button in Listen mode, `cadence.mjs` requests microphone access synchronously inside the click handler (preserving user activation) and streams 16 kHz mono PCM chunks from `capture-worklet.js`.

`cadence-state.mjs` schedules cumulative probes at 5 s, 6 s, 7 s, 8 s, 9 s, 10 s, 11 s, and 12 s. If inference lags behind live audio, `capture.mjs` skips intermediate probes and runs only the newest complete prefix.

```mermaid
sequenceDiagram
  autonumber
  actor User
  participant UI as cadence.mjs / UI
  participant Cap as capture.mjs + Worklet
  participant Front as audio-front.mjs + resample.wasm
  participant Gate as detector-runtime.mjs (CPU WASM)
  participant NNFP as model-backend.mjs (WebGPU / CPU)
  participant Match as matcher.mjs + OPFS SSTables

  User->>UI: Tap mic
  UI->>Cap: captureAudio("microphone", 12 s, prefixes 5..12 s)
  Cap-->>UI: onProgress (RMS level, elapsed clock)

  loop Each complete prefix (5 s to 12 s)
    Cap->>Front: Int16 PCM slice (seconds * 16,000 samples)
    Front->>Front: Resample 16 kHz -> 11,025 Hz float32
    Front->>Gate: 214x257 FFT-512 magnitude frames (5 s windows)
    alt Music gate rejects
      Gate-->>UI: NOT_MUSIC (preserve previous leaderboard)
    else Music gate passes
      Front->>NNFP: 2 s windows, 1 s hop (42x512 = 21,504 floats)
      NNFP->>NNFP: First frame checked against CPU (max err <= 4e-5)
      NNFP-->>Match: 96-D float32 query embeddings
      Match->>Match: Stage 1: 20 partitions, top 1,001 hits/frame
      Match->>Match: Stage 2: rerank top 40 tracks, fetch missing codes
      Match-->>UI: Top 16 candidates + scores + offsets
      UI->>UI: Update FLIP leaderboard (top 8, softmax shares)
      alt Early stop (conf >= 85% & margin >= 5, or share >= 80%)
        UI->>Cap: Return true (stop tracks, close AudioContext)
        UI->>UI: Sweep arc to 100%, morph leader row into result card
      end
    end
  end

  alt Reached 12 s without early stop
    Cap-->>UI: Capture complete (tracks released)
    UI->>UI: Show top-ranked candidate as Best match, or No match
  end
```

> [!NOTE]
> `recognizePcm` zeros intermediate PCM clips, resampled buffers, spectrogram inputs, and query embeddings in its `finally` block so raw audio does not linger in heap memory after a probe finishes.

## Audio frontend

The frontend (`audio-front.mjs` and `resample.wasm`) converts arbitrary input into the exact tensor shapes expected by the detector and fingerprinter:

1. **Input normalization**:
   - Microphone and tab capture run through `capture-worklet.js` and `capture.mjs`, downsampling to 16 kHz mono `Int16Array` with hard clipping on finite samples and rejection of non-finite values.
   - Local 16 kHz mono 16-bit PCM WAV files bypass `AudioContext.decodeAudioData` via `pcmWav()`. Other formats (`MP3`, `M4A`, stereo WAV) decode via Web Audio (`audio-source.mjs`), cloning the buffer first so `decodeAudioData` detachment does not corrupt the source.
2. **11,025 Hz resampling**:
   - `resample.wasm` is compiled from vendored BSD `libresample` (`resampler/vendor/`) with `clang --target=wasm32` and `rust-lld`. Its only host imports are `sin`, `sqrt`, `floor`, and `ceil`.
   - High-quality whole-buffer resampling converts `16,000 Hz` PCM to `11,025 Hz` float32.
3. **Spectrogram framing**:
   - **Music detector**: 5-second windows (`55,125` samples), 512-point Hamming FFT, hop 256, keeping all 257 bins (including DC and Nyquist) for `214 x 257` magnitudes per window.
   - **NNFP v3 fingerprinter**: 2-second windows (`22,050` samples) advancing by 1 second (`11,025` samples), 1024-point Hamming FFT, hop 512, dropping DC bin 0 for `42 x 512 = 21,504` floats per frame.

## WebGPU vs CPU WASM verification

`model-backend.mjs` wraps both `model-runtime.mjs` (`nnfp.wasm`) and `gpu/model.mjs` (WGSL compute shaders in `gpu/kernels.mjs`). The CPU music gate always runs in `nnfp.wasm`; backend selection applies only to the NNFP v3 fingerprinter.

```mermaid
flowchart TD
  Start["modelBackend(wasm, library, backend)"] --> InitCPU["Always instantiate CPU WASM (nnfp.wasm)"]
  InitCPU --> Mode{"backend === 'cpu'?"}
  Mode -- Yes --> RunCPU["Run cpu.infer(input)"]
  Mode -- No --> TryGPU["Try WebGPUModel.create()"]
  TryGPU -- Unavailable --> RunCPU
  TryGPU -- Ready --> EmbedGPU["gpu.embed(input)"]
  EmbedGPU --> Shape{"Float32Array(96) & all finite?"}
  Shape -- No --> Fallback["Destroy GPU, switch to CPU WASM"]
  Shape -- Yes --> First{"First frame checked?"}
  First -- Yes --> ReturnGPU["Return GPU embedding"]
  First -- No --> Compare["Run cpu.infer(input), compute max |gpu - cpu|"]
  Compare --> Tol{"max error <= 4e-5?"}
  Tol -- Yes --> MarkChecked["Mark verified, return GPU embedding"]
  Tol -- No --> Fallback
  Fallback --> RunCPU
```

> [!IMPORTANT]
> If a WebGPU device is lost mid-session or returns a `NaN` or out-of-range value on a later frame, `model-backend.mjs` destroys the GPU handle and transparently completes the remaining frames on CPU WASM without failing the recognition run.

## Storage layout

Cadence separates static app assets, verified model parameters, regional shard data, and lightweight UI hints across browser storage APIs.

### 1. Service Worker (`sw.js`)

- `tools/build-static.mjs` computes a SHA-256 hash over every file in `PUBLIC_ASSETS` (excluding `sw.js` itself) and stamps `const CACHE='cadence-static-<16-hex>';` into the built `sw.js`.
- On `install`, the worker pre-caches the full allowlist (`index.html`, JS modules, CSS, icons, font, and `.wasm` binaries).
- On `activate`, it deletes any prior `cadence-static-*` or `vector-music-static-app-*` caches.
- Navigation requests (`index.html` and scope root) use network-first with cache fallback; all other allowlisted assets use cache-first.

### 2. OPFS corpus store (`cache.mjs`, `active-corpus.mjs`, `datasets.mjs`)

- Shards live in OPFS under `vector-music-v3/` as content-addressed pairs: `<name>-<sha256>.leveldb` and `<name>-<sha256>.json`.
- Before writing a shard (capped at 64 MiB), `importShard()` checks `navigator.storage.estimate()` for at least `2x` the file size in available quota, validates the SSTable structure (`leaves <= 1000`, `references === metadata`), and verifies the SHA-256 digest.
- Region installation downloads from `https://storage.googleapis.com/music-iq-db/` (`google-storage.mjs` enforces the fixed HTTPS origin, rejects query/auth smuggling, and validates CRC32C checksums).
- `active-corpus.json` is written atomically behind an exclusive `navigator.locks` lock (`vector-music-active-corpus`) only after every selected shard verifies. Cancelled or failed installs never disturb the previously active region.
- Deleting the active region in the Library view switches the pointer to another complete installed region first, or clears the pointer if none remain.

### 3. OPFS model store (`model-cache.mjs`, `model-region.mjs`)

- Model parameters (`libsense_nnfp_v3.so` and `v3_config_tah`) are stored in OPFS under `vector-music-model-v3/` (or session memory when OPFS is unavailable).
- `model-region.mjs` validates pinned hashes and extracts raw float/quantized parameter regions from the ELF binary as data. No native code is ever executed.

### 4. Ready hint and session history (`cadence-state.mjs`, `cadence.mjs`)

- `localStorage['cadence-ready-hint'] = '1'` records that setup succeeded previously. On reload, `setupPresentation('checking', true)` keeps the onboarding card hidden and shows `Tap to identify` while OPFS verification runs silently in the background.
- `sessionStorage['cadence-history']` stores up to 20 deduplicated recent matches for the current tab session.

## SSTable and postings matcher

`matcher.mjs`, `sstable.mjs`, `postings.mjs`, `config.mjs`, and `score.mjs` implement the two-pass Approximate Nearest Neighbor search directly over LevelDB SSTables stored in OPFS.

### Table key layout

Each regional `.leveldb` shard is an SSTable with Snappy-compressed data blocks and three 4-byte little-endian keyed record types:

| Tag byte | ASCII | Purpose |
| --- | --- | --- |
| `84` | `T` | Tree leaf (`id = 0..999`): 12-byte AH codes + compressed posting reference IDs |
| `82` | `R` | Reference route (`id = ref`): sequence of leaf IDs visited by each 1-second frame of a track |
| `77` | `M` | Track metadata (`id = ref`): protobuf title, artist, album, year, and YouTube Music `id1` |

### Search and scoring pipeline

1. **Coarse routing**: For each 96-D query embedding, `partitions()` computes squared float32 L2 distances to all 1,000 centroids from `v3_config_tah` and selects the closest 20 partitions (or the bounded override from config field `13.5`).
2. **Asymmetric Hashing (AH)**: `asymmetricDistances()` builds a `12 x 256` (`3,072`-entry) float32 lookup table across 12 eight-dimensional subspaces. `quantizationFloor()` computes `d0` as the sequential float32 sum of subspace minima.
3. **Stage 1 retrieval**: Across all active shards and selected partitions, `retrieve()` scans leaf codes using a bounded max-heap (`Nearest`) retaining up to `1,001` hits per frame (`OBSERVED_STAGE1_HITS`). Leaf payloads and reference routes are cached in shared LRU `ByteCache` instances (32 MiB for leaves, 8 MiB for routes).
4. **Density calibration**: `queryWeights()`, `densityMetric()` (using rank `201` neighbor distance and estimated corpus population `referenceSpan * 0.77596563`), and `scorerBias()` calibrate frame weights against background density.
5. **Stage 2 two-pass reranking**:
   - Pass 1 groups Stage 1 hits by `(shard, ref)` and ranks tracks by `sequenceScore()`.
   - Pass 2 takes the top 40 tracks (config field `13.2`), reconstructs exact time offsets (`trackFrame - queryFrame`) using each track's `R` route, and selectively fetches missing frame codes via `codeAt()` only when the target leaf was not searched in Stage 1 (searched-but-unretained frames stay `Infinity`).
   - Top 16 deduplicated tracks have their `M` metadata rows loaded and returned to the UI.

## UI motion and morph architecture

All animations in `cadence.mjs` and `ui.mjs` use Web Animations API (`element.animate`) and compositor-friendly properties (`transform`, `opacity`, `clip-path`, `stroke-dashoffset`).

- **Live microphone feedback**: `animateLevel()` smooths RMS amplitude (`0.22` lerp per frame) to scale three concentric rings around the mic button. `animateArc()` drives the SVG progress ring directly from `performance.now() - listenStart` rather than stepping with audio chunks. On an early match, `finishArc()` sweeps the remaining arc to 100% over 400 ms (`cubic-bezier(0.32, 0.72, 0, 1)`).
- **FLIP leaderboard**: `renderBoard()` records every row's bounding rect before DOM updates, fades exiting rows in place (`li.leaving`), moves surviving rows with inverse `translateY` transforms (320 ms), scales vote bars with `scaleX`, and tweens percentage text over 720 ms with a cubic ease-in-out curve.
- **Leaderboard-to-card morph**: `morphIntoCard()` captures the board outline and the winning row's title/artist rects, pins the board as a fixed overlay, reveals `#result-card`, and animates:
  - Card expansion via `clip-path: inset(...) round <r>px` from the board bounds to full card bounds (560 ms).
  - Shared-element flight of the title and artist from the winning row to the card header using inverse `translate` + `scale` with `transform-origin: 0 0`.
  - Staggered downward fade of runner-up rows (0 to 95 ms delays) and staggered arrival of album, matched segment, confidence tags, and YouTube Music button (220 to 360 ms delays).
  - Vinyl emblem rotation (`-120deg` to `0deg` over 1400 ms) and smooth vertical shift of the Recent history list below.
- **Layout helpers (`ui.mjs`)**: `morphHeight()` animates card height transitions during setup phases, `segmentedNav()` slides the active tab pill between Listen and Library, and `animateDetails()` smoothly expands the "How it works" disclosure.
