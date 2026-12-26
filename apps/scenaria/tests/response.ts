import { z } from 'zod';
import { Artwork } from '../../../libs/scenaria/artwork/index.ts';
import { BuiltScene, Id, JobResult, JobView, OperationResult, Point, RetryElement, SceneDocument, Workflow } from '../../../libs/scenaria/contracts/index.ts';
import { EditCommand } from '../../../libs/scenaria/scene/index.ts';

export function bodyOf<T>(response: { json(): unknown }, schema: z.ZodType<T>): T {
  return schema.parse(response.json());
}

export const CandidateBody = z.object({
  jobId: Id, elementId: Id, revisionId: Id, variantId: Id, current: Id, currentRevision: Id,
  superseded: z.boolean(), pivot: Point, artwork: Artwork,
});
export const CandidateJob = JobView.extend({
  result: JobResult.and(z.object({ kind: z.literal('candidate'), variantId: Id })),
});
export const SceneBody = z.object({
  scene: BuiltScene,
  inverse: EditCommand.omit({ commandId: true, expectedRevision: true }).optional(),
  rebased: z.literal(true).optional(),
});
export const RefinementBody = z.object({
  job: JobView, warning: z.string().nullable(), blockedReason: z.string().nullable(), canUpgrade: z.boolean(),
  workflow: Workflow, operation: OperationResult.shape.layer.unwrap().shape.operation, revisionId: z.string(), elementId: z.string(),
  retry: RetryElement.nullable(), upgradedBy: z.string().nullable(),
});
export const ConfirmationBody = z.object({ code: z.string(), confirmation: z.string().optional() });
export const SessionToken = z.object({ csrfToken: z.string() });
export const ProjectBody = z.object({ projectId: Id, sceneId: Id, name: z.string() });
export const SceneSnapshot = z.object({ scene: SceneDocument, cursor: z.number() });
export const ConflictBody = z.object({ saved: BuiltScene });
export const CandidateCheckpoint = z.object({ candidate: Id });
