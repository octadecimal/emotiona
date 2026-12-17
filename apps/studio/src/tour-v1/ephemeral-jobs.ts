type TourJobCanceller = () => Promise<void> | void;

const activeJobs = new Map<string, TourJobCanceller>();

export function registerTourEphemeralJob(
  id: string,
  cancel: TourJobCanceller,
): () => void {
  activeJobs.set(id, cancel);
  return () => {
    if (activeJobs.get(id) === cancel) {
      activeJobs.delete(id);
    }
  };
}

export function unregisterTourEphemeralJob(id: string): void {
  activeJobs.delete(id);
}

export function activeTourEphemeralJobCount(): number {
  return activeJobs.size;
}

export async function cancelAllTourEphemeralJobs(): Promise<void> {
  if (activeJobs.size === 0) return;
  const cancellers = [...activeJobs.values()];
  activeJobs.clear();
  await Promise.allSettled(
    cancellers.map((cancel) => Promise.resolve().then(() => cancel())),
  );
}
