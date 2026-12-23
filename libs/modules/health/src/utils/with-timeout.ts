// Beklemeyi sınırlar. Sorgunun kendisini iptal etmek sürücünün sorumluluğunda.
export async function withTimeout<T>(
  operation: () => Promise<T>,
  ms = 2000,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('Health check timeout')), ms);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
