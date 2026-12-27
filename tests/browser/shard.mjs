// Share the browser tests between CI jobs by the time they take. shard_weights.json holds the
// seconds of each, by name; copy new ones from a run's duration_ms when the jobs drift apart.
// A test that is not listed counts as DEFAULT. Every job works this out from the same names, so
// each test runs in exactly one of them.
export const DEFAULT = 15;

export function sharder(weights, count) {
  const loads = Array(count).fill(0);
  const lightest = (seconds) => {
    const job = loads.indexOf(Math.min(...loads));
    loads[job] += seconds;
    return job;
  };
  // The listed tests are shared first, the longest first; others follow as they are declared.
  const jobs = new Map(Object.entries(weights)
    .sort(([, a], [, b]) => b - a)
    .map(([name, seconds]) => [name, lightest(seconds)]));
  return (name) => {
    if (!jobs.has(name)) jobs.set(name, lightest(DEFAULT));
    return jobs.get(name) + 1;
  };
}
