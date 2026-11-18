export const READING_DEFAULTS = Object.freeze({ perCallBytes: 24000, totalBytes: 240000, smallFileBytes: 4096, smallFileLines: 160, maxFiles: 8 });
export const READING_LIMITS = Object.freeze({ perCallBytes: [1024, 131072], totalBytes: [1024, 2097152], smallFileBytes: [128, 8192], smallFileLines: [1, 240], maxFiles: [1, 16] });

export function readingPolicy(value = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('context.reading 객체 필요');
  for (const key of Object.keys(value)) if (!Object.hasOwn(READING_DEFAULTS, key)) throw new Error(`알 수 없는 context.reading 옵션: ${key}`);
  const result = { ...READING_DEFAULTS, ...value };
  for (const [key, [min, max]] of Object.entries(READING_LIMITS)) {
    if (!Number.isSafeInteger(result[key]) || result[key] < min || result[key] > max) throw new Error(`context.reading.${key}: ${min}~${max} 정수 필요`);
  }
  if (result.totalBytes < result.perCallBytes) throw new Error('전체 읽기 예산은 1회 예산 이상이어야 함');
  return result;
}
