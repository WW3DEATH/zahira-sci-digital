import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

const DEFAULT_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

function getServerApiKey(): string {
  return (process.env.GEMINI_API_KEY || process.env.API_KEY || '').trim();
}

export function isGeminiConfigured(): boolean {
  return Boolean(getServerApiKey());
}

function createGeminiClient(): GoogleGenAI {
  const apiKey = getServerApiKey();
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY is not configured on the server.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function isAuthOrKeyError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const status = Number(err?.status || err?.code || 0);
  if (
    status === 503 ||
    status === 429 ||
    status === 500 ||
    msg.includes('unavailable') ||
    msg.includes('high demand')
  ) {
    return false;
  }
  return (
    status === 401 ||
    status === 403 ||
    msg.includes('api_key_invalid') ||
    msg.includes('api key not valid') ||
    msg.includes('permission_denied') ||
    (status === 400 && msg.includes('api key'))
  );
}

function isTransientOverloadError(err: any): boolean {
  const msg = String(err?.message || '').toLowerCase();
  const status = Number(err?.status || err?.code || 0);
  return (
    status === 503 ||
    status === 429 ||
    status === 500 ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('resource_exhausted') ||
    msg.includes('rate limit')
  );
}

function raceTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Gemini request timed out after ${ms}ms`));
    }, ms);
    promise.then(
      (res) => {
        clearTimeout(timer);
        resolve(res);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function generateWithGemini(
  params: {
    contents: any;
    config?: Record<string, any>;
    thinkingLevel?: ThinkingLevel;
    preferFast?: boolean;
  },
  timeoutMs = 45000
): Promise<{ text: string; model: string }> {
  const client = createGeminiClient();
  const models =
    params.preferFast === false
      ? [DEFAULT_MODEL, FALLBACK_MODEL]
      : [DEFAULT_MODEL, FALLBACK_MODEL];

  let lastError: any = null;

  for (let i = 0; i < models.length; i++) {
    const model = models[i];
    const maxAttempts = i === 0 ? 2 : 1;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        const { thinkingConfig: _ignored, ...baseConfig } = params.config || {};
        const modelThinkingLevel =
          model === FALLBACK_MODEL
            ? ThinkingLevel.MINIMAL
            : params.thinkingLevel;

        const requestConfig: Record<string, any> = { ...baseConfig };
        if (modelThinkingLevel) {
          requestConfig.thinkingConfig = { thinkingLevel: modelThinkingLevel };
        }

        const response = await raceTimeout(
          client.models.generateContent({
            model,
            contents: params.contents,
            config: requestConfig,
          }),
          timeoutMs
        );

        const text = (response?.text || '').trim();
        if (!text) {
          throw new Error(`Model "${model}" returned an empty response.`);
        }
        return { text, model };
      } catch (err: any) {
        lastError = err;
        if (isAuthOrKeyError(err)) {
          throw err;
        }
        console.warn(`Gemini model "${model}" attempt ${attempt + 1} failed:`, err?.message || err);
        if (isTransientOverloadError(err)) {
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
          continue;
        }
        break;
      }
    }
  }

  throw lastError || new Error('Gemini API request failed.');
}

function normalizeChatContents(messages: Array<{ role: string; content: string }>): Array<{
  role: 'user' | 'model';
  parts: Array<{ text: string }>;
}> {
  const mapped = (messages || [])
    .filter((m) => m && typeof m.content === 'string' && m.content.trim().length > 0)
    .map((m) => ({
      role: (m.role === 'assistant' || m.role === 'model' ? 'model' : 'user') as 'user' | 'model',
      parts: [{ text: m.content.trim() }],
    }));

  // Drop leading assistant/model greeting turns so conversation always starts with a user turn
  while (mapped.length > 0 && mapped[0].role === 'model') {
    mapped.shift();
  }

  // Merge consecutive turns of the same role to satisfy alternating turn requirements
  const merged: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];
  for (const turn of mapped) {
    const prev = merged[merged.length - 1];
    if (prev && prev.role === turn.role) {
      prev.parts[0].text = `${prev.parts[0].text}\n\n${turn.parts[0].text}`;
    } else {
      merged.push(turn);
    }
  }

  return merged;
}

export function formatGeminiErrorPayload(err: any): { status: number; error: string } {
  const rawMessage = String(err?.message || 'Gemini AI request failed.');
  const statusCode = Number(err?.status || err?.code || 0);

  if (!getServerApiKey()) {
    return {
      status: 503,
      error: 'Gemini API key is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets (or Vercel Environment Variables).',
    };
  }
  if (isAuthOrKeyError(err)) {
    return {
      status: 401,
      error: 'The configured GEMINI_API_KEY was rejected or lacks permission. Please verify it in Settings > Secrets.',
    };
  }
  if (statusCode === 429 || rawMessage.toLowerCase().includes('resource_exhausted')) {
    return {
      status: 429,
      error: 'Gemini API rate limit reached. Please wait a moment and try again.',
    };
  }
  return {
    status: statusCode >= 400 && statusCode < 600 ? statusCode : 500,
    error: rawMessage,
  };
}

function formatLiveSchoolContext(studentContext: any) {
  const activeBatchName = studentContext?.activeBatchName || 'Current Batch';
  const todayDate =
    studentContext?.todayDate || new Date().toISOString().slice(0, 10);
  const todayDay =
    studentContext?.todayDay ||
    new Date().toLocaleDateString('en-US', { weekday: 'long' });
  const weekRange = studentContext?.weekRange;
  const weekLabel =
    weekRange?.start && weekRange?.end
      ? `${weekRange.start} to ${weekRange.end}`
      : 'Current Week';

  const assignments = Array.isArray(studentContext?.assignments)
    ? studentContext.assignments
    : [];
  const events = Array.isArray(studentContext?.events)
    ? studentContext.events
    : [];
  const timetable = Array.isArray(studentContext?.timetable)
    ? studentContext.timetable
    : [];
  const weeklyScheduledClasses = Array.isArray(
    studentContext?.weeklyScheduledClasses
  )
    ? studentContext.weeklyScheduledClasses
    : [];
  const uploadedTimetableMaterials = Array.isArray(
    studentContext?.uploadedTimetableMaterials
  )
    ? studentContext.uploadedTimetableMaterials
    : [];

  const assignmentsSummary =
    assignments.length > 0
      ? assignments
          .map((a: any, i: number) => {
            const statusStr = a.isSubmitted
              ? `Submitted (Status: ${a.status}, Grade: ${a.marksObtained ?? 'Pending'}/${a.maxMarks}${a.feedback ? `, Feedback: ${a.feedback}` : ''})`
              : 'Not yet submitted';
            const fileNote = a.fileName ? ` | Attached File: ${a.fileName}` : '';
            const detailsNote = a.instructions || a.description || '';
            return `${i + 1}. [${a.subject || 'Coursework'}] "${a.title}" | Due: ${a.dueDate} | Max Marks: ${a.maxMarks} | Status: ${statusStr}${fileNote}${detailsNote ? ` | Details: ${String(detailsNote).slice(0, 220)}` : ''}`;
          })
          .join('\n')
      : 'No assignments are currently published on the Assignments page for this batch.';

  const scheduleSummary =
    timetable.length > 0
      ? timetable
          .map((day: any) => {
            const periodsText = (day.periods || [])
              .map((p: any) => {
                const label = p.periodLabel ? `${p.periodLabel} ` : '';
                const stream = p.stream && p.stream !== 'All Streams' ? ` [${p.stream}]` : '';
                const notes = p.notes ? ` — Notes: ${p.notes}` : '';
                return `  - ${label}(${p.time}): ${p.subject}${stream} | Teacher: ${p.teacher} | Room: ${p.room}${notes}`;
              })
              .join('\n');
            return `${day.day}:\n${periodsText}`;
          })
          .join('\n')
      : 'No weekly timetable slots have been published or edited yet on the Timetable page for this batch.';

  const datedClassesSummary =
    weeklyScheduledClasses.length > 0
      ? weeklyScheduledClasses
          .map(
            (sc: any) =>
              `- ${sc.date} (${sc.timeSlot}${sc.periodName ? `, ${sc.periodName}` : ''}): ${sc.subject}${sc.topic ? ` — ${sc.topic}` : ''} | Teacher: ${sc.teacherName || 'Faculty'} | Room: ${sc.room || 'TBA'}`
          )
          .join('\n')
      : 'None.';

  const uploadedFilesSummary =
    uploadedTimetableMaterials.length > 0
      ? uploadedTimetableMaterials
          .map(
            (m: any) =>
              `- "${m.title}" (${m.fileType}, ${m.subjectId || 'General'})${m.teacherName ? ` uploaded by ${m.teacherName}` : ''}${m.fileUrl ? ` — URL: ${m.fileUrl}` : ''}${m.description ? ` — ${m.description}` : ''}`
          )
          .join('\n')
      : 'None.';

  const eventsSummary =
    events.length > 0
      ? events
          .map(
            (e: any) =>
              `- ${e.date}${e.endDate && e.endDate !== e.date ? ` to ${e.endDate}` : ''} (${e.time || 'All Day'}): ${e.title} [${e.type || 'Event'}]${e.location ? ` @ ${e.location}` : ''}`
          )
          .join('\n')
      : 'No upcoming events listed.';

  return {
    activeBatchName,
    todayDate,
    todayDay,
    weekLabel,
    assignmentsSummary,
    scheduleSummary,
    datedClassesSummary,
    uploadedFilesSummary,
    eventsSummary,
  };
}

// 1. Open Gemini AI Tutor / General Q&A
export async function handleGeminiTutor(body: any) {
  const { subject, topic, style, messages, enableThinking, studentContext } = body || {};

  const styleInstructions: Record<string, string> = {
    simple: 'Explain in clear, simple language with intuitive examples.',
    step_by_step: 'Give a clear, structured, step-by-step explanation when helpful.',
    socratic: 'Guide the user thoughtfully with clear explanations and helpful guiding questions.',
    detailed: 'Provide a comprehensive, in-depth answer with thorough detail and examples.',
  };

  const chosenStyle = styleInstructions[style] || '';
  const hasSpecificSubject =
    subject && !String(subject).toLowerCase().includes('general') && !String(subject).toLowerCase().includes('any');

  const liveContextBlock = studentContext
    ? (() => {
        const ctx = formatLiveSchoolContext(studentContext);
        return `

LIVE SYNCED SCHOOL DATA (${ctx.activeBatchName} | Today: ${ctx.todayDay}, ${ctx.todayDate} | Week: ${ctx.weekLabel}):
Only quote class schedules, timings, teachers, rooms, uploaded timetable documents, or assignments from this synced data. If a section says none/empty, state clearly that none are currently published on the website — never invent or guess classes or assignments.

Weekly Timetable (Timetable Page):
${ctx.scheduleSummary}

Scheduled Class Sessions This Week (Calendar/Attendance):
${ctx.datedClassesSummary}

Uploaded Timetable Files (Materials):
${ctx.uploadedFilesSummary}

Assignments (Assignments Page):
${ctx.assignmentsSummary}

Upcoming Events & Exams:
${ctx.eventsSummary}`;
      })()
    : '';

  const systemInstruction = `You are Gemini AI — a helpful, intelligent, general-purpose AI assistant integrated into this school learning portal.
You must answer ANY question the user asks naturally, accurately, and directly — whether it is about science, mathematics, programming, general knowledge, history, languages (English, Tamil, Sinhala, etc.), writing, everyday questions, brainstorming, school timetables/assignments, or exam preparation.

Guidelines:
- Never refuse a question just because it is outside a specific subject or pre-set topic. Answer every legitimate user question directly like standard Gemini AI.
- Adapt your tone and structure to fit the user's question naturally (conversational for everyday/general questions, clear code blocks for programming, clean Markdown + LaTeX for math/science equations).
- When writing mathematical formulas or equations, use "$ ... $" for inline math and "$$ ... $$" on its own line for display equations.
${hasSpecificSubject ? `- Optional user-selected subject context (use only when relevant to their question): ${subject}${topic ? ` — ${topic}` : ''}.` : ''}
${chosenStyle ? `- Preferred explanation style: ${chosenStyle}` : ''}${liveContextBlock}`;

  const contents = normalizeChatContents(messages || []);
  if (contents.length === 0) {
    throw new Error('Please enter a question to ask Gemini AI.');
  }

  const result = await generateWithGemini(
    {
      contents,
      config: { systemInstruction },
      thinkingLevel: enableThinking ? ThinkingLevel.MEDIUM : ThinkingLevel.LOW,
      preferFast: !enableThinking,
    },
    45000
  );

  return { reply: result.text, model: result.model };
}

// 2. Direct Ask Tutor Endpoint
export async function handleAskTutor(body: any) {
  const { question, subject, academicContext } = body || {};
  if (!question || typeof question !== 'string' || !question.trim()) {
    throw new Error('Question is required.');
  }

  const systemInstruction = `You are Gemini AI, a helpful general-purpose and academic AI assistant. Answer the user's exact question clearly and accurately in Markdown (using LaTeX "$ ... $" / "$$ ... $$" when math or formulas are involved).
${subject ? `Context subject: ${subject}.` : ''}
${academicContext ? `Additional context: ${academicContext}.` : ''}`;

  const result = await generateWithGemini(
    {
      contents: question.trim(),
      config: { systemInstruction },
      thinkingLevel: ThinkingLevel.LOW,
    },
    45000
  );

  return { answer: result.text, model: result.model };
}

// 3. Student Assistant (244 AI — answers ANY question + synced with live timetable & assignments)
export async function handleStudentAssistant(body: any) {
  const { messages, studentContext } = body || {};

  const studentName = studentContext?.studentName || 'Student';
  const role = studentContext?.role || 'student';
  const ctx = formatLiveSchoolContext(studentContext);

  const systemInstruction = `You are "244 AI", powered by Google Gemini AI inside the Zahira College Mawanella portal.
You are speaking with ${studentName} (${role}) in batch: ${ctx.activeBatchName}.
Today's Date: ${ctx.todayDay}, ${ctx.todayDate} (Current Week: ${ctx.weekLabel}).

IMPORTANT BEHAVIOR RULES:
- Behave like full, unrestricted Gemini AI: answer ANY question the user asks on ANY subject (general knowledge, coding, science, math, languages, essays, advice, everyday topics, or schoolwork).
- Never limit yourself to pre-prepared topics or school-only questions. Give direct, helpful, accurate answers to whatever the user asks.
- Use clean Markdown, and use LaTeX "$ ... $" / "$$ ... $$" whenever math/scientific equations are involved.
- STRICT GROUNDING RULE FOR TIMETABLE, CLASSES & ASSIGNMENTS:
  1. When the user asks about the school timetable, class timings, teachers, rooms, scheduled classes, uploaded schedule files, or assignments/deadlines, report ONLY the exact entries shown in the LIVE SYNCED WEBSITE DATA below.
  2. Never invent, guess, or recall placeholder classes, times, teachers, rooms, or assignments.
  3. If the Weekly Timetable section says no timetable slots have been published yet (and there are no dated classes or uploaded timetable files), tell the user clearly that no timetable has been added/uploaded yet on the website for ${ctx.activeBatchName}.
  4. If the Assignments section says no assignments are published yet, tell the user clearly that there are currently no assignments published on the website for ${ctx.activeBatchName}.

LIVE SYNCED WEBSITE DATA FOR ${ctx.activeBatchName}:
Weekly Class Timetable (Timetable Page):
${ctx.scheduleSummary}

Scheduled Dated Class Sessions (Calendar / Attendance):
${ctx.datedClassesSummary}

Uploaded Timetable Documents (Materials):
${ctx.uploadedFilesSummary}

Assignments (Assignments Page):
${ctx.assignmentsSummary}

Upcoming School Events & Exams (Calendar):
${ctx.eventsSummary}`;

  const contents = normalizeChatContents(messages || []);
  if (contents.length === 0) {
    throw new Error('Please enter a message to ask 244 AI.');
  }

  const result = await generateWithGemini(
    {
      contents,
      config: { systemInstruction },
      thinkingLevel: ThinkingLevel.LOW,
    },
    45000
  );

  return { reply: result.text, model: result.model };
}

// 4. Quiz Generator
export async function handleQuizGenerate(body: any) {
  const { topic, subject, classLevel, difficulty, numQuestions, questionTypes } = body || {};

  const prompt = `Generate an academic quiz for ${classLevel || 'High School'} students.
Subject: ${subject}
Topic: ${topic}
Difficulty: ${difficulty || 'medium'}
Number of Questions: ${numQuestions || 5}
Allowed Question Types: ${(questionTypes || ['multiple_choice', 'true_false']).join(', ')}

Create balanced, high quality questions. Each question must have:
- id: string
- questionText: clear, unambiguous question
- type: 'multiple_choice' | 'true_false' | 'short_answer'
- options: list of 4 choices for multiple_choice, or ["True", "False"] for true_false, empty array for short_answer
- correctAnswer: the exact string matching the correct option or expected short answer
- explanation: educational reasoning why this answer is correct
- marks: number of marks (default 1 to 5)
- difficulty: 'easy' | 'medium' | 'hard'`;

  const result = await generateWithGemini(
    {
      contents: prompt,
      thinkingLevel: ThinkingLevel.LOW,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              id: { type: Type.STRING },
              questionText: { type: Type.STRING },
              type: { type: Type.STRING },
              options: { type: Type.ARRAY, items: { type: Type.STRING } },
              correctAnswer: { type: Type.STRING },
              explanation: { type: Type.STRING },
              marks: { type: Type.NUMBER },
              difficulty: { type: Type.STRING },
            },
            required: ['id', 'questionText', 'type', 'options', 'correctAnswer', 'explanation', 'marks', 'difficulty'],
          },
        },
      },
    },
    45000
  );

  const questions = JSON.parse(result.text);
  return { questions, model: result.model };
}

// 5. PvP Quiz Generator
function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function normalizeRequestedSubjects(subjectsInput: unknown, subjectString?: string): string[] {
  const canonical = ['C.Maths', 'Bio', 'Physics', 'Chemistry', 'ICT'];
  const mapped = new Set<string>();

  const mapToken = (raw: string) => {
    const s = raw.trim().toLowerCase();
    if (!s) return;
    if (s.includes('math')) mapped.add('C.Maths');
    if (s.includes('bio')) mapped.add('Bio');
    if (s.includes('phys')) mapped.add('Physics');
    if (s.includes('chem')) mapped.add('Chemistry');
    if (s.includes('ict') || s.includes('comput') || s.includes('inform')) mapped.add('ICT');
  };

  if (Array.isArray(subjectsInput)) {
    subjectsInput.forEach((item) => mapToken(String(item || '')));
  }
  if (subjectString) {
    subjectString.split(/[,+&/|]+/).forEach((part) => mapToken(part));
  }

  return mapped.size > 0 ? Array.from(mapped) : canonical;
}

export async function handlePvPQuizGenerate(body: any) {
  const {
    subject = 'Mixed 2k28 Science EM',
    subjects,
    topic,
    difficulty = 'medium',
    numQuestions = 50,
    nonce,
  } = body || {};

  const targetCount = Math.min(Math.max(Number(numQuestions) || 20, 3), 50);
  const normalizedSubjects = normalizeRequestedSubjects(subjects, subject);
  const subjectLabel = normalizedSubjects.join(', ');
  const roundSeed = Math.floor(Math.random() * 1_000_000_000);

  const maxPerBatch = 10;
  const batchSizes: number[] = [];
  let remaining = targetCount;
  while (remaining > 0) {
    const size = Math.min(maxPerBatch, remaining);
    batchSizes.push(size);
    remaining -= size;
  }

  let usedModel = DEFAULT_MODEL;

  const generateBatch = async (batchCount: number, batchNum: number) => {
    const batchPrompt = `Generate a brand-new, unique Player-vs-Player Quiz Competition batch for G.C.E. Advanced Level students.
Selected Subjects: ${subjectLabel} (distribute evenly across: ${subjectLabel}).
Specific Topic / Angle: ${topic || 'Diverse G.C.E. A/L syllabus concepts'}
Difficulty: ${difficulty}
Exact Question Count: ${batchCount}
Batch Identifier: ${batchNum} | Unique Match Nonce: ${nonce || `${Date.now()}-${roundSeed}`}

Rules for EVERY question:
- id: short unique string
- questionText: prefix with "[Subject] " (e.g. "[C.Maths] ", "[Physics] ", "[ICT] ", "[Bio] ", "[Chemistry] "). Concise question stem using "$ ... $" for math/formulas.
- type: 'multiple_choice'
- options: array of EXACTLY 4 short distinct choices
- correctAnswer: exact string matching one option
- explanation: 1 brief sentence
- marks: integer (${difficulty === 'hard' ? 15 : difficulty === 'medium' ? 12 : 10})
- difficulty: '${difficulty}'`;

    const result = await generateWithGemini(
      {
        contents: batchPrompt,
        thinkingLevel: ThinkingLevel.LOW,
        config: {
          seed: roundSeed + batchNum,
          responseMimeType: 'application/json',
          responseSchema: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                id: { type: Type.STRING },
                questionText: { type: Type.STRING },
                type: { type: Type.STRING },
                options: { type: Type.ARRAY, items: { type: Type.STRING } },
                correctAnswer: { type: Type.STRING },
                explanation: { type: Type.STRING },
                marks: { type: Type.NUMBER },
                difficulty: { type: Type.STRING },
              },
              required: ['id', 'questionText', 'type', 'options', 'correctAnswer', 'explanation', 'marks', 'difficulty'],
            },
          },
        },
      },
      35000
    );

    usedModel = result.model;
    const parsed = JSON.parse(result.text);
    if (!Array.isArray(parsed)) return [];

    return parsed
      .filter((q: any) => q?.questionText && Array.isArray(q?.options) && q.options.length >= 2 && q.correctAnswer)
      .slice(0, batchCount)
      .map((q: any, idx: number) => {
        const uniqueOpts = Array.from(new Set(q.options.map((o: any) => String(o).trim()).filter(Boolean)));
        const cleanCorrect = String(q.correctAnswer).trim();
        if (!uniqueOpts.includes(cleanCorrect)) {
          uniqueOpts[0] = cleanCorrect;
        }
        while (uniqueOpts.length < 4) {
          uniqueOpts.push(`Option ${uniqueOpts.length + 1}`);
        }
        const rawId = String(q.id || `gem_pvp_${Date.now()}_${batchNum}_${idx + 1}`).replace(/[^a-zA-Z0-9_-]/g, '_');
        return {
          id: `${rawId}_${batchNum}_${idx + 1}`,
          questionText: String(q.questionText),
          type: 'multiple_choice',
          options: shuffleArray(uniqueOpts.slice(0, 4)),
          correctAnswer: cleanCorrect,
          explanation: String(q.explanation || 'Verified by Gemini AI.'),
          marks: Number(q.marks) || (difficulty === 'hard' ? 15 : difficulty === 'medium' ? 12 : 10),
          difficulty,
        };
      });
  };

  const batchResults = await Promise.all(batchSizes.map((size, idx) => generateBatch(size, idx + 1)));
  const seen = new Set<string>();
  const questions: any[] = [];
  batchResults.flat().forEach((q) => {
    if (!seen.has(q.questionText)) {
      seen.add(q.questionText);
      questions.push(q);
    }
  });

  if (questions.length === 0) {
    throw new Error('Gemini AI could not generate PvP quiz questions.');
  }

  return {
    questions: questions.slice(0, targetCount),
    subjects: normalizedSubjects,
    source: 'gemini_ai',
    model: usedModel,
    generatedAt: new Date().toISOString(),
  };
}

// 6. Grading Assistant
export async function handleGradeAssistant(body: any) {
  const { assignmentTitle, instructions, rubric, studentSubmission, maxMarks } = body || {};
  const max = maxMarks || 100;

  const prompt = `You are an expert academic evaluator assisting a teacher with grading student work.
Assignment: ${assignmentTitle}
Instructions: ${instructions || 'Follow assignment guidelines.'}
Teacher Rubric: ${rubric || 'Standard rubric: Accuracy, Clarity, Depth of Understanding.'}
Max Marks: ${max}

Student Submission:
"""
${studentSubmission}
"""

Evaluate this student submission fairly and return strengths, weaknesses, suggestedImprovements, recommendedScore (0 to ${max}), reasoning, and feedbackDraft.`;

  const result = await generateWithGemini(
    {
      contents: prompt,
      thinkingLevel: ThinkingLevel.LOW,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
            weaknesses: { type: Type.ARRAY, items: { type: Type.STRING } },
            suggestedImprovements: { type: Type.ARRAY, items: { type: Type.STRING } },
            recommendedScore: { type: Type.NUMBER },
            reasoning: { type: Type.STRING },
            feedbackDraft: { type: Type.STRING },
          },
          required: ['strengths', 'weaknesses', 'suggestedImprovements', 'recommendedScore', 'reasoning', 'feedbackDraft'],
        },
      },
    },
    40000
  );

  return JSON.parse(result.text);
}

// 7. Teacher Assistant
export async function handleTeacherAssistant(body: any) {
  const { taskType, subject, gradeLevel, topic, additionalNotes } = body || {};

  const taskPrompts: Record<string, string> = {
    lesson_plan: `Create a structured 45-minute lesson plan for ${gradeLevel} students in ${subject} on "${topic}". Include Learning Objectives, Warm-Up (5 min), Direct Instruction (15 min), Guided Practice (15 min), and Exit Ticket.`,
    revision_notes: `Generate crisp, high-yield student revision notes on "${topic}" for ${gradeLevel} ${subject}. Include Key Definitions, Core Principles, Common Misconceptions, and Key Formulas.`,
    question_bank: `Create a focused question bank of 8 assessment questions (conceptual and applied) for "${topic}" in ${gradeLevel} ${subject} with model answers and mark weights.`,
    announcement_draft: `Draft a clear, engaging class announcement regarding "${topic}" in ${gradeLevel} ${subject} with key details, action items, and sign-off.`,
    rubric_creator: `Generate a clear 4-tier grading rubric (Exemplary 4, Proficient 3, Developing 2, Beginning 1) for "${topic}" in ${subject}.`,
  };

  const taskInstruction = taskPrompts[taskType] || taskPrompts.lesson_plan;
  const prompt = `${taskInstruction}\nAdditional Context/Preferences: ${additionalNotes || 'Standard academic standards'}.`;

  const result = await generateWithGemini(
    {
      contents: prompt,
      thinkingLevel: ThinkingLevel.LOW,
      config: {
        systemInstruction:
          'You are an educational curriculum and pedagogical expert aiding classroom teachers. Format responses cleanly with Markdown headings, bullet points, and LaTeX for math/science equations.',
      },
    },
    45000
  );

  return { content: result.text, model: result.model };
}

// 8. Admin / School Insights
export async function handleInsights(body: any) {
  const { role, academicData } = body || {};

  const prompt = `You are an Academic Data Analyst for Zahira College Mawanella.
Analyze these school performance metrics for role "${role}": ${JSON.stringify(academicData)}
Provide a concise, insightful diagnostic matching the JSON schema.`;

  const result = await generateWithGemini(
    {
      contents: prompt,
      thinkingLevel: ThinkingLevel.LOW,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            overview: { type: Type.STRING },
            strengths: { type: Type.ARRAY, items: { type: Type.STRING } },
            growthAreas: { type: Type.ARRAY, items: { type: Type.STRING } },
            actionPlan: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['overview', 'strengths', 'growthAreas', 'actionPlan'],
        },
      },
    },
    40000
  );

  return JSON.parse(result.text);
}

// 9. Discussion Summary
export async function handleDiscussionSummary(body: any) {
  const { topicTitle, category, posts } = body || {};

  const prompt = `Summarize the educational discussion thread "${topicTitle}" in category "${category}".
Discussion Posts:
${(posts || []).map((p: any) => `${p.authorName} (${p.authorRole}): ${p.content}`).join('\n')}

Provide summary, keyConcepts, unansweredQuestions, and studyQuestions.`;

  const result = await generateWithGemini(
    {
      contents: prompt,
      thinkingLevel: ThinkingLevel.LOW,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            summary: { type: Type.STRING },
            keyConcepts: { type: Type.ARRAY, items: { type: Type.STRING } },
            unansweredQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
            studyQuestions: { type: Type.ARRAY, items: { type: Type.STRING } },
          },
          required: ['summary', 'keyConcepts', 'unansweredQuestions', 'studyQuestions'],
        },
      },
    },
    40000
  );

  return JSON.parse(result.text);
}

// 10. Study Planner
export async function handleStudyPlanner(body: any) {
  const {
    studentName,
    stream,
    upcomingAssignments,
    testMarks,
    weakTopics,
    availableHoursPerDay,
    preferredFocus,
  } = body || {};

  const streamLabel = stream || 'G.C.E. A/L Science';
  const hours = availableHoursPerDay || 3.5;

  const prompt = `Generate a personalized, high-yield 7-day study timetable for student: "${studentName || 'Scholar'}".
Stream: ${streamLabel}
Weekly Study Capacity: ${hours} hours/day
Weak Topics / Focus: ${weakTopics || preferredFocus || 'Exam-focused mastery'}
Upcoming Assignments: ${JSON.stringify(upcomingAssignments || [])}
Recent Test Marks: ${JSON.stringify(testMarks || [])}`;

  const result = await generateWithGemini(
    {
      contents: prompt,
      thinkingLevel: ThinkingLevel.LOW,
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            weeklyGoal: { type: Type.STRING },
            performanceDiagnosis: { type: Type.STRING },
            targetExam: { type: Type.STRING },
            overallReadinessScore: { type: Type.NUMBER },
            scheduleBlocks: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  id: { type: Type.STRING },
                  day: { type: Type.STRING },
                  timeSlot: { type: Type.STRING },
                  durationMinutes: { type: Type.NUMBER },
                  subject: { type: Type.STRING },
                  topic: { type: Type.STRING },
                  urgency: { type: Type.STRING },
                  objectives: { type: Type.ARRAY, items: { type: Type.STRING } },
                  completed: { type: Type.BOOLEAN },
                },
                required: ['id', 'day', 'timeSlot', 'durationMinutes', 'subject', 'topic', 'urgency', 'objectives', 'completed'],
              },
            },
            bioscienceKeyConcepts: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  concept: { type: Type.STRING },
                  description: { type: Type.STRING },
                  databaseRef: { type: Type.STRING },
                  link: { type: Type.STRING },
                },
                required: ['concept', 'description', 'databaseRef', 'link'],
              },
            },
          },
          required: ['weeklyGoal', 'performanceDiagnosis', 'targetExam', 'overallReadinessScore', 'scheduleBlocks', 'bioscienceKeyConcepts'],
        },
      },
    },
    45000
  );

  return JSON.parse(result.text);
}
