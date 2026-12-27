import { getIntegrationHealthReport, getMissingEnvVars } from '../health.ts';
import { getRegistryEntry } from '../registry.ts';
import type { SarvamProductHealth, SarvamProductId } from '../types.ts';
import { createChatCompletion } from './chatService.ts';
import { createDocAiJob } from './documentAiService.ts';
import { createDubbingJob } from './dubbingService.ts';
import { listManagedAgents } from './managedAgentsService.ts';
import {
  dictateWithSarvam,
  synthesizeWithBulbul,
  transcribeWithSaaras,
} from './speechService.ts';
import { createDecision, createEmbeddings } from './tokenFactoryService.ts';
import { translateText } from './translateService.ts';
import { listVoiceAgentDeployments } from './voiceAgentsService.ts';

/**
 * Builds a valid 16kHz 16-bit mono PCM silent WAV buffer for real Speech-to-Text
 * and Dictate API authentication/pipeline probing without pre-recorded audio.
 */
export function createSilentWavFixture(durationMs = 300): Buffer {
  const sampleRate = 16000;
  const numChannels = 1;
  const bitsPerSample = 16;
  const numSamples = Math.max(1600, Math.round((sampleRate * durationMs) / 1000));
  const dataSize = numSamples * numChannels * (bitsPerSample / 8);
  const buffer = Buffer.alloc(44 + dataSize);

  buffer.write('RIFF', 0);
  buffer.writeUInt32LE(36 + dataSize, 4);
  buffer.write('WAVE', 8);
  buffer.write('fmt ', 12);
  buffer.writeUInt32LE(16, 16); // Subchunk1Size (PCM)
  buffer.writeUInt16LE(1, 20); // AudioFormat = 1 (PCM)
  buffer.writeUInt16LE(numChannels, 22);
  buffer.writeUInt32LE(sampleRate, 24);
  buffer.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  buffer.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  buffer.writeUInt16LE(bitsPerSample, 34);
  buffer.write('data', 36);
  buffer.writeUInt32LE(dataSize, 40);
  // PCM samples remain 0 (digital silence)
  return buffer;
}

/**
 * Builds a minimal valid single-page PDF 1.4 buffer for real Document AI v1 upload verification.
 */
export function buildMinimalPdfFixture(line = 'TaskSaathi Document AI Verification'): Buffer {
  const safeLine = line.replace(/[()\\]/g, '').slice(0, 64);
  const streamContent = `BT /F1 12 Tf 48 720 Td (${safeLine}) Tj ET`;
  const objects = [
    '1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj',
    '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj',
    '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >> endobj',
    '4 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj',
    `5 0 obj << /Length ${Buffer.byteLength(streamContent, 'utf-8')} >> stream\n${streamContent}\nendstream endobj`,
  ];
  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [0];
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(pdf, 'utf-8'));
    pdf += `${obj}\n`;
  }
  const xrefOffset = Buffer.byteLength(pdf, 'utf-8');
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    pdf += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  return Buffer.from(pdf, 'utf-8');
}

export interface ProductVerificationResult {
  productId: SarvamProductId;
  verified: boolean;
  setupRequired: boolean;
  missingEnvVars: string[];
  latencyMs: number;
  probeSummary: string;
  product: SarvamProductHealth;
}

/**
 * Executes an explicit, minimal live verification call for one Sarvam AI product.
 * - Never auto-triggered on page load; strictly invoked when the user clicks "Test".
 * - Never fakes a verified status when required environment variables are missing.
 */
export async function verifySarvamProductConnection(
  productId: SarvamProductId,
  authenticatedUid?: string
): Promise<ProductVerificationResult> {
  const entry = getRegistryEntry(productId);
  const missingEnvVars = getMissingEnvVars(entry.configRequirements);

  if (missingEnvVars.length > 0) {
    const report = getIntegrationHealthReport();
    const product = report.products.find((p) => p.id === productId)!;
    return {
      productId,
      verified: false,
      setupRequired: true,
      missingEnvVars,
      latencyMs: 0,
      probeSummary: `Setup required: missing ${missingEnvVars.join(', ')} on the server.`,
      product,
    };
  }

  const startedAt = Date.now();
  let probeSummary = '';

  switch (productId) {
    case 'chat_105b': {
      const res = await createChatCompletion({
        messages: [
          { role: 'system', content: 'Respond concisely with the word OK.' },
          { role: 'user', content: 'Health check.' },
        ],
        maxTokens: 12,
        temperature: 0,
      });
      probeSummary = `${res.model} replied (${res.content.trim().slice(0, 32)})`;
      break;
    }

    case 'stt_saaras_v4': {
      const wav = createSilentWavFixture(300);
      const res = await transcribeWithSaaras({
        audioBytes: wav,
        filename: 'probe-silence.wav',
        mimeType: 'audio/wav',
        languageCode: 'en-IN',
        mode: 'transcribe',
      });
      probeSummary = `saaras:v4 accepted WAV audio (lang=${res.languageCode ?? 'auto'})`;
      break;
    }

    case 'tts_bulbul_v4': {
      const res = await synthesizeWithBulbul({
        text: 'Namaste.',
        targetLanguageCode: 'hi-IN',
        speaker: 'shubh_enhi_ads',
        pace: 1.0,
      });
      probeSummary = `bulbul:v4-flash synthesized ${res.audios.length} audio clip(s)`;
      break;
    }

    case 'embeddings': {
      const res = await createEmbeddings({
        input: 'TaskSaathi EmbeddingGemma 2 verification probe',
        model: 'embeddinggemma-2',
      });
      const dim = res.embeddings[0]?.embedding.length ?? 0;
      probeSummary = `${res.model} returned ${dim}-dim embedding`;
      break;
    }

    case 'decisions_prism': {
      const res = await createDecision({
        state: 'Task: Submit DBMS assignment tomorrow at 09:00 AM.',
        questions: {
          urgent: {
            type: 'noul',
            instructions: 'Is this due within 48 hours?',
          },
        },
        model: 'sarvam-prism',
      });
      probeSummary = `${res.model} returned calibrated decision keys (${Object.keys(res.decisions).join(', ')})`;
      break;
    }

    case 'dictate': {
      const wav = createSilentWavFixture(300);
      const res = await dictateWithSarvam({
        audioBytes: wav,
        filename: 'probe-dictate.wav',
        mimeType: 'audio/wav',
        languageCode: 'en-IN',
      });
      probeSummary = `${res.model} accepted clip (requestId=${res.requestId || 'ok'})`;
      break;
    }

    case 'mayura': {
      const res = await translateText({
        input: 'Complete study revision today.',
        sourceLanguageCode: 'en-IN',
        targetLanguageCode: 'hi-IN',
        model: 'mayura:v1',
        mode: 'modern-colloquial',
      });
      probeSummary = `mayura:v1 translated en-IN → hi-IN`;
      break;
    }

    case 'sarvam_translate': {
      const res = await translateText({
        input: 'Complete study revision today.',
        sourceLanguageCode: 'en-IN',
        targetLanguageCode: 'od-IN',
        model: 'sarvam-translate:v1',
        mode: 'formal',
      });
      probeSummary = `${res.model} translated en-IN → od-IN (Odia verified)`;
      break;
    }

    case 'document_ai': {
      const pdfBytes = buildMinimalPdfFixture('TaskSaathi Document AI Probe');
      const res = await createDocAiJob({
        operation: 'parse',
        fileBytes: pdfBytes,
        filename: 'tasksaathi-probe.pdf',
        mimeType: 'application/pdf',
        languageCode: 'en-IN',
      });
      probeSummary = `Document AI v1 job created (jobId=${res.jobId}, status=${res.status})`;
      break;
    }

    case 'voice_agents': {
      await listVoiceAgentDeployments();
      probeSummary = 'Voice Agents org/workspace authenticated on apps.sarvam.ai';
      break;
    }

    case 'studio_dubbing': {
      const res = await createDubbingJob(
        {
          name: 'TaskSaathi Verification Probe',
          sourceLanguage: 'en-IN',
          targetLanguages: ['hi-IN'],
          mediaType: 'audio',
          exportOptions: ['audio'],
          rightsAttested: true,
        },
        authenticatedUid
      );
      probeSummary = `Content Studio Dubbing job initialized (jobId=${res.jobId}, status=${res.status})`;
      break;
    }

    case 'managed_agents': {
      const agents = await listManagedAgents();
      probeSummary = `CoWork / Managed Agents authenticated (${agents.length} agent(s) listed)`;
      break;
    }
  }

  const latencyMs = Date.now() - startedAt;
  const updatedReport = getIntegrationHealthReport();
  const updatedProduct = updatedReport.products.find((p) => p.id === productId)!;

  return {
    productId,
    verified: updatedProduct.configState === 'verified',
    setupRequired: false,
    missingEnvVars: [],
    latencyMs,
    probeSummary,
    product: updatedProduct,
  };
}
