import { z } from 'zod';
import { Id, Point, ShapeDrawing, VariantRef, Workflow } from '../../../../libs/scenaria/contracts/index.ts';

export const Candidate = z.object({
  jobId: Id, elementId: Id, variantId: Id, currentRevision: Id, current: Id,
  superseded: z.boolean(), pivot: Point, artwork: z.object({ variant: VariantRef, workflow: Workflow.optional(),
    // A drawn shape change carries its drawing, so it can be painted again or edited after a reload.
    settings: z.object({
      operation: z.object({ prompt: z.string().optional(), drawing: ShapeDrawing.optional() }).optional(),
    }).optional() }),
});
export type Candidate = z.infer<typeof Candidate>;
