'use strict';

// Trimmed real output from `container ... --format json` (1.7.1).

module.exports = {
  containers: [{
    id: 'uitest',
    configuration: {
      creationDate: '2026-12-10T04:26:18Z',
      id: 'uitest',
      image: { reference: 'docker.io/library/alpine:latest' },
      initProcess: { executable: 'sh', arguments: ['-c', 'echo hi'] },
      publishedPorts: [{ hostAddress: '0.0.0.0', hostPort: 8080, containerPort: 80, proto: 'tcp' }],
      resources: { cpus: 4, memoryInBytes: 1073741824 },
    },
    status: {
      state: 'running',
      startedDate: '2026-12-10T04:26:19Z',
      networks: [{ ipv4Address: '192.168.64.3/24', network: 'default' }],
    },
  }],
  images: [{
    id: '6944791779',
    configuration: { creationDate: '2026-12-04T01:26:11Z', name: 'docker.io/library/alpine:latest' },
    variants: [{ platform: { architecture: 'arm64', os: 'linux', variant: 'v8' }, size: 4206972 }],
  }],
  networks: [{
    id: 'default',
    configuration: { labels: { 'com.apple.container.resource.role': 'builtin' }, mode: 'nat', name: 'default' },
    status: { ipv4Gateway: '192.168.64.1', ipv4Subnet: '192.168.64.0/24' },
  }],
  stats: [{
    id: 'uitest', cpuUtilization: 0.0013111670492012208, memoryUsageBytes: 2797568,
    memoryLimitBytes: 1073741824, networkRxBytes: 16343, networkTxBytes: 602, numProcesses: 2,
  }],
};
