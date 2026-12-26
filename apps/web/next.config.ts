import path from 'node:path';
import dotenv from 'dotenv';
import type { NextConfig } from 'next';
import { PHASE_DEVELOPMENT_SERVER } from 'next/constants';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });

export default function nextConfig(phase: string): NextConfig {
  return {
    // Keep dev artifacts separate so running `pnpm build` never corrupts an active `next dev` server.
    distDir: phase === PHASE_DEVELOPMENT_SERVER ? '.next-dev' : '.next',
    transpilePackages: ['@twiggy/shared'],
    serverExternalPackages: ['msedge-tts'],
    env: {
      NEXT_PUBLIC_API_URL:
        process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000',
    },
  };
}
