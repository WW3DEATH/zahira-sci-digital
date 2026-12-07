import { formatGeminiErrorPayload, handleAskTutor } from '../server/geminiService.ts';

export default async function handler(req: any, res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const payload = await handleAskTutor(body);
    return res.status(200).json(payload);
  } catch (error: any) {
    console.error('Vercel /api/ask-tutor error:', error);
    const { status, error: message } = formatGeminiErrorPayload(error);
    return res.status(status).json({ error: message });
  }
}
