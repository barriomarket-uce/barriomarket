import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';

export default function config(phase: string): NextConfig {
  const development = phase === PHASE_DEVELOPMENT_SERVER;
  return {
    // Static files only: the image is nginx without Node (ADR-015)
    output: 'export',
    // page.dev.tsx exists only under "next dev": the server screen never reaches a build
    pageExtensions: development ? ['dev.tsx', 'tsx'] : ['tsx'],
    images: { unoptimized: true },
    poweredByHeader: false,
    reactStrictMode: true,
    // Without these two, next dev writes an instructions file in the project
    agentRules: false,
    experimental: { agentUpgrade: false },
  };
}
