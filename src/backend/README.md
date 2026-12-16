# backend/

Where the statistics on whole volumes run. One job = one route (member first or time first) on every voxel
(`job.ts`). Three ways to run it, tried in this order when the app loads (`statsBackend.ts`):

| File               | Runs the job on                   | Used when                              |
| ------------------ | --------------------------------- | -------------------------------------- |
| `gpuBackend.ts`    | the GPU: WebGPU compute shader    | the browser has WebGPU and finds a GPU |
| `workerBackend.ts` | the CPU's threads: web workers    | otherwise                              |
| `job.ts`           | the page's thread (`stats/chain`) | workers do not start                   |

- `chainShader.ts` is `stats/chain.ts` + `stats/ops.ts` in WGSL. Change one, change the other; the check at start
  (and `tests/backend.test.ts` for the worker's cutting-up) says when they drift apart.
- `chainWorker.ts` is one worker thread: it holds its share of the voxels and runs `stats/chain.ts` on it.
- Every back end keeps its own copy of the data (GPU memory, or the workers' memory) and takes it again when
  `dataKey` changes (the value window, the alignment).
- A back end that fails while the app runs is replaced by the next one and the job is run again.
