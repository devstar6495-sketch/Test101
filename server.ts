import 'dotenv/config';
import express, { Express, Request, Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  AiEndpointId,
  authorizeAiEndpoint,
  detectProhibitedClassification,
  PINNED_GCP_PROJECT,
  PINNED_GEMINI_MODEL,
  PINNED_VERTEX_REGION,
  runAiExceptionDraft,
  runAiExceptionSroBrief,
  runAiRmadsCrosswalk,
  runAiSoaDraft,
  runAiVulnerabilityTriage,
} from './server/geminiService.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function enforcePreFlightGuardrails(
  endpoint: AiEndpointId,
  req: Request,
  res: Response,
  textBlobs: string[]
): boolean {
  const activeRole = req.body?.activeRole ?? req.headers['x-caat-role'];
  const authViolation = authorizeAiEndpoint(endpoint, activeRole);
  if (authViolation) {
    res.status(authViolation.httpStatus).json({
      error: authViolation.message,
      code: authViolation.code,
    });
    return false;
  }

  const combinedText = textBlobs.filter(Boolean).join('\n');
  if (combinedText.length > 60_000) {
    res.status(400).json({
      error: 'Input payload exceeds 60 KB assurance guardrail limit.',
      code: 'PAYLOAD_INVALID',
    });
    return false;
  }

  const classificationIssue = detectProhibitedClassification(combinedText);
  if (classificationIssue) {
    res.status(400).json({
      error: classificationIssue,
      code: 'PROHIBITED_CLASSIFICATION',
    });
    return false;
  }

  return true;
}

export function createApiRouter(): express.Router {
  const router = express.Router();
  router.use(express.json({ limit: '256kb' }));

  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      project: PINNED_GCP_PROJECT,
      region: PINNED_VERTEX_REGION,
      model: PINNED_GEMINI_MODEL,
    });
  });

  router.post('/ai/rmads-crosswalk', async (req, res) => {
    const { capabilityName, mode, importFormat, rawContent, existingRows } = req.body ?? {};
    const serializedRows = existingRows ? JSON.stringify(existingRows) : '';
    if (
      !enforcePreFlightGuardrails('rmads-crosswalk', req, res, [
        String(capabilityName ?? ''),
        String(rawContent ?? ''),
        serializedRows,
      ])
    ) {
      return;
    }

    if (mode !== 'ingest' && mode !== 'reanalyze') {
      res.status(400).json({ error: 'mode must be "ingest" or "reanalyze".', code: 'PAYLOAD_INVALID' });
      return;
    }
    if (mode === 'ingest' && (!rawContent || String(rawContent).trim().length < 5)) {
      res.status(400).json({ error: 'Provide non-empty RMADS content to analyze.', code: 'PAYLOAD_INVALID' });
      return;
    }
    if (mode === 'reanalyze' && (!Array.isArray(existingRows) || existingRows.length === 0)) {
      res.status(400).json({ error: 'No unmapped or low-confidence RMADS rows provided.', code: 'PAYLOAD_INVALID' });
      return;
    }

    try {
      const result = await runAiRmadsCrosswalk({
        capabilityName: String(capabilityName || 'MOD Capability'),
        mode,
        importFormat,
        rawContent: rawContent ? String(rawContent) : undefined,
        existingRows,
      });
      res.json(result);
    } catch (err) {
      console.error('[AI rmads-crosswalk error]', err);
      res.status(503).json({
        error: 'Vertex AI service temporarily unavailable — falling back to deterministic crosswalk.',
        code: 'MODEL_UNAVAILABLE',
      });
    }
  });

  router.post('/ai/soa-draft', async (req, res) => {
    const body = req.body ?? {};
    if (
      !enforcePreFlightGuardrails('soa-draft', req, res, [
        String(body.capabilityName ?? ''),
        JSON.stringify(body.overdueControls ?? []),
        JSON.stringify(body.openCriticalHighFindings ?? []),
        JSON.stringify(body.activeExceptions ?? []),
      ])
    ) {
      return;
    }

    try {
      const result = await runAiSoaDraft({
        capabilityName: String(body.capabilityName || 'MOD Capability'),
        tlb: String(body.tlb || 'Defence Digital'),
        classification: String(body.classification || 'OFFICIAL-SENSITIVE'),
        quarter: String(body.quarter || 'Q4 2026'),
        overallScore: Number(body.overallScore) || 0,
        targetScore: Number(body.targetScore) || 3,
        compliancePercent: Number(body.compliancePercent) || 0,
        overdueControls: Array.isArray(body.overdueControls) ? body.overdueControls : [],
        openCriticalHighFindings: Array.isArray(body.openCriticalHighFindings)
          ? body.openCriticalHighFindings
          : [],
        activeExceptions: Array.isArray(body.activeExceptions) ? body.activeExceptions : [],
      });
      res.json(result);
    } catch (err) {
      console.error('[AI soa-draft error]', err);
      res.status(503).json({
        error: 'Could not reach Vertex AI to draft Statement of Assurance narrative.',
        code: 'MODEL_UNAVAILABLE',
      });
    }
  });

  router.post('/ai/exception-draft', async (req, res) => {
    const body = req.body ?? {};
    if (
      !enforcePreFlightGuardrails('exception-draft', req, res, [
        String(body.capabilityName ?? ''),
        String(body.controlCode ?? ''),
        String(body.controlTitle ?? ''),
        String(body.controlRationale ?? ''),
        String(body.deliveryConstraintHint ?? ''),
      ])
    ) {
      return;
    }

    if (!body.controlCode) {
      res.status(400).json({ error: 'Target controlCode is required.', code: 'PAYLOAD_INVALID' });
      return;
    }

    try {
      const result = await runAiExceptionDraft({
        capabilityName: String(body.capabilityName || 'MOD Capability'),
        classification: String(body.classification || 'OFFICIAL-SENSITIVE'),
        controlCode: String(body.controlCode),
        controlTitle: body.controlTitle ? String(body.controlTitle) : undefined,
        controlRationale: body.controlRationale ? String(body.controlRationale) : undefined,
        deliveryConstraintHint: body.deliveryConstraintHint
          ? String(body.deliveryConstraintHint)
          : undefined,
      });
      res.json(result);
    } catch (err) {
      console.error('[AI exception-draft error]', err);
      res.status(503).json({
        error: 'Could not reach Vertex AI to draft exception rationale and compensating controls.',
        code: 'MODEL_UNAVAILABLE',
      });
    }
  });

  router.post('/ai/exception-sro-brief', async (req, res) => {
    const body = req.body ?? {};
    if (
      !enforcePreFlightGuardrails('exception-sro-brief', req, res, [
        String(body.capabilityName ?? ''),
        JSON.stringify(body.exception ?? {}),
      ])
    ) {
      return;
    }

    if (!body.exception?.code) {
      res.status(400).json({ error: 'Pending exception record is required.', code: 'PAYLOAD_INVALID' });
      return;
    }

    try {
      const result = await runAiExceptionSroBrief({
        capabilityName: String(body.capabilityName || 'MOD Capability'),
        classification: String(body.classification || 'OFFICIAL-SENSITIVE'),
        exception: body.exception,
      });
      res.json(result);
    } catch (err) {
      console.error('[AI exception-sro-brief error]', err);
      res.status(503).json({
        error: 'Could not reach Vertex AI to generate SRO risk advisory brief.',
        code: 'MODEL_UNAVAILABLE',
      });
    }
  });

  router.post('/ai/vulnerability-triage', async (req, res) => {
    const body = req.body ?? {};
    if (
      !enforcePreFlightGuardrails('vulnerability-triage', req, res, [
        String(body.capabilityName ?? ''),
        JSON.stringify(body.findings ?? []),
        JSON.stringify(body.finding ?? {}),
      ])
    ) {
      return;
    }

    if (body.mode !== 'sprint_plan' && body.mode !== 'finding_playbook') {
      res.status(400).json({
        error: 'mode must be "sprint_plan" or "finding_playbook".',
        code: 'PAYLOAD_INVALID',
      });
      return;
    }

    try {
      const result = await runAiVulnerabilityTriage({
        capabilityName: String(body.capabilityName || 'MOD Capability'),
        mode: body.mode,
        todayIso: String(body.todayIso || '2026-12-08'),
        findings: Array.isArray(body.findings) ? body.findings : undefined,
        finding: body.finding,
      });
      res.json(result);
    } catch (err) {
      console.error('[AI vulnerability-triage error]', err);
      res.status(503).json({
        error: 'Could not reach Vertex AI for vulnerability remediation triage.',
        code: 'MODEL_UNAVAILABLE',
      });
    }
  });

  return router;
}

export async function startServer(port = Number(process.env.PORT) || 3000): Promise<Express> {
  const app = express();
  app.disable('x-powered-by');
  app.use('/api', createApiRouter());

  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Production build not found. Run npm run build first.');
      }
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(
      `[CAAT Server] Listening on http://localhost:${port} (Vertex AI: ${PINNED_GCP_PROJECT} · ${PINNED_VERTEX_REGION} · ${PINNED_GEMINI_MODEL})`
    );
  });

  return app;
}

const isDirectRun =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectRun) {
  void startServer();
}
