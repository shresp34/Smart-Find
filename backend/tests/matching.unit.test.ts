import { describe, expect, it } from 'vitest';
import {
  buildMatchExplanations,
  computeCategoryScore,
  computeDateCompatibility,
  computeLocationScore,
  computeVersionCheckedCosineSimilarity,
  cosineSimilarity,
  getScoringWeights,
  normalizeReportText,
} from '../src/services/matching.service.js';

describe('Matching Engine Unit Tests', () => {
  it('normalizes whitespace and includes category label', () => {
    const normalized = normalizeReportText({
      title: '  Black   Sony\nHeadphones ',
      description: 'Left  near   the\tlibrary  stairs',
      category: 'ELECTRONICS',
    });
    expect(normalized).toBe('[Electronics] Black Sony Headphones. Left near the library stairs');
  });

  it('computes cosine similarity bounded to [0, 1]', () => {
    expect(cosineSimilarity([1, 0, 0], [1, 0, 0])).toBeCloseTo(1.0);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0.0);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBe(0);
    expect(cosineSimilarity([], [1])).toBe(0);
  });

  it('scores identical, related, and different categories properly', () => {
    expect(computeCategoryScore('ELECTRONICS', 'ELECTRONICS')).toBe(1.0);
    expect(computeCategoryScore('WALLETS', 'ID_CARDS')).toBe(0.35);
    expect(computeCategoryScore('ELECTRONICS', 'BOOKS')).toBe(0.0);
  });

  it('scores identical, partial, and different locations properly', () => {
    expect(computeLocationScore('Main Library 2nd Floor', 'main library 2nd floor')).toBe(1.0);
    expect(computeLocationScore('Main Library', 'Main Library Reading Room')).toBe(0.75);
    expect(computeLocationScore('Science Building Lab', 'Sports Gymnasium')).toBe(0);
  });

  it('rejects same-type reports, invalid dates, and impossible found-before-lost dates', () => {
    const lostDate = new Date('2026-12-10T12:00:00Z');
    const validFound = new Date('2026-12-11T12:00:00Z');
    const impossibleFound = new Date('2026-12-05T12:00:00Z');

    expect(
      computeDateCompatibility(
        { type: 'LOST', occurredAt: lostDate },
        { type: 'LOST', occurredAt: validFound }
      ).valid
    ).toBe(false);

    expect(
      computeDateCompatibility(
        { type: 'LOST', occurredAt: new Date('invalid') },
        { type: 'FOUND', occurredAt: validFound }
      ).valid
    ).toBe(false);

    expect(
      computeDateCompatibility(
        { type: 'LOST', occurredAt: lostDate },
        { type: 'FOUND', occurredAt: impossibleFound }
      ).valid
    ).toBe(false);

    const compat = computeDateCompatibility(
      { type: 'LOST', occurredAt: lostDate },
      { type: 'FOUND', occurredAt: validFound }
    );
    expect(compat.valid).toBe(true);
    expect(compat.score).toBeGreaterThan(0.9);
  });

  it('provides normalized default heuristic weights and explanations', () => {
    const weights = getScoringWeights();
    expect(weights.semantic + weights.category + weights.location + weights.date).toBeCloseTo(1.0);
    expect(weights.semantic).toBeCloseTo(0.65);

    const explanations = buildMatchExplanations({
      semanticScore: 0.85,
      categoryScore: 1,
      locationScore: 0.8,
      dateScore: 0.9,
      diffDays: 1,
      sourceCategory: 'ELECTRONICS',
      targetCategory: 'ELECTRONICS',
      targetLocation: 'Main Library',
    });
    expect(explanations.some((e) => e.includes('High text similarity'))).toBe(true);
    expect(explanations.some((e) => e.includes('Exact category match'))).toBe(true);
  });

  it('prevents cosine similarity across mismatched embedding model versions', () => {
    const same = computeVersionCheckedCosineSimilarity(
      { embedding: [1, 0], modelVersion: 'all-MiniLM-L6-v2' },
      { embedding: [1, 0], modelVersion: 'all-MiniLM-L6-v2' },
      'all-MiniLM-L6-v2'
    );
    expect(same).toEqual({ compatible: true, score: 1 });

    const crossVersion = computeVersionCheckedCosineSimilarity(
      { embedding: [1, 0], modelVersion: 'all-MiniLM-L6-v2' },
      { embedding: [1, 0], modelVersion: 'bge-small-en-v1.5' },
      'bge-small-en-v1.5'
    );
    expect(crossVersion.compatible).toBe(false);
    if (!crossVersion.compatible) {
      expect(crossVersion.reason).toContain('mismatch');
    }

    const staleAgainstActive = computeVersionCheckedCosineSimilarity(
      { embedding: [1, 0], modelVersion: 'all-MiniLM-L6-v2' },
      { embedding: [1, 0], modelVersion: 'all-MiniLM-L6-v2' },
      'bge-small-en-v1.5'
    );
    expect(staleAgainstActive.compatible).toBe(false);
    if (!staleAgainstActive.compatible) {
      expect(staleAgainstActive.reason).toContain('active AI model');
    }
  });
});
