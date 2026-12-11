/**
 * Run the follow-up steps of an admin write that has ALREADY committed its row,
 * and report which ones did not land.
 *
 * This exists because "created" and "completely created" are different claims.
 * Once the product row is in D1, a failing file upload, media claim, or category
 * write cannot be undone by a 500 — it can only be described. Each step is
 * attempted independently, its error is logged where it happened, and the
 * caller turns the returned codes into what the merchant is told.
 *
 * A step that throws is not retried and does not stop the others: a missing
 * category must not also cost the merchant the file they just uploaded.
 */
export interface WritebackStep<Code extends string> {
  /** Warning code to report when this step fails. */
  code: Code;
  /** The write to attempt. Must throw to signal failure. */
  run: () => Promise<unknown>;
}

export interface WritebackOptions<Code extends string> {
  /** Called once per failed step, before the next attempt. Defaults to console.error. */
  onError?: (code: Code, error: unknown) => void;
}

export async function runWritebackSteps<Code extends string>(
  steps: WritebackStep<Code>[],
  { onError }: WritebackOptions<Code> = {},
): Promise<Code[]> {
  const failed: Code[] = [];
  for (const step of steps) {
    try {
      await step.run();
    } catch (error) {
      failed.push(step.code);
      if (onError) onError(step.code, error);
      else console.error(`Admin write follow-up step failed (${step.code}):`, error);
    }
  }
  return failed;
}
