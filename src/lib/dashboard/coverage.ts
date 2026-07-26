/**
 * Knowledge coverage computation .
 * Per-project progress bar: gaps filled / total.
 * Zero-gap project → 100% (not NaN).
 */

export interface ProjectCoverage {
  projectKey: string;
  projectName: string;
  totalGaps: number;
  filledGaps: number;
  coveragePercent: number;
}

/**
 * Compute coverage percentage from filled and total gaps.
 * Zero-gap project → 100% (not NaN).
 */
export function computeCoveragePercent(filledGaps: number, totalGaps: number): number {
  if (totalGaps === 0) return 100;
  return Math.round((filledGaps / totalGaps) * 100);
}

/**
 * Assemble coverage data for a project.
 */
export function assembleCoverage(
  projectKey: string,
  projectName: string,
  filledGaps: number,
  totalGaps: number,
): ProjectCoverage {
  return {
    projectKey,
    projectName,
    totalGaps,
    filledGaps,
    coveragePercent: computeCoveragePercent(filledGaps, totalGaps),
  };
}
