import {
  formatGeminiErrorPayload,
  handleGeminiTutor,
  handleStudentAssistant,
  handleQuizGenerate,
  handlePvPQuizGenerate,
  handleGradeAssistant,
  handleTeacherAssistant,
  handleInsights,
  handleDiscussionSummary,
  handleStudyPlanner,
} from '../../server/geminiService.ts';

const handlers: Record<string, (body: any) => Promise<any>> = {
  tutor: handleGeminiTutor,
  'student-assistant': handleStudentAssistant,
  'quiz-generate': handleQuizGenerate,
  'pvp-quiz-generate': handlePvPQuizGenerate,
  'grade-assistant': handleGradeAssistant,
  'teacher-assistant': handleTeacherAssistant,
  insights: handleInsights,
  'discussion-summary': handleDiscussionSummary,
  'study-planner': handleStudyPlanner,
};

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

  const rawEndpoint = req.query?.endpoint;
  const endpoint = Array.isArray(rawEndpoint) ? rawEndpoint[0] : String(rawEndpoint || '');
  const routeHandler = handlers[endpoint];

  if (!routeHandler) {
    return res.status(404).json({ error: `Unknown Gemini endpoint: ${endpoint}` });
  }

  try {
    const body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {};
    const payload = await routeHandler(body);
    return res.status(200).json(payload);
  } catch (error: any) {
    console.error(`Vercel /api/gemini/${endpoint} error:`, error);
    const { status, error: message } = formatGeminiErrorPayload(error);
    return res.status(status).json({ error: message });
  }
}
