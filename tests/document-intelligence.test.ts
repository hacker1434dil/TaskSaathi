import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chunkDocumentPages,
  cosineSimilarity,
  EMBEDDING_DIMENSION,
  enforceAvailableHours,
  minutesToTimeKey,
  parsePrismEvaluation,
  rankChunksBySimilarity,
  sanitizeExtractedDueDate,
  timeKeyToMinutes,
} from '../src/lib/documentIntelligence.ts';
import {
  normalizeDocAiResultsToPages,
  parsePlainTextToPages,
} from '../server/sarvam/services/documentIntelligenceService.ts';

test('parsePlainTextToPages preserves explicit [Page N] and --- Page N --- markers', () => {
  const input = [
    '[Page 1]',
    'CS301 Algorithms Syllabus — Unit 1 Graphs.',
    '[Page 3]',
    'Assignment 2 due on 14 May 2027.',
    '--- Page 4 ---',
    'Mid-semester exam on 2027-05-25.',
  ].join('\n');

  const pages = parsePlainTextToPages(input);
  assert.equal(pages.length, 3);
  assert.equal(pages[0].pageNumber, 1);
  assert.ok(pages[0].text.includes('Unit 1 Graphs'));
  assert.equal(pages[1].pageNumber, 3);
  assert.ok(pages[1].text.includes('14 May 2027'));
  assert.equal(pages[2].pageNumber, 4);
  assert.ok(pages[2].text.includes('2027-05-25'));
});

test('normalizeDocAiResultsToPages handles pages array, nested data, and single markdown fallback', () => {
  const fromPages = normalizeDocAiResultsToPages({
    pages: [
      { page_number: 2, markdown: 'Chapter 2 Dynamic Programming' },
      { page: 5, text: 'Submit lab report by 18/08/2027' },
    ],
  });
  assert.equal(fromPages.length, 2);
  assert.equal(fromPages[0].pageNumber, 2);
  assert.ok(fromPages[0].text.includes('Dynamic Programming'));
  assert.equal(fromPages[1].pageNumber, 5);

  const fromNested = normalizeDocAiResultsToPages({
    data: {
      pages: [{ page_number: 1, content: 'Nested page body' }],
    },
  });
  assert.equal(fromNested.length, 1);
  assert.equal(fromNested[0].text, 'Nested page body');

  const fromMarkdown = normalizeDocAiResultsToPages({
    markdown: '# Page 1\nIntro syllabus\n\n# Page 2\nGrading rubric',
  });
  assert.equal(fromMarkdown.length, 2);
  assert.equal(fromMarkdown[0].pageNumber, 1);
  assert.equal(fromMarkdown[1].pageNumber, 2);
});

test('chunkDocumentPages respects page numbers, maxChars, overlap, and maxChunks', () => {
  const longText = Array.from({ length: 120 }, (_, i) => `topic_${i}`).join(' ');
  const chunks = chunkDocumentPages(
    [
      { pageNumber: 1, text: longText },
      { pageNumber: 2, text: 'Short summary on page two.' },
      { pageNumber: 3, text: '   ' },
    ],
    { maxChars: 240, overlapChars: 40, maxChunks: 5 }
  );

  assert.ok(chunks.length >= 2 && chunks.length <= 5);
  assert.equal(chunks[0].pageNumber, 1);
  assert.equal(chunks[0].chunkIndex, 0);
  for (let i = 0; i < chunks.length; i++) {
    assert.equal(chunks[i].chunkIndex, i);
    assert.ok(chunks[i].text.length > 0 && chunks[i].text.length <= 1500);
  }
  assert.ok(chunks.every((c) => c.pageNumber === 1 || c.pageNumber === 2));
});

test('sanitizeExtractedDueDate accepts grounded valid calendar dates and rejects invalid or invented dates', () => {
  const source =
    'Lab 1 is due on 2027-03-15. Quiz 2 is scheduled for 18/04/2027. Final submission is 14 May 2027.';

  assert.equal(sanitizeExtractedDueDate('2027-03-15', source), '2027-03-15');
  assert.equal(sanitizeExtractedDueDate('2027-04-18', source), '2027-04-18');
  assert.equal(sanitizeExtractedDueDate('2027-05-14', source), '2027-05-14');

  // Invalid calendar date
  assert.equal(sanitizeExtractedDueDate('2026-02-30', 'Due 2026-02-30'), '');
  assert.equal(sanitizeExtractedDueDate('not-a-date', source), '');

  // Ungrounded / hallucinated dates must be stripped to ''
  assert.equal(sanitizeExtractedDueDate('2027-09-22', source), '');
  assert.equal(sanitizeExtractedDueDate('2027-05-19', source), '');
  assert.equal(sanitizeExtractedDueDate('', source), '');
  assert.equal(sanitizeExtractedDueDate(null, source), '');
});

test('cosineSimilarity handles normal, orthogonal, mismatched, and non-finite vectors safely', () => {
  assert.equal(cosineSimilarity([1, 0, 0], [1, 0, 0]), 1);
  assert.equal(cosineSimilarity([1, 0, 0], [0, 1, 0]), 0);
  assert.equal(cosineSimilarity([1, 0], [1, 0, 0]), 0);
  assert.equal(cosineSimilarity([0, 0], [0, 0]), 0);
  assert.equal(cosineSimilarity([Number.NaN, 1], [1, 1]), 0);
  assert.equal(cosineSimilarity([], []), 0);
});

test('rankChunksBySimilarity strictly isolates results to ownerId and excludes other users even at higher score', () => {
  const queryVec = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) => (i === 0 ? 1 : 0));
  const otherOwnerPerfect = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) => (i === 0 ? 1 : 0));
  const ownerGood = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) =>
    i === 0 ? 0.8 : i === 1 ? 0.6 : 0
  );
  const ownerWeak = Array.from({ length: EMBEDDING_DIMENSION }, (_, i) => (i === 2 ? 1 : 0));

  const hits = rankChunksBySimilarity(
    queryVec,
    [
      {
        id: 'other-user-chunk',
        ownerId: 'user-B',
        sourceId: 'doc-B',
        sourceTitle: 'Private Doc B',
        sourceKind: 'document',
        pageNumber: 1,
        text: 'Secret data belonging to user B',
        embedding: otherOwnerPerfect,
      },
      {
        id: 'own-good-chunk',
        ownerId: 'user-A',
        sourceId: 'doc-A',
        sourceTitle: 'CS301 Syllabus',
        sourceKind: 'document',
        pageNumber: 3,
        text: 'Assignment 2 due 14 May',
        embedding: ownerGood,
      },
      {
        id: 'own-weak-chunk',
        ownerId: 'user-A',
        sourceId: 'doc-A',
        sourceTitle: 'CS301 Syllabus',
        sourceKind: 'document',
        pageNumber: 7,
        text: 'Unrelated appendix',
        embedding: ownerWeak,
      },
      {
        id: 'own-empty-vec',
        ownerId: 'user-A',
        sourceId: 'doc-A',
        sourceTitle: 'CS301 Syllabus',
        sourceKind: 'document',
        pageNumber: 2,
        text: 'Unindexed chunk',
        embedding: [],
      },
    ],
    { ownerId: 'user-A', topK: 5, minScore: 0.2 }
  );

  assert.equal(hits.length, 1);
  assert.equal(hits[0].id, 'own-good-chunk');
  assert.equal(hits[0].pageNumber, 3);
  assert.equal(hits[0].score, 0.8);
});

test('parsePrismEvaluation uses actual returned probabilities, flags low-confidence/clarification/duplicate items, and never invents missing fields', () => {
  // High-confidence clear critical item
  const clearCritical = parsePrismEvaluation('cand-1', 'sarvam-prism', {
    urgency: { score: 4.6 },
    deadline_risk: { noul: 0.88 },
    importance: {
      choice: 'critical',
      probabilities: { critical: 0.91, important: 0.08, routine: 0.01 },
    },
    schedule_suitability: { choice: 'deep_focus' },
    is_duplicate: { noul: 0.05 },
    needs_clarification: { noul: 0.08 },
  });
  assert.equal(clearCritical.recommendedPriority, 'high');
  assert.equal(clearCritical.importanceChoice, 'critical');
  assert.equal(clearCritical.scheduleSuitability, 'deep_focus');
  assert.equal(clearCritical.urgencyScore, 4.6);
  assert.equal(clearCritical.deadlineRiskProbability, 0.88);
  assert.equal(clearCritical.requiresReview, false);

  // Ambiguous duplicate item -> must require review
  const ambiguousDup = parsePrismEvaluation('cand-2', 'sarvam-prism', {
    urgency: { expected_score: 2.2 },
    deadline_risk: { probability: 0.5 },
    importance: {
      probabilities: { routine: 0.45, important: 0.4, critical: 0.15 },
    },
    is_duplicate: { noul: 0.78 },
    needs_clarification: { noul: 0.64 },
  });
  assert.equal(ambiguousDup.requiresReview, true);
  assert.ok(ambiguousDup.explanation.includes('Possible duplicate'));
  assert.ok(ambiguousDup.explanation.includes('Clarification needed'));

  // Empty response -> never invents scores or probabilities
  const empty = parsePrismEvaluation('cand-3', 'sarvam-prism', {});
  assert.equal(empty.urgencyScore, null);
  assert.equal(empty.deadlineRiskProbability, null);
  assert.equal(empty.importanceChoice, null);
  assert.equal(empty.duplicateProbability, null);
  assert.equal(empty.clarificationProbability, null);
  assert.equal(empty.requiresReview, true);
});

test('enforceAvailableHours strictly caps scheduled time to workday window and formats sequential slots', () => {
  assert.equal(timeKeyToMinutes('09:30'), 570);
  assert.equal(minutesToTimeKey(630), '10:30');

  const result = enforceAvailableHours(
    [
      {
        id: 's1',
        title: 'Revise graphs',
        type: 'task',
        priority: 'high',
        estimatedMinutes: 60,
        scheduledStart: '00:00',
        scheduledEnd: '00:00',
        steps: ['Read notes'],
      },
      {
        id: 'b1',
        title: 'Short break',
        type: 'break',
        priority: 'low',
        estimatedMinutes: 15,
        scheduledStart: '00:00',
        scheduledEnd: '00:00',
        steps: [],
      },
      {
        id: 's2',
        title: 'Solve DP problems',
        type: 'task',
        priority: 'medium',
        estimatedMinutes: 90,
        scheduledStart: '00:00',
        scheduledEnd: '00:00',
        steps: [],
      },
    ],
    '09:00',
    '10:45' // 105 minutes total available
  );

  assert.equal(result.maxAvailableMinutes, 105);
  assert.equal(result.totalScheduledMinutes, 105);
  assert.equal(result.fittedSlots.length, 3);
  assert.equal(result.fittedSlots[0].scheduledStart, '09:00');
  assert.equal(result.fittedSlots[0].scheduledEnd, '10:00');
  assert.equal(result.fittedSlots[1].scheduledStart, '10:00');
  assert.equal(result.fittedSlots[1].scheduledEnd, '10:15');
  assert.equal(result.fittedSlots[2].scheduledStart, '10:15');
  assert.equal(result.fittedSlots[2].scheduledEnd, '10:45');
  assert.equal(result.fittedSlots[2].estimatedMinutes, 30);

  // Invalid reversed window yields zero slots safely
  const reversed = enforceAvailableHours(result.fittedSlots, '18:00', '09:00');
  assert.equal(reversed.fittedSlots.length, 0);
  assert.equal(reversed.totalScheduledMinutes, 0);
});
