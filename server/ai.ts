import { GoogleGenAI } from '@google/genai';

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in environment secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

export interface AnalyzedParameter {
  name: string;
  value: string;
  unit: string;
  reference: string;
  status: string;
}

export interface ReportAnalysisResult {
  reportType: string;
  summary: string;
  parameters: AnalyzedParameter[];
  abnormalFlags: string[];
  rawText: string;
}

export async function analyzeMedicalReport(params: {
  title: string;
  category: string;
  textContent?: string;
  fileBase64?: string;
  mimeType?: string;
}): Promise<ReportAnalysisResult> {
  const ai = getAiClient();

  const promptText = `Analyze the following medical report titled "${params.title}" (Category: ${params.category}).
Extract the report type, concise patient-friendly plain-language explanation, key measurable clinical parameters with values, units, reference ranges, and status (Normal, High, Low, Borderline High, Critical), and list any abnormal flags.
Include an informational note that AI explanations do not replace professional medical advice.
${params.textContent ? `\nReport Text:\n${params.textContent}` : ''}`;

  const inputBlocks: Array<Record<string, unknown>> = [];
  if (params.fileBase64 && params.mimeType) {
    if (params.mimeType === 'application/pdf') {
      inputBlocks.push({
        type: 'document',
        mime_type: 'application/pdf',
        data: params.fileBase64,
      });
    } else if (params.mimeType.startsWith('image/')) {
      inputBlocks.push({
        type: 'image',
        mime_type: params.mimeType,
        data: params.fileBase64,
      });
    }
  }
  inputBlocks.push({ type: 'text', text: promptText });

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: inputBlocks.length === 1 ? promptText : (inputBlocks as never),
    system_instruction:
      'You are a clinical medical report extraction and patient-education assistant. Only extract values explicitly present in the provided report. Never fabricate lab values.',
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          reportType: { type: 'string' },
          summary: { type: 'string' },
          rawText: { type: 'string' },
          parameters: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                name: { type: 'string' },
                value: { type: 'string' },
                unit: { type: 'string' },
                reference: { type: 'string' },
                status: { type: 'string' },
              },
              required: ['name', 'value', 'unit', 'reference', 'status'],
            },
          },
          abnormalFlags: {
            type: 'array',
            items: { type: 'string' },
          },
        },
        required: ['reportType', 'summary', 'parameters', 'abnormalFlags', 'rawText'],
      },
    },
  });

  const parsed = JSON.parse(interaction.output_text?.trim() || '{}') as Partial<ReportAnalysisResult>;
  return {
    reportType: parsed.reportType || params.category,
    summary: parsed.summary || 'Analysis completed.',
    parameters: Array.isArray(parsed.parameters) ? parsed.parameters : [],
    abnormalFlags: Array.isArray(parsed.abnormalFlags) ? parsed.abnormalFlags : [],
    rawText: parsed.rawText || params.textContent || '',
  };
}

export async function generateHealthSummary(patientBundle: Record<string, unknown>): Promise<{
  overview: string;
  keyDiagnoses: string[];
  allergyAlerts: string[];
  activeMedications: string[];
  recentFindings: string[];
  upcomingFollowUps: string[];
  disclaimer: string;
}> {
  const ai = getAiClient();

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: `Synthesize a structured, doctor-friendly clinical summary strictly from this authorized patient record bundle:\n${JSON.stringify(patientBundle, null, 2)}`,
    system_instruction:
      'You are a clinical documentation synthesizer. Summarize ONLY facts present in the JSON bundle. Do not invent diagnoses, allergies, or medications.',
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          overview: { type: 'string' },
          keyDiagnoses: { type: 'array', items: { type: 'string' } },
          allergyAlerts: { type: 'array', items: { type: 'string' } },
          activeMedications: { type: 'array', items: { type: 'string' } },
          recentFindings: { type: 'array', items: { type: 'string' } },
          upcomingFollowUps: { type: 'array', items: { type: 'string' } },
        },
        required: ['overview', 'keyDiagnoses', 'allergyAlerts', 'activeMedications', 'recentFindings', 'upcomingFollowUps'],
      },
    },
  });

  const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
  return {
    overview: parsed.overview || 'Summary unavailable.',
    keyDiagnoses: parsed.keyDiagnoses || [],
    allergyAlerts: parsed.allergyAlerts || [],
    activeMedications: parsed.activeMedications || [],
    recentFindings: parsed.recentFindings || [],
    upcomingFollowUps: parsed.upcomingFollowUps || [],
    disclaimer: 'Informational clinical synthesis only. Always verify directly against primary diagnostic records and clinical judgment.',
  };
}

// Curated evidence-based interaction & allergy reference rules
const KNOWN_INTERACTIONS: Array<{
  a: string;
  b: string;
  severity: 'High' | 'Moderate';
  explanation: string;
}> = [
  {
    a: 'atorvastatin',
    b: 'clarithromycin',
    severity: 'High',
    explanation: 'Strong CYP3A4 inhibition by clarithromycin significantly increases atorvastatin exposure and risk of myopathy/rhabdomyolysis.',
  },
  {
    a: 'lisinopril',
    b: 'spironolactone',
    severity: 'Moderate',
    explanation: 'Concurrent ACE inhibitor and potassium-sparing diuretic increases hyperkalemia risk; monitor serum potassium.',
  },
  {
    a: 'warfarin',
    b: 'amoxicillin',
    severity: 'Moderate',
    explanation: 'Antibiotics may potentiate warfarin anticoagulation and elevate INR; monitor coagulation parameters.',
  },
  {
    a: 'metformin',
    b: 'iodinated contrast',
    severity: 'High',
    explanation: 'Risk of contrast-associated lactic acidosis in renal impairment; evaluate eGFR and hold metformin per radiology protocol.',
  },
];

const BETA_LACTAMS = ['penicillin', 'amoxicillin', 'ampicillin', 'piperacillin', 'augmentin'];

export async function checkDrugInteractions(params: {
  medications: string[];
  allergies: string;
}): Promise<{
  allergyConflicts: Array<{ allergy: string; medication: string; severity: string; explanation: string }>;
  drugInteractions: Array<{ pair: string; severity: string; explanation: string }>;
  clinicalSummary: string;
  disclaimer: string;
}> {
  const medsLower = params.medications.map((m) => m.trim().toLowerCase()).filter(Boolean);
  const allergiesLower = (params.allergies || '').toLowerCase();

  const deterministicAllergies: Array<{ allergy: string; medication: string; severity: string; explanation: string }> = [];
  if (allergiesLower.includes('penicillin')) {
    for (const m of params.medications) {
      if (BETA_LACTAMS.some((bl) => m.toLowerCase().includes(bl))) {
        deterministicAllergies.push({
          allergy: 'Penicillin Allergy',
          medication: m,
          severity: 'Critical / Contraindicated',
          explanation: `${m} belongs to the beta-lactam penicillin class and poses cross-reactivity / anaphylaxis risk in patients with documented penicillin allergy.`,
        });
      }
    }
  }
  if (allergiesLower.includes('sulfa')) {
    for (const m of params.medications) {
      if (m.toLowerCase().includes('sulfa') || m.toLowerCase().includes('bactrim') || m.toLowerCase().includes('sulfamethoxazole')) {
        deterministicAllergies.push({
          allergy: 'Sulfa Allergy',
          medication: m,
          severity: 'High',
          explanation: `${m} is a sulfonamide agent and conflicts with documented sulfa sensitivity.`,
        });
      }
    }
  }

  const deterministicInteractions: Array<{ pair: string; severity: string; explanation: string }> = [];
  for (const rule of KNOWN_INTERACTIONS) {
    const hasA = medsLower.some((m) => m.includes(rule.a));
    const hasB = medsLower.some((m) => m.includes(rule.b));
    if (hasA && hasB) {
      deterministicInteractions.push({
        pair: `${rule.a.toUpperCase()} + ${rule.b.toUpperCase()}`,
        severity: rule.severity,
        explanation: rule.explanation,
      });
    }
  }

  const ai = getAiClient();
  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: `Review these medications: ${JSON.stringify(params.medications)} against documented patient allergies: "${params.allergies || 'None recorded'}".
Known verified rule findings already flagged: ${JSON.stringify({ deterministicAllergies, deterministicInteractions })}.
Provide a concise pharmacological safety summary noting ONLY well-established clinical interactions or allergy cross-sensitivities. Do not invent speculative interactions.`,
    system_instruction:
      'You are a clinical pharmacology decision-support assistant. Never invent drug interactions. Explicitly state when no major interaction is detected among the listed medicines.',
    store: false,
    response_format: {
      type: 'text',
      mime_type: 'application/json',
      schema: {
        type: 'object',
        properties: {
          clinicalSummary: { type: 'string' },
          additionalInteractions: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                pair: { type: 'string' },
                severity: { type: 'string' },
                explanation: { type: 'string' },
              },
              required: ['pair', 'severity', 'explanation'],
            },
          },
        },
        required: ['clinicalSummary', 'additionalInteractions'],
      },
    },
  });

  const parsed = JSON.parse(interaction.output_text?.trim() || '{}');
  const extraInteractions = Array.isArray(parsed.additionalInteractions) ? parsed.additionalInteractions : [];
  const merged = [...deterministicInteractions];
  for (const item of extraInteractions) {
    if (!merged.some((m) => m.pair.toLowerCase() === String(item.pair).toLowerCase())) {
      merged.push(item);
    }
  }

  return {
    allergyConflicts: deterministicAllergies,
    drugInteractions: merged,
    clinicalSummary: parsed.clinicalSummary || 'Medication compatibility check completed.',
    disclaimer:
      'Decision-support reference only. AI output is not a verified clinical decision—confirm all prescriptions against official pharmacopeia and physician judgment.',
  };
}

export async function askMedicalAssistant(params: {
  question: string;
  userRole: string;
  authorizedContext: Record<string, unknown>;
}): Promise<{ answer: string; disclaimer: string }> {
  const ai = getAiClient();

  const interaction = await ai.interactions.create({
    model: 'gemini-4-hydrogen',
    input: `User Role: ${params.userRole}
Question: ${params.question}

Authorized Medical Records Context:
${JSON.stringify(params.authorizedContext, null, 2)}`,
    system_instruction:
      'You are the MediVault AI Health Assistant. Answer strictly using the Authorized Medical Records Context provided. If information is not in the authorized records, clearly say so. Never diagnose or prescribe; keep language clear, empathetic, and medically accurate.',
    store: false,
  });

  const disclaimer =
    'Informational only — MediVault AI explanations do not replace professional medical advice, diagnosis, or treatment.';

  return {
    answer: interaction.output_text?.trim() || 'I could not generate a response from the authorized records.',
    disclaimer,
  };
}
