// chainShader.ts — the statistics of stats/chain.ts and stats/ops.ts as a WebGPU compute shader (WGSL).
// One invocation works out one voxel: both steps of one route (member first or time first).
//
// It follows the CPU code line by line; where they differ, it is for the GPU's sake:
//   - a missing value is not NaN (a shader may not rely on NaN) but a value with `ok` false
//   - numbers are 32-bit, so σ = std takes the deviations from the mean (the CPU's Σx² − mean² loses its digits
//     in 32 bits); the results agree with the CPU's to about six digits
// Ties (which step is the peak, whether a value is above the threshold) are decided by the rule of ops.ts, not by
// the last digit, so they come out as on the CPU.
//
// What the shader reads:
//   job     the settings of this job (one block of 16 numbers, see gpuBackend.ts)
//   values  the data: index = ((run * T + time) * N3) + voxel
//   whole   whole numbers: the selected runs (M places), the shown steps (T places), then for every run and step
//           the step the slid run reads (GONE: slid off the run's time range)
//   reals   the run parameter p of every run (M), then for every run and step the blend towards the next step
//   result  the first step's volume (N3 values), then the final one (N3)

/** the operations' numbers in the shader (none overlays = max) */
export const RHO_ID = {
  none: 0,
  max: 0,
  min: 1,
  mean: 2,
  median: 3,
  std: 4,
  frac: 5,
  one: 6,
  slope: 7,
  iqr: 8,
  mad: 9,
  p10: 10,
  p90: 11,
  modes: 12,
};
export const SIGMA_ID = {
  none: 0,
  max: 0,
  min: 1,
  mean: 2,
  median: 3,
  std: 4,
  frac: 5,
  argmax: 6,
  scrub: 7,
  range: 8,
  rise: 9,
  onset: 10,
};
/** in `whole`: a run slid off its time range at this step */
export const GONE = 0xffffffff;
/** voxels worked out by one group of invocations */
export const GROUP = 64;

/** `longest`: the longest list a voxel needs (the larger of the runs and the time steps). */
export const chainShader = (longest: number): string => /* wgsl */ `
const LONGEST = ${Math.max(1, Math.floor(longest))};
const GONE = 0xffffffffu;
alias List = array<f32, LONGEST>;
alias Flags = array<bool, LONGEST>;
const TIE = 1e-5;   // as in ops.ts

struct Job {
  n3: u32,          // voxels in one volume
  m: u32,           // runs in the data
  t: u32,           // time steps in the data
  nRuns: u32,       // selected runs
  nSteps: u32,      // shown steps
  order: u32,       // 0 member first, 1 time first
  rho: u32,
  sigma: u32,
  oneRun: i32,      // for rho = one run: that run
  oneIndex: i32,    // ... and its place among the selected runs (-1: not among them)
  tNow: u32,        // the current step (sigma = scrub)
  identity: u32,    // 1: no run is slid
  rawSeries: u32,   // 1: time first reads the runs without the slide (it changes nothing there)
  row: u32,         // voxels in one row of invocations
  h: f32,           // threshold of frac > h
  modeGap: f32,     // for rho = modes: the smallest gap between two groups (chain.ts modeGap)
}

@group(0) @binding(0) var<uniform> job: Job;
@group(0) @binding(1) var<storage, read> values: array<f32>;
@group(0) @binding(2) var<storage, read> whole: array<u32>;
@group(0) @binding(3) var<storage, read> reals: array<f32>;
@group(0) @binding(4) var<storage, read_write> result: array<f32>;

// a number that may be missing
struct Opt {
  ok: bool,
  v: f32,
}
fn missing() -> Opt { return Opt(false, 0.0); }
fn some(v: f32) -> Opt { return Opt(true, v); }

// x is above y by more than a tie
fn above(x: f32, y: f32) -> bool {
  return x - y > TIE * max(abs(x), abs(y));
}

fn rawAt(e: u32, t: u32, v: u32) -> f32 {
  return values[(e * job.t + t) * job.n3 + v];
}

// run e at step t after the slide: the two nearest steps of the original, blended
fn slidAt(e: u32, t: u32, v: u32) -> Opt {
  if (job.identity == 1u) { return some(rawAt(e, t, v)); }
  let k = e * job.t + t;
  let i = whole[job.m + job.t + k];
  if (i == GONE) { return missing(); }
  let w = reals[job.m + k];
  let a = rawAt(e, i, v);
  if (w < 1e-6) { return some(a); }
  // (written so that two equal steps give exactly their value, as they do on the CPU)
  return some(a + w * (rawAt(e, min(i + 1u, job.t - 1u), v) - a));
}

// sorts the first n entries in place
fn sortN(a: ptr<function, List>, n: u32) {
  for (var k = 1u; k < n; k++) {
    let x = (*a)[k];
    var j = i32(k) - 1;
    while (j >= 0 && (*a)[j] > x) {
      (*a)[j + 1] = (*a)[j];
      j--;
    }
    (*a)[j + 1] = x;
  }
}

// median; sorts the first n entries in place
fn medianOf(a: ptr<function, List>, n: u32) -> f32 {
  sortN(a, n);
  if (n % 2u == 1u) { return (*a)[(n - 1u) / 2u]; }
  return 0.5 * ((*a)[n / 2u - 1u] + (*a)[n / 2u]);
}

// the q-quantile of the first n entries of a sorted list, between the two nearest values (as ops.ts)
fn quantileSorted(a: ptr<function, List>, n: u32, q: f32) -> f32 {
  let at = f32(n - 1u) * q;
  let lo = u32(floor(at));
  let hi = min(lo + 1u, n - 1u);
  return (*a)[lo] + (at - f32(lo)) * ((*a)[hi] - (*a)[lo]);
}

// rho of n values (none of them missing); p: the run parameter of each value
fn rhoOf(op: u32, a: ptr<function, List>, n: u32, p: ptr<function, List>, oneIndex: i32) -> Opt {
  if (n == 0u) { return missing(); }
  let nf = f32(n);
  var r = missing();
  switch op {
    case 0u {
      var m = (*a)[0];
      for (var k = 1u; k < n; k++) { m = max(m, (*a)[k]); }
      r = some(m);
    }
    case 1u {
      var m = (*a)[0];
      for (var k = 1u; k < n; k++) { m = min(m, (*a)[k]); }
      r = some(m);
    }
    case 2u {
      var s = 0.0;
      for (var k = 0u; k < n; k++) { s += (*a)[k]; }
      r = some(s / nf);
    }
    case 3u {
      r = some(medianOf(a, n));
    }
    case 4u {
      var s = 0.0;
      for (var k = 0u; k < n; k++) { s += (*a)[k]; }
      let m = s / nf;
      var q = 0.0;
      for (var k = 0u; k < n; k++) { q += ((*a)[k] - m) * ((*a)[k] - m); }
      r = some(sqrt(q / nf));
    }
    case 5u {
      var over = 0u;
      for (var k = 0u; k < n; k++) { if (above((*a)[k], job.h)) { over++; } }
      r = some(f32(over) / nf);
    }
    case 6u {
      if (oneIndex >= 0 && u32(oneIndex) < n) { r = some((*a)[oneIndex]); }
    }
    case 7u {
      // least-squares slope of the value against the run parameter p
      if (n < 2u) {
        r = some(0.0);
      } else {
        var mp = 0.0;
        var mv = 0.0;
        for (var k = 0u; k < n; k++) {
          mp += (*p)[k];
          mv += (*a)[k];
        }
        mp /= nf;
        mv /= nf;
        var sxy = 0.0;
        var sxx = 0.0;
        for (var k = 0u; k < n; k++) {
          sxy += ((*p)[k] - mp) * ((*a)[k] - mv);
          sxx += ((*p)[k] - mp) * ((*p)[k] - mp);
        }
        if (sxx > 0.0) { r = some(sxy / sxx); } else { r = some(0.0); }
      }
    }
    case 8u {
      sortN(a, n);
      r = some(quantileSorted(a, n, 0.75) - quantileSorted(a, n, 0.25));
    }
    case 9u {
      // the median distance from the median
      let m = medianOf(a, n);
      for (var k = 0u; k < n; k++) { (*a)[k] = abs((*a)[k] - m); }
      r = some(medianOf(a, n));
    }
    case 10u {
      sortN(a, n);
      r = some(quantileSorted(a, n, 0.1));
    }
    case 11u {
      sortN(a, n);
      r = some(quantileSorted(a, n, 0.9));
    }
    case 12u {
      // groups of the sorted values: a gap wider than modeGap starts a new one
      sortN(a, n);
      var groups = 1u;
      for (var k = 1u; k < n; k++) { if ((*a)[k] - (*a)[k - 1u] > job.modeGap) { groups++; } }
      r = some(f32(groups));
    }
    default {}
  }
  return r;
}

// sigma of n values, one per shown step (has[j] false: missing, skipped); the values are moved together
fn sigmaOf(op: u32, a: ptr<function, List>, has: ptr<function, Flags>, n: u32, noPeakZero: bool) -> Opt {
  var cnt = 0u;
  var total = 0.0;
  var mx = 0.0;
  var mn = 0.0;
  var peak = 0.0;   // the value at the peak's step: a later step takes the peak only when it is above it
  var arg = 0u;
  var over = 0u;
  var first = -1;   // onset: the first step above h
  var prev = 0.0;   // rise: the value at the last step that has one
  var rise = 0.0;
  for (var j = 0u; j < n; j++) {
    if (!(*has)[j]) { continue; }
    let x = (*a)[j];
    if (cnt == 0u || above(x, peak)) {
      peak = x;
      arg = j;
    }
    if (first < 0 && above(x, job.h)) { first = i32(j); }
    if (cnt > 0u && x - prev > rise) { rise = x - prev; }
    prev = x;
    if (cnt == 0u || x > mx) { mx = x; }
    if (cnt == 0u || x < mn) { mn = x; }
    if (above(x, job.h)) { over++; }
    total += x;
    (*a)[cnt] = x;
    cnt++;
  }
  if (cnt == 0u) { return missing(); }
  let c = f32(cnt);
  var r = missing();
  switch op {
    case 0u { r = some(mx); }
    case 1u { r = some(mn); }
    case 2u { r = some(total / c); }
    case 3u { r = some(medianOf(a, cnt)); }
    case 4u {
      let m = total / c;
      var q = 0.0;
      for (var k = 0u; k < cnt; k++) { q += ((*a)[k] - m) * ((*a)[k] - m); }
      r = some(sqrt(q / c));
    }
    case 5u { r = some(f32(over) / c); }
    case 6u {
      // when the peak comes: (position + 1) / steps
      if (mx > 1e-6) {
        r = some(f32(arg + 1u) / f32(n));
      } else if (noPeakZero) {
        r = some(0.0);
      }
    }
    case 8u { r = some(mx - mn); }
    case 9u { r = some(rise); }
    case 10u {
      // when the value first rises above h, as argmax: (position + 1) / steps
      if (first >= 0) {
        r = some(f32(first + 1) / f32(n));
      } else if (noPeakZero) {
        r = some(0.0);
      }
    }
    default {}
  }
  return r;
}

// rho across the selected runs at step t (missing when a slid run has no value there)
fn runsAt(t: u32, v: u32, a: ptr<function, List>, p: ptr<function, List>) -> Opt {
  for (var k = 0u; k < job.nRuns; k++) {
    let x = slidAt(whole[k], t, v);
    if (!x.ok) { return missing(); }
    (*a)[k] = x.v;
  }
  return rhoOf(job.rho, a, job.nRuns, p, job.oneIndex);
}

@compute @workgroup_size(${GROUP})
fn main(@builtin(global_invocation_id) id: vec3<u32>) {
  let v = id.x + id.y * job.row;
  if (v >= job.n3) { return; }
  var vals: List;
  var params: List;
  var series: List;
  var seriesHas: Flags;
  var first = 0.0;
  var last = 0.0;

  if (job.order == 0u) {
    // member first: rho across the runs at every step, then sigma over that curve
    for (var k = 0u; k < job.nRuns; k++) { params[k] = reals[whole[k]]; }
    var found = false;
    var mx = 0.0;
    for (var j = 0u; j < job.nSteps; j++) {
      let r = runsAt(whole[job.m + j], v, &vals, &params);
      series[j] = r.v;
      seriesHas[j] = r.ok;
      if (r.ok && (!found || r.v > mx)) {
        mx = r.v;
        found = true;
      }
    }
    if (found) { first = mx; }
    var s = missing();
    if (job.sigma == 7u) {
      s = runsAt(job.tNow, v, &vals, &params);
    } else {
      s = sigmaOf(job.sigma, &series, &seriesHas, job.nSteps, true);
    }
    if (s.ok) { last = s.v; }
  } else {
    // time first: sigma over time on every run, then rho across the runs that have a value
    var n = 0u;
    var oneIndex = -1;
    for (var k = 0u; k < job.nRuns; k++) {
      let e = whole[k];
      var s = missing();
      if (job.sigma == 7u) {
        s = slidAt(e, job.tNow, v);
      } else {
        for (var j = 0u; j < job.nSteps; j++) {
          let t = whole[job.m + j];
          var x = some(0.0);
          if (job.rawSeries == 1u) { x = some(rawAt(e, t, v)); } else { x = slidAt(e, t, v); }
          series[j] = x.v;
          seriesHas[j] = x.ok;
        }
        s = sigmaOf(job.sigma, &series, &seriesHas, job.nSteps, false);
      }
      if (!s.ok) { continue; }
      if (i32(e) == job.oneRun) { oneIndex = i32(n); }
      params[n] = reals[e];
      vals[n] = s.v;
      n++;
      if (s.v > first) { first = s.v; }
    }
    if (n > 0u) {
      let r = rhoOf(job.rho, &vals, n, &params, oneIndex);
      if (r.ok) { last = r.v; }
    }
  }
  result[v] = first;
  result[job.n3 + v] = last;
}
`;
