import dotenv from 'dotenv';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
dotenv.config({ path: path.resolve(__dirname, '../../.env') });

export const config = {
  port: Number(process.env.PORT) || 3000,
  nodeEnv: process.env.NODE_ENV || 'development',
  frontendUrl: process.env.FRONTEND_URL?.trim() || '',
  databaseUrl:
    process.env.DATABASE_URL || 'postgres://postgres:postgres@localhost:5432/krikbuzz',
  jwtSecret: process.env.JWT_SECRET || 'dev-insecure-jwt-secret-change-in-prod',
  geminiApiKey: process.env.GEMINI_API_KEY?.trim() || '',
  geminiModel: process.env.GEMINI_MODEL?.trim() || 'gemini-3.5-flash',
  geminiBaseUrl:
    process.env.GEMINI_BASE_URL?.trim().replace(/\/+$/, '') ||
    'https://generativelanguage.googleapis.com/v1beta/openai',
  openAiApiKey: process.env.OPENAI_API_KEY?.trim() || '',
  openAiModel: process.env.OPENAI_MODEL?.trim() || 'gpt-4o-mini',
  openAiBaseUrl:
    process.env.OPENAI_BASE_URL?.trim().replace(/\/+$/, '') || 'https://api.openai.com/v1',
  simulatorIntervalMs: Number(process.env.SIMULATOR_INTERVAL_MS) || 2500,
} as const;
