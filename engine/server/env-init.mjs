// Imported first by the server so .env is loaded before any module reads process.env.
import { loadEnv } from './env.mjs';
loadEnv();
