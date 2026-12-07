import { isGeminiConfigured } from '../server/geminiService.ts';

export default function handler(_req: any, res: any) {
  res.status(200).json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    geminiConfigured: isGeminiConfigured(),
  });
}
