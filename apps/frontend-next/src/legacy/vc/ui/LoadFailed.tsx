import ApiProblem from '../../../kit/ui/ApiProblem';
import { HttpError, failKind } from '../../../kit/http';
import { problemOf } from '../lib/errorText';

/**
 * A ported screen's "this could not be loaded" (fefix1): the kit's own failure panel (ApiProblem: what is missing, why,
 * Try again, the request id), fed from a legacy ApiError. The ported screens used to swallow the error, so a failure
 * read as an empty list, a row of zeros or a spinner that never stopped.
 */
export function LoadFailed({ what, error, onRetry }: {
  /** What could not be loaded, already translated: "the car list". */
  what: string;
  error: unknown;
  onRetry?: () => void;
}) {
  const p = problemOf(error);
  return (
    <ApiProblem what={what} kind={failKind(p.cause)} cause={p.cause instanceof HttpError ? p.cause : null}
                error={p.error} onRetry={onRetry} />
  );
}
