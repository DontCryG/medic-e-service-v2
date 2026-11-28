import { describe, it, expect } from 'vitest';
import { salaryKeys } from './useSalaryQueries';

describe('salaryKeys null-safety', () => {
  it('handles null startDate or endDate without throwing', () => {
    expect(() => salaryKeys.summary(null, null)).not.toThrow();
    expect(salaryKeys.summary(null, null)).toEqual(['salary', 'summary', 'none', 'none']);
  });
});
