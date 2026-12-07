import express from 'express';
import dotenv from 'dotenv';
import path from 'path';
import fs from 'fs';
import { fileURLToPath } from 'url';
import {
  isGeminiConfigured,
  formatGeminiErrorPayload,
  handleGeminiTutor,
  handleAskTutor,
  handleStudentAssistant,
  handleQuizGenerate,
  handlePvPQuizGenerate,
  handleGradeAssistant,
  handleTeacherAssistant,
  handleInsights,
  handleDiscussionSummary,
  handleStudyPlanner,
} from './server/geminiService.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
app.use(express.json({ limit: '25mb' }));
app.use(express.urlencoded({ limit: '25mb', extended: true }));

app.use('/api', (_req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.header('Access-Control-Allow-Headers', 'Content-Type');
  if (_req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

// Uploads directory for PDFs uploaded directly from user devices
const uploadsDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}
app.use('/uploads', express.static(uploadsDir));

// PDF & Document Device Direct Upload Endpoint (Max 10MB Limit)
app.post('/api/upload', (req, res) => {
  try {
    const { filename, fileData, fileType } = req.body;
    if (!fileData) {
      return res.status(400).json({ error: 'No file data received' });
    }

    const base64Data = fileData.replace(/^data:.*?;base64,/, '');
    const buffer = Buffer.from(base64Data, 'base64');

    const MAX_BYTES = 10 * 1024 * 1024;
    if (buffer.length > MAX_BYTES) {
      return res.status(400).json({
        error: `File size exceeds the 10MB limit (${(buffer.length / (1024 * 1024)).toFixed(2)} MB uploaded). Please select a file under 10MB.`,
      });
    }

    const ext = path.extname(filename || '') || '.pdf';
    const cleanBase = path.basename(filename || 'document', ext).replace(/[^a-zA-Z0-9_-]/g, '_');
    const safeName = `${cleanBase}_${Date.now()}${ext}`;
    const filePath = path.join(uploadsDir, safeName);

    fs.writeFileSync(filePath, buffer);

    const publicUrl = `/uploads/${safeName}`;
    const sizeInMB = (buffer.length / (1024 * 1024)).toFixed(2);

    res.json({
      url: publicUrl,
      filename: filename || safeName,
      size: `${sizeInMB} MB`,
      fileType: fileType || 'application/pdf',
      dataUrl: fileData,
    });
  } catch (error: any) {
    console.error('File Upload Error:', error);
    res.status(500).json({ error: error.message || 'File upload failed' });
  }
});

// Health check
app.get('/api/health', (_req, res) => {
  res.json({
    status: 'ok',
    timestamp: new Date().toISOString(),
    geminiConfigured: isGeminiConfigured(),
  });
});

function createRoute(handler: (body: any) => Promise<any>) {
  return async (req: express.Request, res: express.Response) => {
    try {
      const payload = await handler(req.body);
      res.json(payload);
    } catch (error: any) {
      console.error('Gemini route error:', error);
      const { status, error: message } = formatGeminiErrorPayload(error);
      res.status(status).json({ error: message });
    }
  };
}

// Gemini AI Endpoints
app.post('/api/gemini/tutor', createRoute(handleGeminiTutor));
app.post('/api/ask-tutor', createRoute(handleAskTutor));
app.post('/api/gemini/student-assistant', createRoute(handleStudentAssistant));
app.post('/api/gemini/quiz-generate', createRoute(handleQuizGenerate));
app.post('/api/gemini/pvp-quiz-generate', createRoute(handlePvPQuizGenerate));
app.post('/api/gemini/grade-assistant', createRoute(handleGradeAssistant));
app.post('/api/gemini/teacher-assistant', createRoute(handleTeacherAssistant));
app.post('/api/gemini/insights', createRoute(handleInsights));
app.post('/api/gemini/discussion-summary', createRoute(handleDiscussionSummary));
app.post('/api/gemini/study-planner', createRoute(handleStudyPlanner));

// AlphaFold Protein Prediction Metadata Proxy
app.get('/api/science/alphafold/:accession', async (req, res) => {
  try {
    const { accession } = req.params;
    const url = `https://alphafold.ebi.ac.uk/api/prediction/${encodeURIComponent(accession)}`;
    const upstream = await fetch(url, {
      headers: { 'User-Agent': 'ZahiraCollege-ScienceEM-Portal' },
    });

    if (!upstream.ok) {
      return res.status(upstream.status).json({ error: `AlphaFold API error: ${upstream.statusText}` });
    }

    const data = await upstream.json();
    res.json(data);
  } catch (error: any) {
    console.error('AlphaFold Proxy Error:', error);
    res.status(500).json({ error: error.message || 'Failed to query AlphaFold DB' });
  }
});

// Start server with Vite middleware in development or static in production
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;

async function startServer() {
  if (process.env.NODE_ENV === 'production') {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  } else {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Zahira College 2k28 Science EM portal server running at http://0.0.0.0:${PORT}`);
  });
}

startServer();
