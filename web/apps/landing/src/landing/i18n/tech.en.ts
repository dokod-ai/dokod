/* The "cloud and local" cards, in English. */
export const techPage = {
  'tech.title': 'Works great locally and in the cloud.',
  'tech.sub': 'Claude Code and Codex run unmodified. We built what’s underneath.',
  'tech.cloud': 'Cloud',
  'tech.cloudHead': '<span class="ph">From VM to network,</span> <span class="ph">all tuned for agents</span>',
  'tech.cloudPic': '160+ performance optimizations, from the app to the cloud. Compute, storage, runtime, network and display form one chain.',
  'tech.local': 'Local',
  'tech.localHead': '<span class="ph">Several agents at work,</span> <span class="ph">all in one window</span>',
  'tech.localPic': 'On my computer, Claude Code is waiting for a reply, Codex is looking into a login error, and Grok has finished sorting the feedback.',
  'tech.both': 'Cloud × Local',
  'tech.bothHead': '<span class="ph">Several computers,</span> <span class="ph">working as one</span>',
  'tech.bothPic': 'In a cross-computer Linux test with 4 MiB of sequential buffered writes, 64 writes were merged into 1 data request.',
};
export const tech = {
  /* What the 160+ counts, one entry per line */
  tuned: ['optimizations,', 'from app to cloud'],
  layers: ['Compute', 'Storage', 'Runtime', 'Network', 'Display'],
  computer: 'My computer',
  /* [task, status], in the order Claude Code, Codex, Grok */
  jobs: [['Edit homepage', 'Your turn'], ['Check login error', 'Running'], ['Sort feedback', 'Done']],
  writes: 'writes',
  requests: 'data request',
  /* Under the two computers: yours, then the cloud one */
  ends: ['Local', 'Cloud'],
  measured: 'Cross-computer Linux test, 4 MiB sequential, buffered',
};
