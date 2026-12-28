import type { Overview } from '../../../backend/src/contracts';

export interface PageProps {
  overview: Overview;
  /** Call after an action that may have used the model, so the header shows current spend. */
  onSpend: () => void;
}
