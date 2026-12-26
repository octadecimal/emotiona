import { z } from 'zod';

export const Submission = z.object({
  client_id: z.string(),
  prompt: z.record(z.string(), z.object({
    class_type: z.string(),
    inputs: z.record(z.string(), z.unknown()),
  })),
});
