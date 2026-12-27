import { describe, expect, it } from 'vitest';
import { buildOnboardingTour } from './onboardingTour';
import { buildMiniApiFixture } from './testFixtures';

describe('buildOnboardingTour', () => {
  it('builds a ranked 5–8 file reading playlist excluding test files', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const tour = buildOnboardingTour(index, fileContents);

    expect(tour.repoName).toBe('mini-api');
    expect(tour.steps.length).toBeGreaterThanOrEqual(5);
    expect(tour.steps.length).toBeLessThanOrEqual(8);
    expect(tour.excludedTestCount).toBe(1);

    const stepPaths = tour.steps.map((s) => s.filePath);
    expect(stepPaths).not.toContain('src/__tests__/jwt.test.ts');

    // Step numbering is 1-based and sequential
    expect(tour.steps.map((s) => s.stepNumber)).toEqual(
      tour.steps.map((_, idx) => idx + 1),
    );

    // Entry point and central hub should appear in the reading playlist
    expect(stepPaths).toContain('src/index.ts');
    expect(stepPaths).toContain('src/db/client.ts');

    // Scores are sorted descending
    for (let i = 1; i < tour.steps.length; i += 1) {
      expect(tour.steps[i]!.score).toBeLessThanOrEqual(tour.steps[i - 1]!.score);
    }

    // First step is entry point or top hub with meaningful rationale
    const first = tour.steps[0]!;
    expect(first.whyItMatters.length).toBeGreaterThan(10);
    expect(first.title.length).toBeGreaterThan(0);
    expect(first.role.length).toBeGreaterThan(0);
  });

  it('respects custom maxSteps option', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const tour = buildOnboardingTour(index, fileContents, { maxSteps: 5 });
    expect(tour.steps).toHaveLength(5);
  });

  it('orders keySymbols by exported first, then cyclomatic complexity descending', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const tour = buildOnboardingTour(index, fileContents, { maxSteps: 12 });
    const pricingStep = tour.steps.find((s) => s.filePath === 'src/services/pricingEngine.ts');

    if (pricingStep) {
      const exportedFlags = pricingStep.keySymbols.map((s) => s.exported);
      const firstUnexported = exportedFlags.indexOf(false);
      if (firstUnexported !== -1) {
        expect(exportedFlags.slice(firstUnexported).every((f) => !f)).toBe(true);
      }
      // Among exported symbols, highest CC symbol comes before CC=1 interfaces
      expect(pricingStep.keySymbols[0]?.name).toBe('calculateOrderTotal');
    }

    const dbStep = tour.steps.find((s) => s.filePath === 'src/db/client.ts');
    expect(dbStep).toBeDefined();
    expect(dbStep!.keySymbols.length).toBeGreaterThan(0);
    expect(dbStep!.keySymbols.every((s) => s.filePath === 'src/db/client.ts')).toBe(true);
  });

  it('extracts accurate glossary entries with docstrings and verified line bounds', () => {
    const { index, fileContents } = buildMiniApiFixture();
    const tour = buildOnboardingTour(index, fileContents);

    expect(tour.glossary.length).toBeGreaterThan(5);

    const tokenPayload = tour.glossary.find((g) => g.term === 'TokenPayload');
    expect(tokenPayload).toBeDefined();
    expect(tokenPayload?.kind).toBe('interface');
    expect(tokenPayload?.filePath).toBe('src/auth/jwt.ts');
    expect(tokenPayload?.definition).toMatch(/decoded jwt claims/i);

    const routeEntry = tour.glossary.find((g) => g.term === 'RouteEntry');
    expect(routeEntry).toBeDefined();
    expect(routeEntry?.definition).toMatch(/registered http route/i);

    // Every glossary entry excludes tests and satisfies verified line bounds
    for (const entry of tour.glossary) {
      const file = index.files[entry.filePath];
      expect(file).toBeDefined();
      expect(file!.isTestFile).toBe(false);
      expect(entry.startLine).toBeGreaterThanOrEqual(1);
      expect(entry.endLine).toBeGreaterThanOrEqual(entry.startLine);
      expect(entry.endLine).toBeLessThanOrEqual(file!.lineCount);
      expect(entry.definition.length).toBeGreaterThan(0);
    }

    // Glossary is deterministically sorted by term
    const terms = tour.glossary.map((g) => g.term.toLowerCase());
    expect(terms).toEqual([...terms].sort((a, b) => a.localeCompare(b)));
  });

  it('handles empty repositories gracefully', () => {
    const { index } = buildMiniApiFixture();
    const emptyIndex = {
      ...index,
      files: {},
      symbols: {},
      edges: [],
      circularCycles: [],
      subsystems: [],
      preScanFindings: [],
      totalFiles: 0,
      totalLines: 0,
    };

    const tour = buildOnboardingTour(emptyIndex, {});
    expect(tour.steps).toEqual([]);
    expect(tour.glossary).toEqual([]);
    expect(tour.excludedTestCount).toBe(0);
  });
});
